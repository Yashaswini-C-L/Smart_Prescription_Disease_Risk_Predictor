const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const app = require('../server');
const User = require('../models/User');
const MedicalRecord = require('../models/MedicalRecord');
const {
  createRecord,
  getRecords,
  getRecordById,
  getRecordFile,
  deleteRecord,
  parseMedicinesField,
  validateRecordInput
} = require('../controllers/recordController');
const { getDashboardSummary } = require('../controllers/dashboardController');
const {
  UPLOADS_DIR,
  MAX_FILE_SIZE_BYTES,
  validateFileMagicBytes,
  safeUnlinkUpload
} = require('../middleware/uploadMiddleware');

const mockReqRes = ({ body = {}, query = {}, params = {}, user = null, file = null } = {}) => {
  const req = { body, query, params, user, file, headers: {}, ip: '127.0.0.1' };
  const res = {
    statusCode: 200,
    jsonData: null,
    headers: {},
    sentFile: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.jsonData = data;
      return this;
    },
    sendFile(filePath) {
      this.sentFile = filePath;
      return this;
    }
  };
  return { req, res };
};

const tempFiles = [];
const createTempFile = async (ext, contentBuffer) => {
  const filePath = path.join(
    os.tmpdir(),
    `medrec-test-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`
  );
  await fs.promises.writeFile(filePath, contentBuffer);
  tempFiles.push(filePath);
  return filePath;
};

afterEach(async () => {
  while (tempFiles.length > 0) {
    const file = tempFiles.pop();
    try {
      await fs.promises.unlink(file);
    } catch {
      // Ignore already deleted temp files
    }
  }
});

describe('Task 1: MedicalRecord Schema, Indexes & Input Validation', () => {
  it('defines required schema paths, timestamps, and timeline indexes', () => {
    const paths = MedicalRecord.schema.paths;
    assert.ok(paths.userId);
    assert.ok(paths.recordType);
    assert.ok(paths.title);
    assert.ok(paths.recordDate);
    assert.ok(paths.disease);
    assert.ok(paths.description);
    assert.ok(paths.fileName);
    assert.ok(paths.fileUrl);
    assert.ok(paths.storageKey);
    assert.ok(paths.medicines);
    assert.ok(paths.createdAt);
    assert.ok(paths.updatedAt);

    const indexes = MedicalRecord.schema.indexes();
    assert.ok(indexes.some(([fields]) => fields.userId === 1 && fields.recordDate === -1));
  });

  it('parses medicine details and validates disease/description fields', () => {
    const meds = parseMedicinesField(
      '[{"name":"Metformin","dosage":"500mg","frequency":"Twice daily","duration":"30 days"}]'
    );
    assert.strictEqual(meds.valid, true);
    assert.deepStrictEqual(meds.value, [
      { name: 'Metformin', dosage: '500mg', frequency: 'Twice daily', duration: '30 days' }
    ]);

    const validInput = validateRecordInput({
      recordType: 'prescription',
      title: 'Endocrinology Follow-up',
      recordDate: '2026-11-20',
      doctorOrLabName: 'City Health Clinic',
      disease: 'Type 2 Diabetes',
      description: 'Continue Metformin with diet monitoring',
      medicines: meds.value
    });
    assert.strictEqual(validInput.valid, true);
    assert.strictEqual(validInput.data.disease, 'Type 2 Diabetes');
    assert.strictEqual(validInput.data.description, 'Continue Metformin with diet monitoring');

    assert.strictEqual(
      validateRecordInput({ recordType: 'invalid', title: 'Visit', recordDate: '2026-11-20' }).valid,
      false
    );
    assert.strictEqual(
      validateRecordInput({ recordType: 'lab_report', title: 'X', recordDate: '2026-11-20' }).valid,
      false
    );
    assert.strictEqual(
      validateRecordInput({ recordType: 'lab_report', title: 'Blood Panel', recordDate: 'bad-date' }).valid,
      false
    );
  });
});

