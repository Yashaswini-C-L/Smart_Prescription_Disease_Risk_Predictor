const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { connectTestDatabase } = require('./connectTestDatabase');
const { getJwtSecret, JWT_CONFIG } = require('../../config/jwtConfig');
const User = require('../../models/User');
const Medicine = require('../../models/Medicine');
const DrugInteraction = require('../../models/DrugInteraction');
const interactions = require('../../services/ddi/interactionChecking');
const standardization = require('../../services/ddi/standardization');
const patientRouter = require('../../routes/interactionRoutes');

const router = patientRouter.createInteractionRouter(undefined, { manual: true });
const { summarizeAnalyses } = require('../../services/ddi/prescriptionAnalysis');
let otherUser, otherToken;
let server, baseUrl, token, testUser, medicines, baseline, originalCollections, logSpy;
let monitoredClient;
let originalJwtSecret;
let jwtSecretOverridden = false;
let requestCount = 0;
const audit = [];
const writes = [];
const writeNames = new Set(['insert', 'update', 'delete', 'findAndModify', 'create', 'createIndexes',
  'drop', 'dropIndexes', 'dropDatabase', 'collMod', 'renameCollection', 'mapReduce']);
function monitor(event) {
  if (writeNames.has(event.commandName) || (event.commandName === 'aggregate' &&
      event.command.pipeline.some(stage => stage.$out !== undefined || stage.$merge !== undefined))) {
    writes.push(event.commandName);
  }
}

async function collectionCounts() {
  const names = (await mongoose.connection.db.listCollections().toArray()).map(c => c.name).sort();
  return Object.fromEntries(await Promise.all(names.map(async name => [name,
    await mongoose.connection.db.collection(name).countDocuments()])));
}

async function request(route, { method = 'GET', body, raw, auth = token, contentType = 'application/json', base = baseUrl } = {}) {
  const headers = {};
  if (auth) headers.Authorization = 'Bearer ' + auth;
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = contentType;
  const response = await fetch(base + route, {
    method, headers, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined
  });
  requestCount++;
  const json = await response.json();
  assert.equal(json.disclaimer, interactions.DISCLAIMER);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  if (response.status >= 400) {
    assert.deepEqual(Object.keys(json).sort(), ['disclaimer', 'message', 'success']);
    assert.equal(json.success, false);
    assert.equal(typeof json.message, 'string');
  } else {
    assert.deepEqual(Object.keys(json).sort(), ['data', 'disclaimer', 'message', 'success']);
    assert.equal(json.success, true);
  }
  return { status: response.status, json };
}

