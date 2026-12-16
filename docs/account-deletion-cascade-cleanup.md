# Follow-Up Technical Issue & Specification: Account Deletion Cascade Cleanup for Medical Records and Uploaded Files

> **Status:** Proposed Follow-Up Specification — **Not Implemented**
> **Origin:** Identified during the `origin/main` → `member-2-medical-records` merge review
> **Affected Modules:** Member 1 (Authentication & Account Lifecycle) and Member 2 (Medical Record Management)
> **Current Risk Priority:** Medium (Orphaned Clinical Records & Storage Leak on Permanent Account Deletion)

---

## 1. Problem Statement & Current Defect

`DELETE /api/auth/account` (`backend/routes/authRoutes.js` → `deleteAccount` in `backend/controllers/authController.js`) is implemented to permanently delete an authenticated owner's account and all associated family `PatientProfile` records inside a mandatory MongoDB transaction (`runRequiredTransaction` in `backend/utils/mongoTransaction.js`).

To let future clinical modules clean up owner- or patient-scoped data without coupling `authController.js` to every model, `backend/controllers/authController.js` defines and exports:

```js
const ACCOUNT_CASCADE_CLEANUP_HANDLERS = [];
```

Inside `deleteAccount`, after collecting `ownedProfileIds` from `PatientProfile.find({ accountOwnerId: userId }, '_id', { session })`, the transaction loops over `ACCOUNT_CASCADE_CLEANUP_HANDLERS`, awaiting each `cleanupHandler({ userId, ownedProfileIds, session })` before calling `PatientProfile.deleteMany` and `User.deleteOne`.

### Current Defect

1. `ACCOUNT_CASCADE_CLEANUP_HANDLERS` is currently **empty** (`[]`). No registration helper exists, and neither `backend/controllers/recordController.js`, `backend/routes/recordRoutes.js`, `backend/models/MedicalRecord.js`, nor `backend/server.js` registers a cleanup handler.
2. `MedicalRecord` (`backend/models/MedicalRecord.js`) is currently scoped by `userId` (`ref: 'User'`, `required: true`), and uploaded documents may be persisted in either:
   - **MongoDB GridFS** (`medicalRecords` bucket via `gridFsFileId`), or
   - **Local disk storage** (`backend/uploads/` via `storageKey`).
3. When a user runs `DELETE /api/auth/account`:
   - Their `User` document and all owned `PatientProfile` documents (active and archived) are deleted.
   - **All of their `MedicalRecord` documents remain orphaned in MongoDB.**
   - **All associated GridFS file metadata/chunks (`medicalRecords.files`, `medicalRecords.chunks`) remain orphaned in MongoDB.**
   - **All local disk upload files in `backend/uploads/` remain orphaned on disk.**

Because single-record deletion (`DELETE /api/records/:id`) is JWT-authenticated and the deleted user's `User` document no longer exists, the deleted user cannot even authenticate afterward to clean up those remaining records.

---

## 2. Proposed Two-Phase Cleanup Architecture

File storage deletions (GridFS `GridFSBucket.delete` in `backend/services/fileStorageService.js` and `fs.promises.unlink` in `backend/middleware/uploadMiddleware.js`) are **not** enrolled in the Mongoose `ClientSession` transaction:

- `safeUnlinkUpload(storageKey)` operates on the OS filesystem, which MongoDB cannot roll back.
- `deleteFileFromGridFS(fileId)` executes `await bucket.delete(objectId)` without a transaction `session` (and ignores `FileNotFound` / swallows errors cleanly).

Calling file-deletion helpers **before** `session.commitTransaction()` would permanently destroy user documents even if `PatientProfile.deleteMany`, `User.deleteOne`, or `commitTransaction()` subsequently failed and rolled back the user's account.

Cleanup must therefore be split into **two strict phases**:

### Phase 1 — Inside `runRequiredTransaction` (Atomic Metadata Deletion)

Before `PatientProfile.deleteMany` and `User.deleteOne`:

1. **Query storage references explicitly (`select: false` fields):**
   Both `storageKey` and `gridFsFileId` are defined with `select: false` in `backend/models/MedicalRecord.js`. Inside the transaction, query:
   ```js
   const recordsToDelete = await MedicalRecord.find(
     ownershipFilter,
     'storageKey gridFsFileId',
     { session }
   )
     .select('+storageKey +gridFsFileId')
     .lean();
   ```
   - Under the current schema, `ownershipFilter` is `{ userId }`.
   - Once Member 2 migrates `MedicalRecord` to patient-profile ownership (per `docs/database-schema.md` Section 5), update the filter to cover both legacy and patient-scoped records safely:
     ```js
     { $or: [{ userId }, { accountOwnerId: userId }, { patientProfileId: { $in: ownedProfileIds } }] }
     ```
2. **Delete `MedicalRecord` documents transactionally:**
   ```js
   await MedicalRecord.deleteMany(ownershipFilter, { session });
   ```
3. **Queue storage cleanup targets for Phase 2** (and optionally persist outbox entries inside the same `{ session }` — see Section 3).
4. **Commit or abort atomically:**
   If `MedicalRecord.find`, `MedicalRecord.deleteMany`, `PatientProfile.deleteMany`, `User.deleteOne`, or `commitTransaction()` fails, `runRequiredTransaction` aborts the transaction. `User`, `PatientProfile`, and `MedicalRecord` remain completely intact, and **no Phase 2 file deletions run**.

### Phase 2 — Post-Commit Only (Binary Storage Deletion)

Only **after** `await runRequiredTransaction(...)` resolves cleanly:

1. Iterate through the captured `recordsToDelete` list (for example via `Promise.allSettled`):
   - If `record.gridFsFileId` is truthy: `await deleteFileFromGridFS(record.gridFsFileId)`
   - If `record.storageKey` is truthy: `await safeUnlinkUpload(record.storageKey)`
2. Preserve existing safety guarantees:
   - `deleteFileFromGridFS` skips if disconnected/unmocked and treats `FileNotFound` as already cleaned up.
   - `safeUnlinkUpload` normalizes via `path.basename`, enforces containment inside `UPLOADS_DIR + path.sep` (blocking path traversal), and treats `ENOENT` as already cleaned up.
3. Do **not** fail the HTTP response with `500` if a post-commit storage deletion encounters an I/O error after the account transaction has already committed; log sanitized error metadata (`name`/`code` only, never paths or PII) and rely on durable retry (Section 3).

---

## 3. Crash-Recovery Concern & Durable Outbox Recommendation

### Failure Window

Two-phase cleanup eliminates rollback corruption, **but introduces a narrow post-commit crash window**:

1. `runRequiredTransaction` commits (`User`, `PatientProfile`, and `MedicalRecord` are permanently deleted).
2. Before Phase 2 deletes all `gridFsFileId` and `storageKey` blobs, one of the following occurs:
   - The Node.js process crashes, is killed (`SIGKILL`), or restarts/redeploys.
   - Transient MongoDB network disconnection prevents `deleteFileFromGridFS` from completing.
   - A transient OS filesystem error (`EACCES`, `EBUSY`) prevents `safeUnlinkUpload` from completing.

Because `MedicalRecord` documents were deleted in Phase 1, an in-memory `postCommitTasks` array would be lost on process crash, leaving orphaned files permanently unreferenced.

### Recommended Durable Mechanism: Transactional Cleanup Outbox

To make post-commit storage cleanup crash-safe:

1. **Outbox collection (`StorageCleanupTask` / cleanup outbox):**
   Store minimal, PHI-free deletion work items:
   - `_id`: ObjectId
   - `storageType`: `'gridfs' | 'disk'`
   - `gridFsFileId`: ObjectId | null
   - `storageKey`: String | ''
   - `status`: `'pending' | 'failed'` (delete document on completion)
   - `attempts`: Number (`default: 0`)
   - `nextRetryAt`: Date (`default: Date.now`)
   - `lastErrorCode`: String (sanitized error name/code only)
   - `createdAt`, `updatedAt`: timestamps

   > **Privacy requirement:** Never copy clinical titles, medicines, filenames, diseases, descriptions, or user emails/names into the outbox. Keep only opaque storage references.

