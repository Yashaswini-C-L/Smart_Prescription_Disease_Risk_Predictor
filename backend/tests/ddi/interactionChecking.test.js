const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { connectTestDatabase } = require('./connectTestDatabase');
const Medicine = require('../../models/Medicine');
const DrugInteraction = require('../../models/DrugInteraction');
const { snapshot } = require('../../scripts/ddi/snapshot');
const { checkInteractionsByIds, checkInteractionsByNames } = require('../../services/ddi/interactionChecking');

let raw;
let medicines;
let originalCollections;
const samples = [];
const severities = ['major', 'moderate', 'minor', 'unknown'];
const keyFor = (first, second) => [first, second].sort().join('/');
const rejectsWith = code => error => error.code === code;
async function collectionNames() {
  // The HTTP suite creates/removes its own users, profiles and records concurrently under npm test.
  // Its command monitor proves that endpoints write nothing, including to users.
  return (await mongoose.connection.db.listCollections().toArray())
    .map(c => c.name).filter(name => !['users', 'patientprofiles', 'medicalrecords'].includes(name)).sort();
}

before(async () => {
  await connectTestDatabase();
  raw = snapshot();
  medicines = await Medicine.find().sort({ _id: 1 }).lean();
  assert.equal(medicines.length, 1939);
  assert.equal(await DrugInteraction.countDocuments(), 160235);
  originalCollections = await collectionNames();
  for (const severity of severities) {
    const records = await DrugInteraction.find({ severity }).sort({ _id: 1 }).limit(5).lean();
    assert.equal(records.length, 5);
    samples.push(...records);
  }
});