before(async () => {
  if (process.env.JWT_SECRET === undefined) {
    originalJwtSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    jwtSecretOverridden = true;
  }
  getJwtSecret();
  await connectTestDatabase({ monitorCommands: true });
  originalCollections = Object.keys(await collectionCounts());
  medicines = await Medicine.find().sort({ _id: 1 }).lean();
  assert.equal(medicines.length, 1939);
  assert.equal(await DrugInteraction.countDocuments(), 160235);
  // Explicit test fixture only. No registration/login endpoints or patient records are used.
  testUser = await User.create({
    name: 'DDI API test account', email: `ddi-api-${randomUUID()}@example.invalid`,
    password: await bcrypt.hash(randomBytes(32).toString('hex'), 4),
    isActive: true, tokenVersion: 0, activePatientCount: 0
  });
  token = jwt.sign({ tokenVersion: 0 }, getJwtSecret(), {
    algorithm: JWT_CONFIG.algorithm, issuer: JWT_CONFIG.issuer,
    subject: testUser._id.toString(), expiresIn: '5m'
  });
  otherUser = await User.create({
    name: 'DDI second test account', email: `ddi-api-${randomUUID()}@example.invalid`,
    password: await bcrypt.hash(randomBytes(32).toString('hex'), 4),
    isActive: true, tokenVersion: 0, activePatientCount: 0
  });
  otherToken = jwt.sign({ tokenVersion: 0 }, getJwtSecret(), {
    algorithm: JWT_CONFIG.algorithm, issuer: JWT_CONFIG.issuer, subject: otherUser.id, expiresIn: '5m'
  });
  baseline = await collectionCounts();
  monitoredClient = mongoose.connection.getClient();
  monitoredClient.on('commandStarted', monitor);
  logSpy = mock.method(console, 'info', line => audit.push(JSON.parse(line)));
  const app = express();
  app.use('/api/interactions', router);
  app.use('/patient', patientRouter);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api/interactions`;
});

after(async () => {
  try {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (baseline) {
      const final = await collectionCounts();
      assert.deepEqual(final, baseline);
      assert.deepEqual(writes, []);
      assert.equal(audit.length, requestCount);
      for (const line of audit) {
        assert.deepEqual(Object.keys(line).sort(), ['method', 'path', 'status', 'timingMs']);
        assert.ok(['/api/interactions/medicines/search', '/api/interactions/resolve', '/api/interactions/check',
          '/api/interactions/meta', '/api/interactions/*', '/api/interactions/summary', '/api/interactions/prescriptions'].includes(line.path));
        assert.ok(Number.isFinite(line.timingMs) && line.timingMs >= 0);
      }
      console.log('API_READ_ONLY_PROOF', JSON.stringify({ before: baseline, after: final,
        writeCommands: writes.length, requests: requestCount, auditEntries: audit.length }));
    }
  } finally {
    logSpy?.mock.restore();
    monitoredClient?.off('commandStarted', monitor);
    if (otherUser) await User.deleteOne({ _id: otherUser._id });
    if (testUser) {
      await User.deleteOne({ _id: testUser._id });
      // Only remove a users collection that this isolated fixture created, and only if empty.
      if (!originalCollections.includes('users') && await User.countDocuments() === 0) {
        await User.collection.drop();
      }
      assert.deepEqual(Object.keys(await collectionCounts()), originalCollections);
      console.log('API_TEST_FIXTURE_CLEANUP', 'PASS');
    }
    await mongoose.disconnect();
    if (jwtSecretOverridden) {
      if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = originalJwtSecret;
      jwtSecretOverridden = false;
    }
  }
});

test('all four endpoints reject missing and bad tokens with Member 1 errors and disclaimer', async () => {
  for (const [route, method, body] of [
    ['/medicines/search?q=me', 'GET'], ['/resolve', 'POST', { names: [] }],
    ['/check', 'POST', { names: [] }], ['/meta', 'GET']
  ]) {
    for (const auth of [null, 'invalid-test-token']) {
      const response = await request(route, { method, body, auth });
      assert.equal(response.status, 401);
      assert.equal(response.json.message, auth ? 'Not authorized, invalid token' : 'Not authorized, no token provided');
    }
  }
});

test('search uses real catalog medicines, default limit, explicit limits and trimmed q', async () => {
  const q = medicines[0].genericName.slice(0, 2);
  for (const limit of [undefined, 1, 20]) {
    const response = await request('/medicines/search?q=' + encodeURIComponent(' ' + q + ' ') +
      (limit === undefined ? '' : '&limit=' + limit));
    assert.equal(response.status, 200);
    assert.deepEqual(response.json.data.medicines, await standardization.autocomplete(q, limit ?? 10));
    assert.ok(response.json.data.medicines.length > 0);
    assert.ok(response.json.data.medicines.length <= (limit ?? 10));
  }
});

test('resolve returns matched, suggestions and not_found; blanks ignored and duplicate status retained', async () => {
  const name = medicines[0].genericName;
  const response = await request('/resolve', { method: 'POST', body: { names: [' ', ' ' + name + ' ', name, 'sodium', 'Panadol'] } });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.data.items.map(item => item.status), ['matched', 'matched', 'suggestions', 'not_found']);
  assert.equal(response.json.data.items[1].duplicateOf, 0);
  assert.equal(response.json.data.items[0].medicine.id, medicines[0]._id);
  assert.equal(response.json.data.medicines.length, 1);
});

test('check IDs returns real records for every severity, including unclassified unknown', async () => {
  const counts = {};
  for (const severity of ['major', 'moderate', 'minor', 'unknown']) {
    const pair = await DrugInteraction.findOne({ severity }).lean();
    const response = await request('/check', { method: 'POST', body: { medicineIds: [pair.medicineA, pair.medicineB] } });
    assert.equal(response.status, 200);
    assert.equal(response.json.data.checked, true);
    assert.equal(response.json.data.complete, true);
    assert.deepEqual(response.json.data.unresolved, []);
    assert.equal(response.json.data.resolution, null);
    const interaction = response.json.data.check.interactions[0];
    assert.equal(interaction.severity, severity);
    assert.equal(interaction.descriptionAvailable, false);
    assert.equal(interaction.description, null);
    assert.equal(interaction.medicineA.genericName, medicines.find(m => m._id === pair.medicineA).genericName);
    assert.equal(interaction.medicineB.genericName, medicines.find(m => m._id === pair.medicineB).genericName);
    if (severity === 'unknown') assert.equal(interaction.message, 'recorded, severity not classified');
    counts[severity] = 1;
  }
  console.log('API_SEVERITY_CHECKS', JSON.stringify(counts));
});

test('reversed IDs, duplicates and trimmed IDs produce identical responses', async () => {
  const ids = medicines.slice(0, 3).map(m => m._id);
  const first = await request('/check', { method: 'POST', body: { medicineIds: ids } });
  for (const values of [[...ids].reverse(), [...ids, ...ids], ['', ...ids.map(id => ' ' + id + ' ')]]) {
    const response = await request('/check', { method: 'POST', body: { medicineIds: values } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, first.json);
  }
  assert.equal(first.json.data.check.totalPairsChecked, 3);
});

test('20 real IDs produce 190 pairs; absent records use the exact wording', async () => {
  const response = await request('/check', { method: 'POST', body: { medicineIds: medicines.slice(0, 20).map(m => m._id) } });
  assert.equal(response.status, 200);
  const result = response.json.data.check;
  assert.equal(result.totalPairsChecked, 190);
  const absent = result.pairsChecked.find(pair => pair.status === 'no_record');
  assert.ok(absent);
  assert.equal(absent.message, 'no interaction found in this database');
  assert.equal(absent.severity, null);
  assert.equal(await DrugInteraction.countDocuments({ medicineA: absent.medicineA.id, medicineB: absent.medicineB.id }), 0);
});

test('names path returns complete or partial and never checks suggestion IDs', async () => {
  const names = medicines.slice(0, 2).map(m => m.genericName);
  const full = await request('/check', { method: 'POST', body: { names } });
  assert.equal(full.status, 200);
  assert.equal(full.json.data.complete, true);
  const partial = await request('/check', { method: 'POST', body: { names: [...names, 'sodium', 'Panadol'] } });
  assert.equal(partial.status, 200);
  assert.equal(partial.json.data.checked, true);
  assert.equal(partial.json.data.complete, false);
  assert.equal(partial.json.data.requiresConfirmation, true);
  assert.deepEqual(partial.json.data.unresolved.map(item => item.status), ['suggestions', 'not_found']);
  assert.deepEqual(partial.json.data.check, full.json.data.check);
  assert.match(partial.json.message, /Only matched medicines were checked/);
});

test('fewer than two checkable names or IDs returns 200 checked:false including duplicates and blanks', async () => {
  for (const body of [
    { names: [] }, { names: [' ', ''] }, { names: [medicines[0].genericName, 'sodium'] },
    { names: [medicines[0].genericName, medicines[0].genericName] },
    { medicineIds: [] }, { medicineIds: [medicines[0]._id, medicines[0]._id] }
  ]) {
    const response = await request('/check', { method: 'POST', body });
    assert.equal(response.status, 200);
    assert.equal(response.json.data.checked, false);
    assert.equal(response.json.data.complete, false);
    assert.equal(response.json.data.check, null);
    assert.match(response.json.message, /At least 2 distinct/);
    if (body.names) assert.ok(response.json.data.resolution);
  }
});

test('metadata includes pinned source, version, citation and fixed disclaimer', async () => {
  const response = await request('/meta');
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.data, { ...interactions.getReferenceMetadata(), disclaimer: interactions.DISCLAIMER });
  const license = fs.readFileSync(path.join(__dirname, '../../../docs/ddi/02-license-notes.md'), 'utf8');
  assert.ok(license.includes(response.json.data.citation));
});

test('POST validation rejects invalid objects, types, injection, long names and over 20 supplied items', async () => {
  const invalidBodies = [null, [], 'text', 1, true, {}, { names: null }, { names: 'text' },
    { names: [null] }, { names: [1] }, { names: [{ $ne: '' }] }, { names: { $ne: '' } },
    { names: ['x'.repeat(101)] }, { names: Array(21).fill(medicines[0].genericName) },
    { names: Array(21).fill('') }, { names: [], $where: 'test-only invalid operator' },
    { names: [], extra: true }, { names: ['\ufb03'.repeat(100)] }];
  for (const route of ['/resolve', '/check']) {
    for (const body of invalidBodies) {
      assert.equal((await request(route, { method: 'POST', body })).status, 400);
    }
  }
  const unknownId = 'DDInter' + (Math.max(...medicines.map(m => Number(m._id.slice(7)))) + 1);
  for (const body of [
    { names: [], medicineIds: [] }, { medicineIds: 'text' }, { medicineIds: null },
    { medicineIds: [{ $ne: '' }] }, { medicineIds: [1] }, { medicineIds: ['not-an-id'] },
    { medicineIds: [new mongoose.Types.ObjectId().toString()] },
    { medicineIds: Array(21).fill(medicines[0]._id) }, { medicineIds: [unknownId] },
    { medicineIds: [medicines[0]._id, unknownId] }
  ]) assert.equal((await request('/check', { method: 'POST', body })).status, 400);
});

test('search rejects missing, short, long, repeated or object parameters and invalid limits', async () => {
  for (const query of ['', '?q=a', '?q=%20%20', '?q=' + 'x'.repeat(101), '?q=me&q=ab',
    '?q[$ne]=', '?q[]=me', '?q=me&limit[$ne]=1', '?q=me&limit=1&limit=2', '?q=me&extra=1',
    '?q=' + encodeURIComponent('\ufb03'.repeat(100)),
    ...['0', '21', '-1', '1.5', 'abc', '1e1', ''].map(limit => '?q=me&limit=' + limit)]) {
    assert.equal((await request('/medicines/search' + query)).status, 400);
  }
  const literal = await request('/medicines/search?q=' + encodeURIComponent('.*'));
  assert.equal(literal.status, 200);
  assert.deepEqual(literal.json.data.medicines, await standardization.autocomplete('.*', 10));
});

test('invalid JSON, wrong content type, missing and oversized bodies have generic 400 responses', async () => {
  for (const route of ['/resolve', '/check']) {
    for (const options of [
      { raw: '{"names":' }, { raw: JSON.stringify({ names: [] }), contentType: 'text/plain' },
      {}, { body: { names: ['x'.repeat(11000)] } }
    ]) assert.equal((await request(route, { method: 'POST', ...options })).status, 400);
  }
});

test('documented error adapter handles upstream JSON parser errors with the disclaimer', async () => {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  app.use('/api/interactions', router);
  app.use('/api/interactions', router.handleError);
  const upstream = app.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  try {
    const base = `http://127.0.0.1:${upstream.address().port}/api/interactions`;
    const response = await request('/check', { method: 'POST', raw: '{"names":', base });
    assert.equal(response.status, 400);
    assert.equal(response.json.message, 'Invalid JSON payload received');
  } finally {
    await new Promise(resolve => upstream.close(resolve));
  }
});