describe('Task 2 & 3: File Type, Magic-Byte & Storage Security', () => {
  it('validates authentic PDF, JPG, PNG magic bytes and rejects spoofed files', async () => {
    const pdfFile = await createTempFile('.pdf', Buffer.from('%PDF-1.7\n...'));
    const jpgFile = await createTempFile('.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    const pngFile = await createTempFile(
      '.png',
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    );
    const spoofedPdf = await createTempFile('.pdf', Buffer.from('NOT_A_PDF_SCRIPT'));

    assert.strictEqual(await validateFileMagicBytes(pdfFile, 'application/pdf'), true);
    assert.strictEqual(await validateFileMagicBytes(jpgFile, 'image/jpeg'), true);
    assert.strictEqual(await validateFileMagicBytes(pngFile, 'image/png'), true);
    assert.strictEqual(await validateFileMagicBytes(spoofedPdf, 'application/pdf'), false);
  });

  it('prevents path traversal when unlinking stored files', async () => {
    const outsideFile = await createTempFile('.txt', Buffer.from('keep'));
    await safeUnlinkUpload(`../../${path.basename(outsideFile)}`);
    assert.strictEqual(fs.existsSync(outsideFile), true);
  });
});

describe('Task 2, 3, 4: Upload, Retrieval, Chronological Sorting & Ownership', () => {
  const userA = { _id: '673cf9010000000000000001', name: 'Patient A', email: 'a@example.com' };
  const userB = { _id: '673cf9010000000000000002', name: 'Patient B', email: 'b@example.com' };

  it('creates prescription and laboratory report records without leaking storageKey', async () => {
    const origCreate = MedicalRecord.create;
    const savedDocs = [];
    MedicalRecord.create = async (doc) => {
      savedDocs.push(doc);
      return doc;
    };

    try {
      const rxReq = mockReqRes({
        user: userA,
        body: {
          recordType: 'prescription',
          title: 'Cardiology Prescription',
          recordDate: '2026-11-20',
          doctorOrLabName: 'Dr. Nair',
          disease: 'Hypertension',
          description: 'Morning antihypertensive regimen',
          medicines: '[{"name":"Amlodipine","dosage":"5mg","frequency":"Once daily"}]'
        }
      });
      await createRecord(rxReq.req, rxReq.res);
      assert.strictEqual(rxReq.res.statusCode, 201);
      assert.strictEqual(rxReq.res.jsonData.data.disease, 'Hypertension');
      assert.strictEqual(rxReq.res.jsonData.data.medicines[0].name, 'Amlodipine');
      assert.strictEqual(rxReq.res.jsonData.data.storageKey, undefined);

      const labReq = mockReqRes({
        user: userA,
        body: {
          recordType: 'lab_report',
          title: 'Lipid Profile Report',
          recordDate: '2026-11-18',
          doctorOrLabName: 'Metro Diagnostics',
          disease: 'Dyslipidemia',
          description: 'Fasting lipid panel results'
        }
      });
      await createRecord(labReq.req, labReq.res);
      assert.strictEqual(labReq.res.statusCode, 201);
      assert.strictEqual(labReq.res.jsonData.data.recordType, 'lab_report');
      assert.strictEqual(labReq.res.jsonData.data.description, 'Fasting lipid panel results');
      assert.strictEqual(savedDocs[0].userId, userA._id);
      assert.strictEqual(savedDocs[1].userId, userA._id);
    } finally {
      MedicalRecord.create = origCreate;
    }
  });

  it('combines prescriptions and lab reports, sorts chronologically, and blocks cross-user IDOR', async () => {
    const origFind = MedicalRecord.find;
    const origFindOne = MedicalRecord.findOne;
    const origFindOneAndDelete = MedicalRecord.findOneAndDelete;

    let capturedQuery = null;
    let capturedSort = null;

    MedicalRecord.find = (query) => {
      capturedQuery = query;
      return {
        sort(sortObj) {
          capturedSort = sortObj;
          return {
            lean: async () => [
              { _id: '673d0a000000000000000001', userId: userA._id, recordType: 'prescription', title: 'Rx', storageKey: 'secret.pdf' },
              { _id: '673d0a000000000000000002', userId: userA._id, recordType: 'lab_report', title: 'Lab', storageKey: 'secret2.pdf' }
            ]
          };
        }
      };
    };

    MedicalRecord.findOne = (query) => ({
      select: () => ({ lean: async () => (query.userId === userA._id ? { _id: query._id, userId: userA._id } : null) }),
      lean: async () => (query.userId === userA._id ? { _id: query._id, userId: userA._id, title: 'Owned Record' } : null)
    });

    MedicalRecord.findOneAndDelete = (query) => ({
      select: async () => (query.userId === userA._id ? { _id: query._id, userId: userA._id } : null)
    });

    try {
      const timelineAsc = mockReqRes({
        user: userA,
        query: { type: 'all', sort: 'asc', search: 'Lipid' }
      });
      await getRecords(timelineAsc.req, timelineAsc.res);
      assert.strictEqual(timelineAsc.res.statusCode, 200);
      assert.strictEqual(timelineAsc.res.jsonData.data.length, 2);
      assert.strictEqual(timelineAsc.res.jsonData.data[0].storageKey, undefined);
      assert.strictEqual(capturedQuery.userId, userA._id);
      assert.strictEqual(capturedQuery.recordType, undefined);
      assert.deepStrictEqual(capturedSort, { recordDate: 1, createdAt: 1 });

      const labOnly = mockReqRes({
        user: userA,
        query: { type: 'lab_report', sort: 'desc' }
      });
      await getRecords(labOnly.req, labOnly.res);
      assert.strictEqual(labOnly.res.statusCode, 200);
      assert.strictEqual(capturedQuery.recordType, 'lab_report');
      assert.deepStrictEqual(capturedSort, { recordDate: -1, createdAt: -1 });

      // Cross-user isolation check (Patient B cannot read or delete Patient A's record)
      const crossRead = mockReqRes({
        user: userB,
        params: { id: '673d0a000000000000000001' }
      });
      await getRecordById(crossRead.req, crossRead.res);
      assert.strictEqual(crossRead.res.statusCode, 404);

      const crossFile = mockReqRes({
        user: userB,
        params: { id: '673d0a000000000000000001' }
      });
      await getRecordFile(crossFile.req, crossFile.res);
      assert.strictEqual(crossFile.res.statusCode, 404);

      const crossDelete = mockReqRes({
        user: userB,
        params: { id: '673d0a000000000000000001' }
      });
      await deleteRecord(crossDelete.req, crossDelete.res);
      assert.strictEqual(crossDelete.res.statusCode, 404);
    } finally {
      MedicalRecord.find = origFind;
      MedicalRecord.findOne = origFindOne;
      MedicalRecord.findOneAndDelete = origFindOneAndDelete;
    }
  });
});

