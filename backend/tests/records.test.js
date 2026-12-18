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
const PatientProfile = require('../models/PatientProfile');
const MedicalRecord = require('../models/MedicalRecord');
const RiskAssessment = require('../models/RiskAssessment');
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

const mockReqRes = ({
  body = {},
  query = {},
  params = {},
  user = null,
  accountOwnerId = null,
  patientProfile = null,
  file = null
} = {}) => {
  const req = {
    body,
    query,
    params,
    user,
    accountOwnerId: accountOwnerId || user?._id || null,
    patientProfile,
    file,
    headers: {},
    ip: '127.0.0.1'
  };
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
  it('defines patient-scoped schema paths (accountOwnerId, patientProfileId), timestamps, and compound indexes', () => {
    const paths = MedicalRecord.schema.paths;
    assert.ok(paths.accountOwnerId);
    assert.ok(paths.patientProfileId);
    assert.ok(paths.userId);
    assert.strictEqual(paths.accountOwnerId.isRequired, true);
    assert.strictEqual(paths.accountOwnerId.options.immutable, true);
    assert.strictEqual(paths.patientProfileId.isRequired, true);
    assert.strictEqual(paths.patientProfileId.options.immutable, true);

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
    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.accountOwnerId === 1 &&
          fields.patientProfileId === 1 &&
          fields.recordDate === -1 &&
          fields.createdAt === -1
      )
    );
    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.accountOwnerId === 1 &&
          fields.patientProfileId === 1 &&
          fields.recordType === 1 &&
          fields.recordDate === -1
      )
    );
  });

  it('mirrors accountOwnerId to userId during validation for backward compatibility', async () => {
    const doc = new MedicalRecord({
      accountOwnerId: '673cf9010000000000000001',
      patientProfileId: '673cf9010000000000000011',
      recordType: 'prescription',
      title: 'Checkup Rx',
      recordDate: new Date('2026-11-20')
    });
    await doc.validate();
    assert.strictEqual(String(doc.userId), '673cf9010000000000000001');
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

describe('Task 2, 3, 4: Patient-Level Isolation, Sorting & Ownership', () => {
  const userJohn = { _id: '673cf9010000000000000001', name: 'John', email: 'john@example.com' };
  const userForeign = { _id: '673cf9010000000000000002', name: 'Foreign', email: 'foreign@example.com' };

  const johnSelfProfile = {
    _id: '673cf9010000000000000011',
    accountOwnerId: userJohn._id,
    name: 'John Self',
    relationship: 'self',
    isActive: true
  };
  const priyaParentProfile = {
    _id: '673cf9010000000000000012',
    accountOwnerId: userJohn._id,
    name: 'Priya Sharma',
    relationship: 'parent',
    isActive: true
  };
  const foreignSelfProfile = {
    _id: '673cf9010000000000000021',
    accountOwnerId: userForeign._id,
    name: 'Foreign Self',
    relationship: 'self',
    isActive: true
  };

  it('creates records scoped to validated accountOwnerId + patientProfileId and ignores spoofed client IDs', async () => {
    const origCreate = MedicalRecord.create;
    const savedDocs = [];
    MedicalRecord.create = async (doc) => {
      savedDocs.push(doc);
      return doc;
    };

    try {
      const rxReq = mockReqRes({
        user: userJohn,
        patientProfile: johnSelfProfile,
        body: {
          userId: userForeign._id,
          accountOwnerId: userForeign._id,
          recordType: 'prescription',
          title: 'John Cardiology Rx',
          recordDate: '2026-11-20',
          doctorOrLabName: 'Dr. Nair',
          disease: 'Hypertension',
          description: 'Morning antihypertensive regimen',
          medicines: '[{"name":"Amlodipine","dosage":"5mg","frequency":"Once daily"}]'
        }
      });
      await createRecord(rxReq.req, rxReq.res);
      assert.strictEqual(rxReq.res.statusCode, 201);
      assert.strictEqual(rxReq.res.jsonData.data.accountOwnerId, userJohn._id);
      assert.strictEqual(rxReq.res.jsonData.data.patientProfileId, johnSelfProfile._id);
      assert.strictEqual(rxReq.res.jsonData.data.storageKey, undefined);

      const labReq = mockReqRes({
        user: userJohn,
        patientProfile: priyaParentProfile,
        body: {
          userId: userForeign._id,
          accountOwnerId: userForeign._id,
          recordType: 'lab_report',
          title: 'Priya Lipid Profile',
          recordDate: '2026-11-18',
          doctorOrLabName: 'Metro Diagnostics',
          disease: 'Dyslipidemia',
          description: 'Fasting lipid panel results'
        }
      });
      await createRecord(labReq.req, labReq.res);
      assert.strictEqual(labReq.res.statusCode, 201);
      assert.strictEqual(savedDocs[0].accountOwnerId, userJohn._id);
      assert.strictEqual(savedDocs[0].patientProfileId, johnSelfProfile._id);
      assert.strictEqual(savedDocs[1].accountOwnerId, userJohn._id);
      assert.strictEqual(savedDocs[1].patientProfileId, priyaParentProfile._id);
    } finally {
      MedicalRecord.create = origCreate;
    }
  });

  it('isolates timeline queries, single-record reads, file reads, and deletes between John and Priya', async () => {
    const origFind = MedicalRecord.find;
    const origFindOne = MedicalRecord.findOne;
    const origFindOneAndDelete = MedicalRecord.findOneAndDelete;

    const store = [
      {
        _id: '673d0a000000000000000001',
        accountOwnerId: userJohn._id,
        patientProfileId: johnSelfProfile._id,
        recordType: 'prescription',
        title: 'John Rx',
        recordDate: new Date('2026-11-20'),
        storageKey: 'john-secret.pdf'
      },
      {
        _id: '673d0a000000000000000002',
        accountOwnerId: userJohn._id,
        patientProfileId: priyaParentProfile._id,
        recordType: 'lab_report',
        title: 'Priya Lab',
        recordDate: new Date('2026-11-19'),
        storageKey: 'priya-secret.pdf'
      }
    ];

    let capturedQuery = null;
    let capturedSort = null;

    MedicalRecord.find = (query) => {
      capturedQuery = query;
      return {
        sort(sortObj) {
          capturedSort = sortObj;
          const matches = store.filter(
            (doc) =>
              String(doc.accountOwnerId) === String(query.accountOwnerId) &&
              String(doc.patientProfileId) === String(query.patientProfileId) &&
              (!query.recordType || doc.recordType === query.recordType)
          );
          return { lean: async () => matches };
        }
      };
    };

    const matchSingle = (query) =>
      store.find(
        (doc) =>
          String(doc._id) === String(query._id) &&
          String(doc.accountOwnerId) === String(query.accountOwnerId) &&
          String(doc.patientProfileId) === String(query.patientProfileId)
      ) || null;

    MedicalRecord.findOne = (query) => {
      const matched = matchSingle(query);
      return {
        select: () => ({ lean: async () => matched }),
        lean: async () => matched
      };
    };

    MedicalRecord.findOneAndDelete = (query) => ({
      select: async () => matchSingle(query)
    });

    try {
      const johnTimeline = mockReqRes({
        user: userJohn,
        patientProfile: johnSelfProfile,
        query: { type: 'all', sort: 'asc' }
      });
      await getRecords(johnTimeline.req, johnTimeline.res);
      assert.strictEqual(johnTimeline.res.statusCode, 200);
      assert.strictEqual(johnTimeline.res.jsonData.data.length, 1);
      assert.strictEqual(johnTimeline.res.jsonData.data[0].title, 'John Rx');
      assert.strictEqual(johnTimeline.res.jsonData.data[0].storageKey, undefined);
      assert.strictEqual(capturedQuery.accountOwnerId, userJohn._id);
      assert.strictEqual(capturedQuery.patientProfileId, johnSelfProfile._id);
      assert.deepStrictEqual(capturedSort, { recordDate: 1, createdAt: 1 });

      const priyaTimeline = mockReqRes({
        user: userJohn,
        patientProfile: priyaParentProfile,
        query: { type: 'lab_report', sort: 'desc' }
      });
      await getRecords(priyaTimeline.req, priyaTimeline.res);
      assert.strictEqual(priyaTimeline.res.statusCode, 200);
      assert.strictEqual(priyaTimeline.res.jsonData.data.length, 1);
      assert.strictEqual(priyaTimeline.res.jsonData.data[0].title, 'Priya Lab');
      assert.strictEqual(capturedQuery.patientProfileId, priyaParentProfile._id);

      // Cross-profile isolation within same account (Priya cannot access/delete John's record)
      for (const fn of [getRecordById, getRecordFile, deleteRecord]) {
        const crossProfile = mockReqRes({
          user: userJohn,
          patientProfile: priyaParentProfile,
          params: { id: '673d0a000000000000000001' }
        });
        await fn(crossProfile.req, crossProfile.res);
        assert.strictEqual(crossProfile.res.statusCode, 404);
      }

      // Cross-owner isolation
      for (const fn of [getRecordById, getRecordFile, deleteRecord]) {
        const crossOwner = mockReqRes({
          user: userForeign,
          patientProfile: foreignSelfProfile,
          params: { id: '673d0a000000000000000001' }
        });
        await fn(crossOwner.req, crossOwner.res);
        assert.strictEqual(crossOwner.res.statusCode, 404);
      }
    } finally {
      MedicalRecord.find = origFind;
      MedicalRecord.findOne = origFindOne;
      MedicalRecord.findOneAndDelete = origFindOneAndDelete;
    }
  });
});

describe('HTTP Multipart Upload, Patient Context Validation, Temp File Cleanup & Dashboard', () => {
  const sendMultipart = ({ port, token, query = '', fields = {}, file = null }) =>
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
          path: `/api/records${query}`,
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

  const makeJsonGetOrDelete = ({ port, token, method = 'GET', path: reqPath }) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: reqPath,
          method,
          headers: token ? { Authorization: `Bearer ${token}` } : {}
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

  it('enforces patientProfileId on all record HTTP routes, cleans up temp files when profile validation fails, and isolates John vs Priya', async () => {
    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'member2_test_jwt_secret_key_with_32_plus_characters';

    const origFindUser = User.findById;
    const origFindProfile = PatientProfile.findOne;
    const origCreate = MedicalRecord.create;
    const origFind = MedicalRecord.find;
    const origFindOne = MedicalRecord.findOne;
    const origFindOneAndDelete = MedicalRecord.findOneAndDelete;

    const johnUserId = '673cf9010000000000000001';
    const foreignUserId = '673cf9010000000000000099';
    const johnSelfId = '673cf9010000000000000011';
    const priyaId = '673cf9010000000000000012';
    const archivedId = '673cf9010000000000000013';
    const foreignProfileId = '673cf9010000000000000091';

    const fakeUser = {
      _id: johnUserId,
      name: 'John',
      email: 'john@example.com',
      isActive: true,
      tokenVersion: 0
    };

    const profileStore = [
      { _id: johnSelfId, accountOwnerId: johnUserId, name: 'John', relationship: 'self', isActive: true },
      { _id: priyaId, accountOwnerId: johnUserId, name: 'Priya Sharma', relationship: 'parent', isActive: true },
      { _id: archivedId, accountOwnerId: johnUserId, name: 'Archived Member', relationship: 'other', isActive: false },
      { _id: foreignProfileId, accountOwnerId: foreignUserId, name: 'Foreign User', relationship: 'self', isActive: true }
    ];

    const dbStore = new Map();
    User.findById = () => ({ select: async () => fakeUser });
    PatientProfile.findOne = async (filter) =>
      profileStore.find((p) => {
        if (filter._id && String(p._id) !== String(filter._id)) return false;
        if (filter.accountOwnerId && String(p.accountOwnerId) !== String(filter.accountOwnerId)) return false;
        if (filter.relationship && p.relationship !== filter.relationship) return false;
        if (filter.isActive !== undefined && p.isActive !== filter.isActive) return false;
        return true;
      }) || null;

    MedicalRecord.create = async (doc) => {
      dbStore.set(doc._id.toString(), doc);
      return doc;
    };
    MedicalRecord.find = (query) => ({
      sort: () => {
        const items = [...dbStore.values()].filter(
          (rec) =>
            String(rec.accountOwnerId) === String(query.accountOwnerId) &&
            String(rec.patientProfileId) === String(query.patientProfileId) &&
            (!query.recordType || rec.recordType === query.recordType)
        );
        return {
          select: () => ({ lean: async () => items }),
          lean: async () => items
        };
      }
    });
    const matchSingle = (query) => {
      const rec = dbStore.get(String(query._id));
      if (
        rec &&
        String(rec.accountOwnerId) === String(query.accountOwnerId) &&
        String(rec.patientProfileId) === String(query.patientProfileId)
      ) {
        return rec;
      }
      return null;
    };
    MedicalRecord.findOne = (query) => {
      const matched = matchSingle(query);
      return {
        select: () => ({ lean: async () => matched }),
        lean: async () => matched
      };
    };
    MedicalRecord.findOneAndDelete = (query) => ({
      select: async () => {
        const matched = matchSingle(query);
        if (matched) {
          dbStore.delete(String(query._id));
        }
        return matched;
      }
    });

    const token = jwt.sign({}, process.env.JWT_SECRET, {
      algorithm: 'HS256',
      issuer: 'smart-prescription-api',
      subject: johnUserId,
      expiresIn: '1h'
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address();

    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
    const initialUploadFiles = new Set(fs.readdirSync(UPLOADS_DIR));

    try {
      // 1. Unauthenticated upload rejected (401)
      const unauth = await sendMultipart({
        port,
        token: null,
        fields: { recordType: 'prescription', title: 'Test', recordDate: '2026-11-20' }
      });
      assert.strictEqual(unauth.status, 401);

      // 2. Missing, malformed, foreign, and archived patientProfileId on upload MUST clean up temp file
      const validPdfFile = {
        name: 'temp-check.pdf',
        mime: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF')
      };

      const missingPid = await sendMultipart({
        port,
        token,
        fields: { recordType: 'prescription', title: 'Missing PID', recordDate: '2026-11-20' },
        file: validPdfFile
      });
      assert.strictEqual(missingPid.status, 400);
      assert.strictEqual(missingPid.body.message, 'patientProfileId is required');

      const malformedPid = await sendMultipart({
        port,
        token,
        fields: {
          patientProfileId: 'not-an-objectid',
          recordType: 'prescription',
          title: 'Bad PID',
          recordDate: '2026-11-20'
        },
        file: validPdfFile
      });
      assert.strictEqual(malformedPid.status, 400);
      assert.strictEqual(malformedPid.body.message, 'Invalid patient profile ID');

      const foreignPid = await sendMultipart({
        port,
        token,
        fields: {
          patientProfileId: foreignProfileId,
          recordType: 'prescription',
          title: 'Foreign PID',
          recordDate: '2026-11-20'
        },
        file: validPdfFile
      });
      assert.strictEqual(foreignPid.status, 404);
      assert.strictEqual(foreignPid.body.message, 'Patient profile not found');

      const archivedPid = await sendMultipart({
        port,
        token,
        fields: {
          patientProfileId: archivedId,
          recordType: 'prescription',
          title: 'Archived PID',
          recordDate: '2026-11-20'
        },
        file: validPdfFile
      });
      assert.strictEqual(archivedPid.status, 404);

      assert.deepStrictEqual(
        fs.readdirSync(UPLOADS_DIR).filter((f) => !initialUploadFiles.has(f)),
        [],
        'No temporary uploaded files should remain when patient validation fails'
      );

      // 3. Unsupported / spoofed / oversized uploads with valid patientProfileId still rejected (400)
      const badExt = await sendMultipart({
        port,
        token,
        fields: { patientProfileId: johnSelfId, recordType: 'prescription', title: 'Bad File', recordDate: '2026-11-20' },
        file: { name: 'malware.exe', mime: 'application/x-msdownload', buffer: Buffer.from('MZ...') }
      });
      assert.strictEqual(badExt.status, 400);

      const spoofed = await sendMultipart({
        port,
        token,
        fields: { patientProfileId: johnSelfId, recordType: 'lab_report', title: 'Spoofed Lab', recordDate: '2026-11-20' },
        file: { name: 'fake.pdf', mime: 'application/pdf', buffer: Buffer.from('NOT_A_REAL_PDF') }
      });
      assert.strictEqual(spoofed.status, 400);

      const oversizedBuffer = Buffer.alloc(MAX_FILE_SIZE_BYTES + 1024, 0x41);
      oversizedBuffer.write('%PDF-1.4', 0, 'ascii');
      const oversized = await sendMultipart({
        port,
        token,
        fields: { patientProfileId: johnSelfId, recordType: 'lab_report', title: 'Too Large', recordDate: '2026-11-20' },
        file: { name: 'huge.pdf', mime: 'application/pdf', buffer: oversizedBuffer }
      });
      assert.strictEqual(oversized.status, 400);

      // 4. Upload prescription for John (self) and lab report for Priya (parent)
      const johnUpload = await sendMultipart({
        port,
        token,
        fields: {
          patientProfileId: johnSelfId,
          userId: foreignUserId, // must be ignored
          accountOwnerId: foreignUserId, // must be ignored
          recordType: 'prescription',
          title: 'John Cardiology Rx',
          recordDate: '2026-11-20',
          medicines: '[{"name":"Losartan","dosage":"50mg"}]'
        },
        file: {
          name: 'john-rx.pdf',
          mime: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF')
        }
      });
      assert.strictEqual(johnUpload.status, 201);
      const johnRecordId = johnUpload.body.data._id;
      assert.strictEqual(johnUpload.body.data.patientProfileId, johnSelfId);
      assert.strictEqual(johnUpload.body.data.accountOwnerId, johnUserId);

      const priyaUpload = await sendMultipart({
        port,
        token,
        fields: {
          patientProfileId: priyaId,
          recordType: 'lab_report',
          title: 'Priya Thyroid Panel',
          recordDate: '2026-11-21'
        }
      });
      assert.strictEqual(priyaUpload.status, 201);
      const priyaRecordId = priyaUpload.body.data._id;
      assert.strictEqual(priyaUpload.body.data.patientProfileId, priyaId);

      // 5. Timeline list isolation + invalid/missing/foreign/archived GET queries
      const missingGet = await makeJsonGetOrDelete({ port, token, path: '/api/records' });
      assert.strictEqual(missingGet.status, 400);

      const malformedGet = await makeJsonGetOrDelete({ port, token, path: '/api/records?patientProfileId=bad' });
      assert.strictEqual(malformedGet.status, 400);

      const foreignGet = await makeJsonGetOrDelete({ port, token, path: `/api/records?patientProfileId=${foreignProfileId}` });
      assert.strictEqual(foreignGet.status, 404);

      const archivedGet = await makeJsonGetOrDelete({ port, token, path: `/api/records?patientProfileId=${archivedId}` });
      assert.strictEqual(archivedGet.status, 404);

      const johnList = await makeJsonGetOrDelete({ port, token, path: `/api/records?patientProfileId=${johnSelfId}` });
      assert.strictEqual(johnList.status, 200);
      assert.strictEqual(johnList.body.data.length, 1);
      assert.strictEqual(johnList.body.data[0]._id, johnRecordId);

      const priyaList = await makeJsonGetOrDelete({ port, token, path: `/api/records?patientProfileId=${priyaId}` });
      assert.strictEqual(priyaList.status, 200);
      assert.strictEqual(priyaList.body.data.length, 1);
      assert.strictEqual(priyaList.body.data[0]._id, priyaRecordId);

      // 6. Cross-profile detail, file, and delete return 404
      const crossDetail = await makeJsonGetOrDelete({
        port,
        token,
        path: `/api/records/${johnRecordId}?patientProfileId=${priyaId}`
      });
      assert.strictEqual(crossDetail.status, 404);

      const crossFile = await makeJsonGetOrDelete({
        port,
        token,
        path: `/api/records/${johnRecordId}/file?patientProfileId=${priyaId}`
      });
      assert.strictEqual(crossFile.status, 404);

      const crossDelete = await makeJsonGetOrDelete({
        port,
        token,
        method: 'DELETE',
        path: `/api/records/${johnRecordId}?patientProfileId=${priyaId}`
      });
      assert.strictEqual(crossDelete.status, 404);

      // 7. Same-profile file download succeeds (200)
      const storedJohnRecord = dbStore.get(johnRecordId);
      const storedPath = path.join(UPLOADS_DIR, storedJohnRecord.storageKey);
      assert.strictEqual(fs.existsSync(storedPath), true);

      const fileDownload = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: `/api/records/${johnRecordId}/file?patientProfileId=${johnSelfId}`,
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` }
          },
          (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () =>
              resolve({
                status: res.statusCode,
                contentType: res.headers['content-type'],
                body: Buffer.concat(chunks).toString('ascii')
              })
            );
          }
        );
        req.on('error', reject);
        req.end();
      });
      assert.strictEqual(fileDownload.status, 200);
      assert.match(fileDownload.contentType, /application\/pdf/);
      assert.match(fileDownload.body, /^%PDF-1\.4/);

      // 8. Same-profile delete removes record and disk file (200)
      const sameDelete = await makeJsonGetOrDelete({
        port,
        token,
        method: 'DELETE',
        path: `/api/records/${johnRecordId}?patientProfileId=${johnSelfId}`
      });
      assert.strictEqual(sameDelete.status, 200);
      assert.strictEqual(fs.existsSync(storedPath), false);
    } finally {
      server.close();
      User.findById = origFindUser;
      PatientProfile.findOne = origFindProfile;
      MedicalRecord.create = origCreate;
      MedicalRecord.find = origFind;
      MedicalRecord.findOne = origFindOne;
      MedicalRecord.findOneAndDelete = origFindOneAndDelete;
      if (prevSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevSecret;
    }
  });

  it('aggregates prescription, lab report, and medication counts per patientProfileId for both self and non-self profiles', async () => {
    const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    const origFind = MedicalRecord.find;
    const origRiskFind = RiskAssessment.find;
    const findFilters = [];

    const ownerId = '673cf9010000000000000001';
    const johnSelfId = '673cf9010000000000000051';
    const priyaParentId = '673cf9010000000000000052';

    const recordsByProfile = {
      [johnSelfId]: [
        {
          _id: '673d0a000000000000000001',
          recordType: 'prescription',
          title: 'John Rx 1',
          recordDate: '2026-11-20T00:00:00.000Z',
          medicines: [{ name: 'Metformin' }, { name: 'Aspirin' }]
        },
        {
          _id: '673d0a000000000000000002',
          recordType: 'lab_report',
          title: 'John HbA1c',
          recordDate: '2026-11-18T00:00:00.000Z',
          medicines: []
        },
        {
          _id: '673d0a000000000000000003',
          recordType: 'prescription',
          title: 'John Rx 2',
          recordDate: '2026-11-15T00:00:00.000Z',
          medicines: [{ name: 'metformin' }, { name: 'Losartan' }]
        }
      ],
      [priyaParentId]: [
        {
          _id: '673d0a000000000000000010',
          recordType: 'lab_report',
          title: 'Priya Thyroid Panel',
          recordDate: '2026-11-21T00:00:00.000Z',
          medicines: []
        },
        {
          _id: '673d0a000000000000000011',
          recordType: 'prescription',
          title: 'Priya Thyroid Rx',
          recordDate: '2026-11-19T00:00:00.000Z',
          medicines: [{ name: 'Levothyroxine' }]
        }
      ]
    };

    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      get: () => 1
    });

    MedicalRecord.find = (filter) => {
      findFilters.push(filter);
      return {
        sort: () => ({
          select: () => ({
            lean: async () => recordsByProfile[String(filter.patientProfileId)] || []
          })
        })
      };
    };

    RiskAssessment.find = () => ({
      sort: () => ({
        limit: () => ({
          select: () => ({
            lean: async () => []
          })
        })
      })
    });

    try {
      const johnReqRes = mockReqRes({
        user: { _id: ownerId, name: 'John', email: 'john@example.com' },
        accountOwnerId: ownerId,
        patientProfile: {
          _id: johnSelfId,
          accountOwnerId: ownerId,
          name: 'John',
          relationship: 'self',
          isActive: true
        }
      });
      await getDashboardSummary(johnReqRes.req, johnReqRes.res);
      assert.strictEqual(johnReqRes.res.statusCode, 200);
      assert.deepStrictEqual(findFilters[0], { accountOwnerId: ownerId, patientProfileId: johnSelfId });
      assert.strictEqual(johnReqRes.res.jsonData.data.stats.totalPrescriptions, 2);
      assert.strictEqual(johnReqRes.res.jsonData.data.stats.totalLabReports, 1);
      assert.strictEqual(johnReqRes.res.jsonData.data.stats.activeMedicationsCount, 3);
      assert.strictEqual(johnReqRes.res.jsonData.data.recentRecords.length, 3);

      const priyaReqRes = mockReqRes({
        user: { _id: ownerId, name: 'John', email: 'john@example.com' },
        accountOwnerId: ownerId,
        patientProfile: {
          _id: priyaParentId,
          accountOwnerId: ownerId,
          name: 'Priya Sharma',
          relationship: 'parent',
          isActive: true
        }
      });
      await getDashboardSummary(priyaReqRes.req, priyaReqRes.res);
      assert.strictEqual(priyaReqRes.res.statusCode, 200);
      assert.deepStrictEqual(findFilters[1], { accountOwnerId: ownerId, patientProfileId: priyaParentId });
      assert.strictEqual(priyaReqRes.res.jsonData.data.stats.totalPrescriptions, 1);
      assert.strictEqual(priyaReqRes.res.jsonData.data.stats.totalLabReports, 1);
      assert.strictEqual(priyaReqRes.res.jsonData.data.stats.activeMedicationsCount, 1);
      assert.strictEqual(priyaReqRes.res.jsonData.data.recentRecords.length, 2);
      assert.strictEqual(priyaReqRes.res.jsonData.data.recentRecords[0].title, 'Priya Thyroid Panel');
    } finally {
      MedicalRecord.find = origFind;
      RiskAssessment.find = origRiskFind;
      if (origReadyDesc) {
        Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
      } else {
        delete mongoose.connection.readyState;
      }
    }
    assert.strictEqual(mongoose.connection.readyState, 0);
  });

  it('SEC-10: refuses local-disk fallback with 503 and unlinks upload in production when GridFS is unavailable', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevRender = process.env.RENDER;
    const origCreate = MedicalRecord.create;

    const ownerId = '673cf9010000000000000001';
    const profileId = '673cf9010000000000000011';
    let createCalls = 0;

    MedicalRecord.create = async (doc) => {
      createCalls += 1;
      return doc;
    };

    try {
      await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });

      // 1. Production mode rejects fallback with 503 and deletes temporary upload
      process.env.NODE_ENV = 'production';
      delete process.env.RENDER;
      const prodFilename = `sec10-prod-${Date.now()}.pdf`;
      const prodTempPath = path.join(UPLOADS_DIR, prodFilename);
      await fs.promises.writeFile(prodTempPath, Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'));
      tempFiles.push(prodTempPath);

      const prodReqRes = mockReqRes({
        user: { _id: ownerId },
        accountOwnerId: ownerId,
        patientProfile: { _id: profileId, accountOwnerId: ownerId, isActive: true },
        body: {
          patientProfileId: profileId,
          recordType: 'prescription',
          title: 'Prod GridFS Failure Check',
          recordDate: '2026-11-20'
        },
        file: {
          filename: prodFilename,
          originalname: 'prescription.pdf',
          mimetype: 'application/pdf',
          size: 32,
          path: prodTempPath
        }
      });

      await createRecord(prodReqRes.req, prodReqRes.res);
      assert.strictEqual(prodReqRes.res.statusCode, 503);
      assert.strictEqual(prodReqRes.res.jsonData.success, false);
      assert.strictEqual(
        prodReqRes.res.jsonData.message,
        'Document storage service is temporarily unavailable'
      );
      assert.strictEqual(createCalls, 0);
      assert.strictEqual(fs.existsSync(prodTempPath), false);

      // 2. Non-production preserves local disk fallback
      process.env.NODE_ENV = 'test';
      const devFilename = `sec10-dev-${Date.now()}.pdf`;
      const devTempPath = path.join(UPLOADS_DIR, devFilename);
      await fs.promises.writeFile(devTempPath, Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'));
      tempFiles.push(devTempPath);

      const devReqRes = mockReqRes({
        user: { _id: ownerId },
        accountOwnerId: ownerId,
        patientProfile: { _id: profileId, accountOwnerId: ownerId, isActive: true },
        body: {
          patientProfileId: profileId,
          recordType: 'prescription',
          title: 'Dev Fallback Check',
          recordDate: '2026-11-20'
        },
        file: {
          filename: devFilename,
          originalname: 'prescription.pdf',
          mimetype: 'application/pdf',
          size: 32,
          path: devTempPath
        }
      });

      await createRecord(devReqRes.req, devReqRes.res);
      assert.strictEqual(devReqRes.res.statusCode, 201);
      assert.strictEqual(createCalls, 1);
      assert.strictEqual(fs.existsSync(devTempPath), true);
    } finally {
      MedicalRecord.create = origCreate;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevRender === undefined) delete process.env.RENDER;
      else process.env.RENDER = prevRender;
    }
  });

  it('SEC-13: sanitizes multipart form fields AFTER multer parsing on POST /api/records while preserving valid uploads', async () => {
    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'member2_test_jwt_secret_key_with_32_plus_characters';

    const origFindUser = User.findById;
    const origFindProfile = PatientProfile.findOne;
    const origCreate = MedicalRecord.create;

    const ownerId = '673cf9010000000000000001';
    const profileId = '673cf9010000000000000011';
    const createdDocs = [];

    User.findById = () => ({
      select: async () => ({
        _id: ownerId,
        name: 'John',
        email: 'john@example.com',
        isActive: true,
        tokenVersion: 0
      })
    });
    PatientProfile.findOne = async (filter) => {
      if (String(filter._id) === profileId && String(filter.accountOwnerId) === ownerId) {
        return { _id: profileId, accountOwnerId: ownerId, name: 'John', relationship: 'self', isActive: true };
      }
      return null;
    };
    MedicalRecord.create = async (doc) => {
      createdDocs.push(doc);
      return doc;
    };

    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address();

    try {
      const token = jwt.sign({ tokenVersion: 0 }, process.env.JWT_SECRET, {
        algorithm: 'HS256',
        issuer: 'smart-prescription-api',
        subject: ownerId
      });

      await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
      const initialFiles = new Set(fs.readdirSync(UPLOADS_DIR));

      // 1. Injected operator key inside patientProfileId[$ne] must be stripped by post-multer sanitizer
      const operatorInjected = await sendMultipart({
        port,
        token,
        fields: {
          'patientProfileId[$ne]': profileId,
          recordType: 'prescription',
          title: 'Operator Injection Test',
          recordDate: '2026-11-20'
        }
      });
      assert.strictEqual(operatorInjected.status, 400);
      assert.strictEqual(operatorInjected.body.message, 'Invalid patient profile ID');

      // 2. Valid upload with extra dangerous multipart keys succeeds while stripping unsafe keys from req.body
      const validRes = await sendMultipart({
        port,
        token,
        fields: {
          patientProfileId: profileId,
          recordType: 'prescription',
          title: 'Clean Sanitized Prescription',
          recordDate: '2026-11-20',
          disease: 'Hypertension',
          '$where': 'malicious_expr()',
          'user.role': 'admin'
        },
        file: {
          name: 'sanitized.pdf',
          mime: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF')
        }
      });
      assert.strictEqual(validRes.status, 201);
      assert.strictEqual(createdDocs.length, 1);
      assert.strictEqual(createdDocs[0].title, 'Clean Sanitized Prescription');

      for (const f of fs.readdirSync(UPLOADS_DIR)) {
        if (!initialFiles.has(f)) {
          await safeUnlinkUpload(f);
        }
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
      User.findById = origFindUser;
      PatientProfile.findOne = origFindProfile;
      MedicalRecord.create = origCreate;
      if (prevSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevSecret;
    }
  });
});