test('unexpected service failures return generic 500 without internals', async () => {
  for (const [target, method, route, options] of [
    [standardization, 'autocomplete', '/medicines/search?q=me', {}],
    [standardization, 'resolveMany', '/resolve', { method: 'POST', body: { names: [] } }],
    [interactions, 'checkInteractionsByIds', '/check', { method: 'POST', body: { medicineIds: medicines.slice(0, 2).map(m => m._id) } }]
  ]) {
    const spy = mock.method(target, method, () => { throw new Error('Internal diagnostic must not escape'); });
    try {
      const response = await request(route, options);
      assert.equal(response.status, 500);
      assert.equal(response.json.message, 'Internal server error');
    } finally { spy.mock.restore(); }
  }
});

test('unknown paths do not echo or log arbitrary medicine-like path segments', async () => {
  const response = await request('/' + encodeURIComponent(medicines[0].genericName));
  assert.equal(response.status, 404);
  assert.equal(audit.at(-1).path, '/api/interactions/*');
});

// Injected records are test scenarios only. Catalog names and severity come from local MongoDB.
async function withSource(source, check) {
  const app = express();
  app.use(patientRouter.createInteractionRouter(source));
  const local = app.listen(0, '127.0.0.1');
  await once(local, 'listening');
  const base = 'http://127.0.0.1:' + local.address().port;
  try {
    await check((route, options) => request(route, { ...options, base }), base);
  } finally {
    await new Promise(resolve => local.close(resolve));
  }
}