2. **Write outbox entries inside the Phase 1 transaction:**
   In the same `{ session }` as `MedicalRecord.deleteMany` and `User.deleteOne`, insert one outbox task per `gridFsFileId` and/or `storageKey` discovered in `recordsToDelete`.
   - If the transaction aborts, the outbox tasks also roll back automatically.
   - If the transaction commits, the outbox tasks are durably persisted on disk in MongoDB.

3. **Eager Phase 2 execution + background retry:**
   - Immediately after `runRequiredTransaction` commits, attempt deletion of the queued storage targets and delete each completed outbox document (or mark `attempts += 1`, exponential backoff `nextRetryAt`, and `lastErrorCode` on failure).
   - Run an idempotent startup/interval sweep worker (or admin/maintenance script) that claims and processes `pending` outbox records where `nextRetryAt <= new Date()`, bounded by a max-attempts cap after which entries move to `'failed'` for operator inspection.
   - Note: `saveFileToGridFS` (`backend/controllers/recordController.js`) also attaches `metadata: { recordId, userId }` to GridFS files, which can support offline audit tooling, whereas an outbox handles **both** GridFS and local disk files uniformly.

---

## 4. Required Test Cases

When implementing this fix, add tests covering all of the following without weakening existing security checks or touching production Atlas:

1. **Successful end-to-end cascade:**
   - User owns multiple `PatientProfile`s (`self`, active, archived) and multiple `MedicalRecord`s (with GridFS `gridFsFileId`, disk `storageKey`, and metadata-only records).
   - `DELETE /api/auth/account` deletes `MedicalRecord`s, `PatientProfile`s, and `User` inside `{ session }`, commits, and only **after** `commitTransaction` deletes the corresponding GridFS and disk files.
2. **Owner isolation:**
   - A second user's `MedicalRecord` documents, GridFS files, and local disk files remain completely intact.
3. **Transaction rollback safety:**
   - Failure during `MedicalRecord.deleteMany` aborts the transaction; `PatientProfile.deleteMany` and `User.deleteOne` are never called; **zero** GridFS or disk files are deleted.
   - Failure during `PatientProfile.deleteMany` or `User.deleteOne` (after `MedicalRecord.deleteMany` ran inside the session) aborts the transaction; `MedicalRecord` deletions roll back cleanly; **zero** GridFS or disk files are deleted.
4. **Unavailable transactions (`503`):**
   - Disconnected DB or standalone MongoDB returning transaction-unsupported errors responds with `503`, and **zero** `MedicalRecord`, `PatientProfile`, `User`, GridFS, or disk deletions run.
5. **Missing / empty / already-deleted files (idempotency):**
   - Account with 0 `MedicalRecord`s succeeds with `200`.
   - Records referencing non-existent GridFS files (`FileNotFound`) or missing disk files (`ENOENT`) succeed cleanly without throwing.
   - Disk cleanup rejects path-traversal `storageKey` values (`../...`) while removing valid files inside `backend/uploads/`.
6. **Post-commit cleanup failures & outbox retry (if outbox adopted):**
   - If GridFS or disk deletion throws after commit, `DELETE /api/auth/account` still returns `200`, logs sanitized metadata, leaves the retryable outbox entry pending, and a subsequent retry sweep succeeds and removes the outbox entry.
7. **Server & route wiring integration:**
   - Requiring `backend/server.js` ensures the MedicalRecord cascade handler is registered in `ACCOUNT_CASCADE_CLEANUP_HANDLERS` and actually executes on HTTP `DELETE /api/auth/account` (not only when mocked directly).

---

## 5. Coordination Required with Member 1

Because permanent account deletion (`DELETE /api/auth/account`) and `ACCOUNT_CASCADE_CLEANUP_HANDLERS` are owned by Member 1 (`backend/controllers/authController.js`), Member 2 and Member 1 should align on:

1. **Cleanup handler contract (`authController.js`):**
   - Decide whether `authController.js` adds an idempotent `registerAccountCascadeCleanupHandler(handler)` helper and a `registerPostCommitTask(fn)` callback on the handler context (alongside `{ userId, ownedProfileIds, session }`), establishing a standard pattern Member 4 can also reuse for `RiskAssessment`.
2. **Outbox ownership vs. service helper:**
   - Agree whether `StorageCleanupTask` lives as a shared utility/model managed in Member 1's transaction lifecycle or inside a shared storage cleanup service invoked via post-commit hooks.
3. **Post-commit failure semantics:**
   - Confirm that once `User` deletion commits, `DELETE /api/auth/account` returns `200 OK` even if post-commit file cleanup encounters a transient storage error (logged and retried asynchronously rather than returning a confusing `500` when the user account no longer exists).
4. **Future family-profile migration:**
   - Coordinate updates to the `MedicalRecord` deletion filter when `MedicalRecord` moves from `userId` to `{ accountOwnerId, patientProfileId }`, and ensure `archiveAccount` (`PATCH /api/auth/archive-account`) continues to **preserve** all `MedicalRecord` docs and files.

---

## 6. Files Likely to Change & Compatibility Risks with Existing Tests

### Files Likely to Modify in Follow-Up Implementation

| File | Role of Change |
| --- | --- |
| `backend/controllers/authController.js` | Add duplicate-safe handler registration (if used) and post-commit phase execution after `runRequiredTransaction` commits |
| `backend/controllers/recordController.js` (or new `backend/services/recordCascadeCleanupService.js`) | Query `storageKey` + `gridFsFileId`, run `MedicalRecord.deleteMany({ userId }, { session })`, queue Phase 2 GridFS/disk cleanup (and optional outbox tasks) |
| `backend/routes/recordRoutes.js` or `backend/server.js` | Ensure the cascade handler module is loaded and registered when the Express app initializes |
| `backend/models/StorageCleanupTask.js` *(optional, if outbox implemented)* | Durable outbox schema for crash-safe GridFS/disk deletion retries |
| `backend/tests/deleteAccount.test.js` & `backend/tests/records.test.js` | Unit and HTTP integration tests covering cascade DB delete, post-commit storage delete, rollbacks, and `opLog` |
| `docs/database-schema.md` & `docs/api-contracts.md` | Update cascade cleanup implementation notes once deployed |

### Compatibility Risks with Existing Tests (`backend/tests/deleteAccount.test.js`)

Direct inspection of `backend/tests/deleteAccount.test.js` reveals a critical test-compatibility hazard:

1. Member 1's unit tests in `backend/tests/deleteAccount.test.js` run **with MongoDB disconnected (`mongoose.connection.readyState === 0`)**. They monkeypatch `mongoose.startSession`, `User.findById`, `User.deleteOne`, `PatientProfile.find`, and `PatientProfile.deleteMany`, **but do not mock `MedicalRecord`**.
2. Furthermore, `deleteAccount.test.js` asserts the exact `opLog` array produced during a simulated account deletion:
   ```js
   assert.deepStrictEqual(opLog, [
     'startTransaction',
     `profileDeleteMany:${ownerAId}:isActiveFilter=undefined`,
     `userDeleteOne:${ownerAId}`,
     'commitTransaction',
     'endSession'
   ]);
   ```
3. **Failure mode if unguarded:** If a globally registered `MedicalRecord` cleanup handler executes `await MedicalRecord.find(...)` / `MedicalRecord.deleteMany(...)` unconditionally when `mongoose.connection.readyState !== 1` and `MedicalRecord` is unmocked, Mongoose 8 will buffer those queries until timeout, causing `backend/tests/deleteAccount.test.js` to hang and fail.
4. **Safe mitigations:**
   - Either guard `MedicalRecord` queries in the cleanup handler when disconnected **and** unmocked (similar to `shouldQueryMedicalRecords()` in `backend/controllers/dashboardController.js` — safe in production because `runRequiredTransaction` already rejects disconnected non-mocked sessions with `503`), **or** update `backend/tests/deleteAccount.test.js` cleanly in coordination with Member 1 so `MedicalRecord` (and any outbox model) is mocked explicitly and verified in `opLog`.