after(async () => {
  try {
    if (originalCollections !== undefined) {
      assert.equal(await Medicine.countDocuments(), 1939);
      assert.equal(await DrugInteraction.countDocuments(), 160235);
      assert.deepEqual(await collectionNames(), originalCollections);
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('five real records per severity match their raw CSV values', async () => {
  const counts = { major: 0, moderate: 0, minor: 0, unknown: 0 };
  const evidence = [];
  for (const sample of samples) {
    const source = raw.pairs.get(keyFor(sample.medicineA, sample.medicineB));
    assert.ok(source);
    assert.equal(sample.severity, source.row[4].toLowerCase());
    const result = await checkInteractionsByIds([sample.medicineA, sample.medicineB]);
    const interaction = result.interactions[0];
    assert.equal(result.interactions.length, 1);
    assert.equal(interaction.severity, source.severity);
    assert.equal(interaction.medicineA.genericName, raw.medicines.get(sample.medicineA).genericName);
    assert.equal(interaction.medicineB.genericName, raw.medicines.get(sample.medicineB).genericName);
    assert.equal(interaction.descriptionAvailable, false);
    assert.equal(interaction.description, null);
    assert.equal(result.metadata.datasetVersion, raw.sourceVersion);
    assert.equal(result.summary[sample.severity], 1);
    assert.equal(result.noRecordPairCount, 0);
    if (sample.severity === 'unknown') assert.equal(interaction.message, 'recorded, severity not classified');
    counts[sample.severity]++;
    evidence.push({ medicineA: sample.medicineA, medicineB: sample.medicineB, severity: sample.severity, file: source.file, record: source.record });
  }
  console.log('CSV_CROSSCHECK', JSON.stringify({ counts, mismatches: 0, evidence }));
});

test('input order and duplicates give identical canonical results', async () => {
  const ids = medicines.slice(0, 10).map(m => m._id);
  const result = await checkInteractionsByIds(ids);
  assert.deepEqual(await checkInteractionsByIds([...ids].reverse()), result);
  assert.deepEqual(await checkInteractionsByIds([...ids, ...ids]), result);
  const rank = result.interactions.map(record => severities.indexOf(record.severity));
  assert.deepEqual(rank, [...rank].sort((a, b) => a - b));
  assert.ok(result.pairsChecked.every(pair => pair.medicineA.id < pair.medicineB.id));
});

test('mixed severities sort major, moderate, minor, then unknown', async () => {
  const ids = [...new Set(severities.flatMap(severity => {
    const pair = samples.find(record => record.severity === severity);
    return [pair.medicineA, pair.medicineB];
  }))];
  const result = await checkInteractionsByIds(ids);
  assert.deepEqual(new Set(result.interactions.map(record => record.severity)), new Set(severities));
  const ranks = result.interactions.map(record => severities.indexOf(record.severity));
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
});

test('unavailable or mismatched snapshots and database errors never become no-record results', async () => {
  const ids = medicines.slice(0, 2).map(m => m._id);
  for (const [dataset, code] of [[null, 'DATASET_UNAVAILABLE'],
    [{ source: 'DDInter', sourceVersion: 'invalid-test-version' }, 'DATASET_MISMATCH']]) {
    const spy = mock.method(DrugInteraction, 'findOne', () => ({
      sort() { return this; }, select() { return this; }, async lean() { return dataset; }
    }));
    try {
      await assert.rejects(checkInteractionsByIds(ids), rejectsWith(code));
    } finally {
      spy.mock.restore();
    }
  }
  const failure = new Error('Database read failed in test');
  const spy = mock.method(DrugInteraction, 'find', () => { throw failure; });
  try {
    await assert.rejects(checkInteractionsByIds(ids), error => error === failure);
  } finally {
    spy.mock.restore();
  }
});

test('pair absent from the source and database has explicit no-record wording', async () => {
  const first = medicines[0];
  const second = medicines.find(m => m._id !== first._id && !raw.pairs.has(keyFor(first._id, m._id)));
  assert.ok(second);
  assert.equal(await DrugInteraction.countDocuments(DrugInteraction.canonicalPair(first._id, second._id)), 0);
  const result = await checkInteractionsByIds([first._id, second._id]);
  assert.equal(result.noRecordPairCount, 1);
  assert.equal(result.interactions.length, 0);
  assert.equal(result.pairsChecked[0].status, 'no_record');
  assert.equal(result.pairsChecked[0].severity, null);
  assert.equal(result.pairsChecked[0].message, 'no interaction found in this database');
  assert.match(result.disclaimer, /coverage is limited/);
  assert.match(result.disclaimer, /not medical advice/);
  assert.match(result.disclaimer, /doctor or pharmacist/);
  assert.match(result.disclaimer, /Never stop a medicine without professional advice/);
  console.log('NO_RECORD_PAIR', JSON.stringify(result.pairsChecked[0]));
});

test('reject invalid IDs, missing IDs, too few and too many distinct medicines', async () => {
  const first = medicines[0]._id;
  for (const input of [null, {}, first, 3]) {
    await assert.rejects(checkInteractionsByIds(input), rejectsWith('INVALID_MEDICINE_IDS'));
  }
  for (const invalid of [null, {}, 3, '', 'warfarin', 'DDInter', first + '\n', ' ' + first]) {
    await assert.rejects(checkInteractionsByIds([first, invalid]), rejectsWith('INVALID_MEDICINE_ID'));
  }
  for (const input of [[], [first], [first, first]]) {
    await assert.rejects(checkInteractionsByIds(input), rejectsWith('TOO_FEW_MEDICINES'));
  }
  const missingId = 'DDInter' + (Math.max(...medicines.map(m => Number(m._id.slice(7)))) + 1);
  await assert.rejects(checkInteractionsByIds([first, missingId]), rejectsWith('MEDICINE_NOT_FOUND'));
  await assert.rejects(checkInteractionsByIds(medicines.slice(0, 21).map(m => m._id)), rejectsWith('TOO_MANY_MEDICINES'));
  assert.equal((await checkInteractionsByIds([...Array(21).fill(first), medicines[1]._id])).totalPairsChecked, 1);
});

test('2, 3, 10 and 20 medicines produce every unique pair exactly once', async () => {
  const observations = [];
  for (const count of [2, 3, 10, 20]) {
    const result = await checkInteractionsByIds(medicines.slice(0, count).map(m => m._id));
    assert.equal(result.totalPairsChecked, count * (count - 1) / 2);
    assert.equal(result.pairsChecked.length, result.totalPairsChecked);
    assert.equal(new Set(result.pairsChecked.map(pair => keyFor(pair.medicineA.id, pair.medicineB.id))).size, result.totalPairsChecked);
    assert.equal(result.interactions.length + result.noRecordPairCount, result.totalPairsChecked);
    assert.equal(Object.values(result.summary).reduce((sum, value) => sum + value, 0), result.interactions.length);
    observations.push({ medicines: count, pairs: result.totalPairsChecked });
  }
  console.log('PAIR_COUNTS', JSON.stringify(observations));
});

test('names wrapper checks matched IDs and exposes unresolved inputs and partial checks', async () => {
  const names = medicines.slice(0, 2).map(m => m.genericName);
  const partial = await checkInteractionsByNames([...names, names[0], 'sodium', 'Panadol']);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.requiresConfirmation, true);
  assert.deepEqual(partial.unresolvedItems.map(item => item.status), ['suggestions', 'not_found']);
  assert.equal(partial.check.checkedMedicines.length, 2);
  assert.equal(partial.check.totalPairsChecked, 1);
  assert.deepEqual(partial.check, await checkInteractionsByIds(medicines.slice(0, 2).map(m => m._id)));
  assert.equal(partial.resolution.items[2].duplicateOf, 0);
  const incomplete = await checkInteractionsByNames([names[0], 'sodium']);
  assert.equal(incomplete.status, 'not_checked');
  assert.equal(incomplete.requiresConfirmation, true);
  assert.equal(incomplete.check, null);
  const duplicateOnly = await checkInteractionsByNames([names[0], names[0]]);
  assert.equal(duplicateOnly.status, 'not_checked');
  assert.equal(duplicateOnly.requiresConfirmation, false);
  assert.equal((await checkInteractionsByNames(names)).status, 'complete');
  assert.equal((await checkInteractionsByNames([])).check, null);
  await assert.rejects(checkInteractionsByNames([3]), TypeError);
  await assert.rejects(checkInteractionsByNames(medicines.slice(0, 21).map(m => m.genericName)), rejectsWith('TOO_MANY_MEDICINES'));
});

test('salt, route and slash-containing names retain their source identities', async () => {
  const names = ['Calcitriol', 'Calcitriol (topical)', 'Salicylic acid (sodium)', 'Human botulinum neurotoxin A/B immune globulin'];
  for (const name of names) assert.ok(medicines.some(m => m.genericName === name));
  const result = await checkInteractionsByNames(names);
  assert.equal(result.status, 'complete');
  assert.equal(result.check.checkedMedicines.length, names.length);
  assert.deepEqual(new Set(result.check.checkedMedicines.map(m => m.genericName)), new Set(names));
});

test('literal well-known name pairs report only source records', async () => {
  const reports = [];
  for (const [firstName, secondName] of [
    ['Warfarin', 'Aspirin'], ['Warfarin', 'Acetylsalicylic acid'],
    ['Metformin', 'Cimetidine'], ['Simvastatin', 'Clarithromycin']
  ]) {
    const first = medicines.find(m => m.genericName.toLowerCase() === firstName.toLowerCase());
    const second = medicines.find(m => m.genericName.toLowerCase() === secondName.toLowerCase());
    if (!first || !second) {
      reports.push({ names: [firstName, secondName], missingNames: [!first && firstName, !second && secondName].filter(Boolean) });
      continue;
    }
    const expected = raw.pairs.get(keyFor(first._id, second._id));
    const result = await checkInteractionsByIds([first._id, second._id]);
    assert.equal(result.interactions[0]?.severity, expected?.severity);
    reports.push({ names: [first.genericName, second.genericName], ids: [first._id, second._id], status: result.pairsChecked[0].status, severity: result.pairsChecked[0].severity });
  }
  console.log('LITERAL_PAIR_REPORT', JSON.stringify(reports));
});

test('actual 190-pair service query uses the existing compound index', async () => {
  const originalFind = DrugInteraction.collection.find;
  const captured = [];
  const spy = mock.method(DrugInteraction.collection, 'find', function (filter, options) {
    captured.push({ filter, options });
    return originalFind.call(this, filter, options);
  });
  try {
    await checkInteractionsByIds(medicines.slice(0, 20).map(m => m._id));
  } finally {
    spy.mock.restore();
  }
  assert.equal(captured.length, 1);
  const { filter, options } = captured[0];
  assert.equal(filter.$or.length, 190);
  const explain = await DrugInteraction.collection.find(filter, options).explain('executionStats');
  const stages = {};
  const indexNames = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.stage) stages[node.stage] = (stages[node.stage] ?? 0) + 1;
    if (node.indexName) indexNames.add(node.indexName);
    for (const value of Object.values(node)) visit(value);
  }
  visit(explain.queryPlanner.winningPlan);
  assert.ok(stages.IXSCAN > 0);
  assert.equal(stages.COLLSCAN, undefined);
  assert.deepEqual([...indexNames], ['medicineA_1_medicineB_1']);
  console.log('PAIR_QUERY_EXPLAIN', JSON.stringify({
    queryPairs: filter.$or.length, hint: options.hint, collation: options.collation,
    winningPlanStages: stages, indexNames: [...indexNames],
    nReturned: explain.executionStats.nReturned,
    totalKeysExamined: explain.executionStats.totalKeysExamined,
    totalDocsExamined: explain.executionStats.totalDocsExamined,
    executionTimeMillis: explain.executionStats.executionTimeMillis
  }));
  const singlePlan = await DrugInteraction.collection.find({ $or: [filter.$or[0]] }, options).explain('executionStats');
  console.log('SINGLE_PAIR_WINNING_PLAN', JSON.stringify(singlePlan.queryPlanner.winningPlan));
});

test('20-medicine end-to-end service timing', async () => {
  const start = performance.now();
  const result = await checkInteractionsByIds(medicines.slice(0, 20).map(m => m._id));
  const milliseconds = performance.now() - start;
  assert.equal(result.totalPairsChecked, 190);
  console.log('TWENTY_MEDICINE_PERFORMANCE', JSON.stringify({
    milliseconds: Number(milliseconds.toFixed(3)), checked: result.totalPairsChecked,
    recorded: result.interactions.length, noRecord: result.noRecordPairCount
  }));
});