describe('HTTP Multipart Upload (Valid & Unsuccessful), File Retrieval, Deletion & Dashboard', () => {
  const sendMultipart = ({ port, token, fields, file }) =>
    new Promise((resolve, reject) => {
      const boundary = '----Member2Boundary9f8a7b6c';
      const chunks = [];

      for (const [key, val] of Object.entries(fields)) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`
          )
        );
      }

      if (file) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.mime}\r\n\r\n`
          )
        );
        chunks.push(file.buffer);
        chunks.push(Buffer.from('\r\n'));
      }

      chunks.push(Buffer.from(`--${boundary}--\r\n`));
      const body = Buffer.concat(chunks);

      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/records',
          method: 'POST',
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length
          }
        },
        (res) => {
          let data = '';
          res.on('data', (c) => (data += c));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
        }
      );
      req.on('error', reject);
      req.write(body);
      req.end();
    });

  it('handles valid PDF upload, rejects unsupported/spoofed/oversized uploads, serves file, and deletes cleanly', async () => {
    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'member2_test_jwt_secret_key_with_32_plus_characters';

    const origFindUser = User.findById;
    const origCreate = MedicalRecord.create;
    const origFindOne = MedicalRecord.findOne;
    const origFindOneAndDelete = MedicalRecord.findOneAndDelete;

    const fakeUser = {
      _id: '673cf9010000000000000001',
      name: 'Member Two Patient',
      email: 'patient2@example.com'
    };

    const dbStore = new Map();
    User.findById = () => ({ select: async () => fakeUser });
    MedicalRecord.create = async (doc) => {
      dbStore.set(doc._id.toString(), doc);
      return doc;
    };
    MedicalRecord.findOne = (query) => {
      const rec = dbStore.get(String(query._id));
      const matched = rec && String(rec.userId) === String(query.userId) ? rec : null;
      return {
        select: () => ({ lean: async () => matched }),
        lean: async () => matched
      };
    };
    MedicalRecord.findOneAndDelete = (query) => ({
      select: async () => {
        const rec = dbStore.get(String(query._id));
        if (rec && String(rec.userId) === String(query.userId)) {
          dbStore.delete(String(query._id));
          return rec;
        }
        return null;
      }
    });

    const token = jwt.sign({}, process.env.JWT_SECRET, {
      algorithm: 'HS256',
      issuer: 'smart-prescription-api',
      subject: fakeUser._id,
      expiresIn: '1h'
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address();

    try {
      // 1. Unauthenticated upload rejected (401)
      const unauth = await sendMultipart({
        port,
        token: null,
        fields: { recordType: 'prescription', title: 'Test', recordDate: '2026-11-20' }
      });
      assert.strictEqual(unauth.status, 401);

      // 2. Unsupported file extension rejected (400)
      const badExt = await sendMultipart({
        port,
        token,
        fields: { recordType: 'prescription', title: 'Bad File', recordDate: '2026-11-20' },
        file: { name: 'malware.exe', mime: 'application/x-msdownload', buffer: Buffer.from('MZ...') }
      });
      assert.strictEqual(badExt.status, 400);
      assert.match(badExt.body.message, /PDF, JPG, and PNG/i);

      // 3. Spoofed PDF magic bytes rejected (400)
      const spoofed = await sendMultipart({
        port,
        token,
        fields: { recordType: 'lab_report', title: 'Spoofed Lab', recordDate: '2026-11-20' },
        file: { name: 'fake.pdf', mime: 'application/pdf', buffer: Buffer.from('NOT_A_REAL_PDF') }
      });
      assert.strictEqual(spoofed.status, 400);
      assert.match(spoofed.body.message, /does not match/i);

      // 4. Oversized file (> 10 MB) rejected (400)
      const oversizedBuffer = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1024, 0x41);
      oversizedBuffer.write('%PDF-1.4', 0, 'ascii');
      const oversized = await sendMultipart({
        port,
        token,
        fields: { recordType: 'lab_report', title: 'Too Large', recordDate: '2026-11-20' },
        file: { name: 'huge.pdf', mime: 'application/pdf', buffer: oversizedBuffer }
      });
      assert.strictEqual(oversized.status, 400);
      assert.match(oversized.body.message, /10 MB/i);

      // 5. Valid PDF upload succeeds (201)
      const validUpload = await sendMultipart({
        port,
        token,
        fields: {
          recordType: 'prescription',
          title: 'Cardiology Prescription',
          recordDate: '2026-11-20',
          doctorOrLabName: 'Heart Care Center',
          disease: 'Hypertension',
          description: 'Blood pressure control plan',
          medicines: '[{"name":"Losartan","dosage":"50mg","frequency":"Once daily"}]'
        },
        file: {
          name: 'cardiology-rx.pdf',
          mime: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF')
        }
      });

      assert.strictEqual(validUpload.status, 201);
      assert.strictEqual(validUpload.body.success, true);
      const recordId = validUpload.body.data._id;
      assert.strictEqual(validUpload.body.data.fileName, 'cardiology-rx.pdf');
      assert.strictEqual(validUpload.body.data.fileUrl, `/api/records/${recordId}/file`);
      assert.strictEqual(validUpload.body.data.storageKey, undefined);

      const storedRecord = dbStore.get(recordId);
      const storedPath = path.join(UPLOADS_DIR, storedRecord.storageKey);
      assert.strictEqual(fs.existsSync(storedPath), true);

      // 6. Secure file download succeeds for owner (200)
      const fileDownload = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: `/api/records/${recordId}/file`,
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` }
          },
          (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, contentType: res.headers['content-type'], body: Buffer.concat(chunks).toString('ascii') }));
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.strictEqual(fileDownload.status, 200);
      assert.match(fileDownload.contentType, /application\/pdf/);
      assert.match(fileDownload.body, /^%PDF-1\.4/);

      // 7. Delete record removes DB entry and disk file (200)
      const delRes = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: `/api/records/${recordId}`,
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` }
          },
          (res) => {
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(fs.existsSync(storedPath), false);
    } finally {
      server.close();
      User.findById = origFindUser;
      MedicalRecord.create = origCreate;
      MedicalRecord.findOne = origFindOne;
      MedicalRecord.findOneAndDelete = origFindOneAndDelete;
      if (prevSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevSecret;
    }
  });

  it('aggregates prescription, lab report, and medication counts into dashboard summary', async () => {
    const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    const origFind = MedicalRecord.find;
    const findFilters = [];

    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      get: () => 1
    });

    MedicalRecord.find = (filter) => {
      findFilters.push(filter);
      return {
        sort: () => ({
          select: () => ({
            lean: async () => [
              {
                _id: '673d0a000000000000000001',
                recordType: 'prescription',
                title: 'Endocrinology Rx 1',
                recordDate: '2026-11-20T00:00:00.000Z',
                medicines: [{ name: 'Metformin' }, { name: 'Aspirin' }]
              },
              {
                _id: '673d0a000000000000000002',
                recordType: 'lab_report',
                title: 'HbA1c Blood Panel',
                recordDate: '2026-11-18T00:00:00.000Z',
                medicines: []
              },
              {
                _id: '673d0a000000000000000003',
                recordType: 'prescription',
                title: 'Endocrinology Rx 2',
                recordDate: '2026-11-15T00:00:00.000Z',
                medicines: [{ name: 'metformin' }, { name: 'Losartan' }]
              },
              {
                _id: '673d0a000000000000000004',
                recordType: 'lab_report',
                title: 'Lipid Profile',
                recordDate: '2026-11-10T00:00:00.000Z',
                medicines: []
              },
              {
                _id: '673d0a000000000000000005',
                recordType: 'prescription',
                title: 'Cardiology Follow-up',
                recordDate: '2026-11-05T00:00:00.000Z',
                medicines: [{ name: 'ASPIRIN' }]
              },
              {
                _id: '673d0a000000000000000006',
                recordType: 'lab_report',
                title: 'Older Kidney Panel',
                recordDate: '2026-11-01T00:00:00.000Z',
                medicines: []
              }
            ]
          })
        })
      };
    };

    const ownerId = '673cf9010000000000000001';

    try {
      const { req, res } = mockReqRes({
        user: { _id: ownerId, name: 'Patient', email: 'p@example.com' }
      });
      req.patientProfile = {
        _id: '673cf9010000000000000051',
        accountOwnerId: ownerId,
        name: 'Patient',
        relationship: 'self',
        isActive: true
      };
      await getDashboardSummary(req, res);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(findFilters.length, 1);
      assert.deepStrictEqual(findFilters[0], { userId: ownerId });
      assert.strictEqual(res.jsonData.data.stats.totalPrescriptions, 3);
      assert.strictEqual(res.jsonData.data.stats.totalLabReports, 3);
      // Case-insensitive deduplication across Metformin/metformin, Aspirin/ASPIRIN, Losartan -> 3 unique active meds
      assert.strictEqual(res.jsonData.data.stats.activeMedicationsCount, 3);
      assert.strictEqual(res.jsonData.data.recentRecords.length, 5);
      assert.strictEqual(res.jsonData.data.latestAssessment, null);

      // Non-self family profiles must not query or leak owner-scoped records before MedicalRecord supports patientProfileId
      const familyReqRes = mockReqRes({
        user: { _id: ownerId, name: 'Patient', email: 'p@example.com' }
      });
      familyReqRes.req.patientProfile = {
        _id: '673cf9010000000000000052',
        accountOwnerId: ownerId,
        name: 'Daughter',
        relationship: 'daughter',
        isActive: true
      };
      await getDashboardSummary(familyReqRes.req, familyReqRes.res);
      assert.strictEqual(familyReqRes.res.statusCode, 200);
      assert.strictEqual(findFilters.length, 1);
      assert.strictEqual(familyReqRes.res.jsonData.data.stats.totalPrescriptions, 0);
      assert.strictEqual(familyReqRes.res.jsonData.data.stats.totalLabReports, 0);
      assert.strictEqual(familyReqRes.res.jsonData.data.stats.activeMedicationsCount, 0);
      assert.deepStrictEqual(familyReqRes.res.jsonData.data.recentRecords, []);
    } finally {
      MedicalRecord.find = origFind;
      if (origReadyDesc) {
        Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
      } else {
        delete mongoose.connection.readyState;
      }
    }
    assert.strictEqual(mongoose.connection.readyState, 0);
  });
});