const prescriptionPaths = ['/prescriptions', '/summary'];
test('patient routes require auth and report disconnected separately from empty', async () => {
  const base = baseUrl.replace('/api/interactions', '/patient');
  for (const route of prescriptionPaths) {
    assert.equal((await request(route, { base, auth: null })).status, 401);
    const result = await request(route, { base });
    assert.equal(result.status, 503);
    assert.equal(result.json.message, 'Prescription records are not connected yet.');
    assert.equal(result.json.data, undefined);
  }
  for (const route of ['/medicines/search?q=me', '/resolve', '/check']) {
    assert.equal((await request(route, { base, method: route.startsWith('/medicines') ? 'GET' : 'POST' })).status, 404);
  }
});

test('only the authenticated user reaches the source, never query, body or path IDs', async () => {
  const calls = [];
  await withSource(async (...args) => {
    assert.equal(args.length, 1);
    calls.push(String(args[0]));
    return [];
  }, async (get, base) => {
    for (const route of prescriptionPaths) {
      assert.equal((await get(route + '?userId=' + otherUser.id)).status, 400);
      assert.equal((await get(route + '/' + otherUser.id)).status, 404);
      // fetch forbids GET bodies. Send a real HTTP request with an explicit length.
      const body = JSON.stringify({ userId: otherUser.id });
      const response = await new Promise((resolve, reject) => {
        require('node:http').request(base + route, {
          method: 'GET', headers: { Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        }, resolve).on('error', reject).end(body);
      });
      requestCount++;
      response.resume();
      assert.equal(response.statusCode, 400);
      const empty = await get(route);
      assert.equal(empty.status, 200);
      assert.equal(empty.json.message, 'No current prescriptions.');
      assert.deepEqual(empty.json.data.prescriptions, []);
    }
    assert.deepEqual(calls, [testUser.id, testUser.id]);
  });
});

test('real interacting pair stays isolated across records and users, summary agrees', async () => {
  const pair = await DrugInteraction.findOne({ severity: 'major' }).lean();
  const entries = [pair.medicineA, pair.medicineB].map(id => ({
    name: medicines.find(m => m._id === id).genericName, medicineId: id
  }));
  const rx = (id, items) => ({ id, date: '2026-12-16', medicines: items });
  const split = entries.map((entry, i) => rx('split-' + i, [{ name: entry.name }]));
  await withSource(async id => {
    if (String(id) === testUser.id) return split;
    assert.equal(String(id), otherUser.id);
    return [rx('together', entries)];
  }, async get => {
    for (const auth of [token, otherToken]) {
      const { prescriptions } = (await get('/prescriptions', { auth })).json.data;
      const summary = (await get('/summary', { auth })).json.data;
      assert.deepEqual(summary, summarizeAnalyses(prescriptions));
      if (auth === token) {
        assert.deepEqual(prescriptions.map(p => p.id), ['split-0', 'split-1']);
        assert.equal(summary.prescriptionsNotChecked, 2);
        for (const p of prescriptions) {
          assert.equal(p.message, 'Not enough medicines to compare.');
          assert.deepEqual(p.interactions, []);
        }
      } else {
        assert.deepEqual(prescriptions.map(p => p.id), ['together']);
        assert.equal(prescriptions[0].interactions[0].severity, pair.severity);
        assert.equal(summary.severityTotals.major, 1);
      }
    }
  });
});

test('no silent truncation and no internal source error details', async () => {
  const records = Array.from({ length: 20 }, (_, id) => ({ id, date: '2026-12-16', medicines: [] }));
  await withSource(async () => records, async get => {
    assert.equal((await get('/summary')).json.data.prescriptionsNotChecked, 20);
    records.push(records[0]);
    for (const route of prescriptionPaths) assert.equal((await get(route)).status, 422);
  });
  await withSource(async () => { throw new Error('private diagnostic'); }, async get => {
    for (const route of prescriptionPaths) {
      const result = await get(route);
      assert.equal(result.status, 500);
      assert.equal(result.json.message, 'Internal server error');
    }
  });
});
