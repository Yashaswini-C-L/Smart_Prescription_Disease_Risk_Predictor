const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { connectTestDatabase } = require('./connectTestDatabase');
const Medicine = require('../../models/Medicine');
const DrugInteraction = require('../../models/DrugInteraction');
const { analyzePrescription, analyzePrescriptions, summarizeAnalyses } = require('../../services/ddi/prescriptionAnalysis');

const rx = (medicines, id = 1) => ({ id, date: '2026-12-16', medicines });
const pairs = [];
const commands = new Set();
let catalog;
before(async () => {
  await connectTestDatabase({ monitorCommands: true });
  mongoose.connection.getClient().on('commandStarted', event => commands.add(event.commandName));
  catalog = await Medicine.find().sort({ _id: 1 }).lean();
  const byId = new Map(catalog.map(row => [row._id, { name: row.genericName, medicineId: row._id }]));
  for (const severity of ['major', 'moderate', 'minor', 'unknown']) {
    const row = await DrugInteraction.findOne({ severity }).sort({ _id: 1 }).lean();
    pairs.push([byId.get(row.medicineA), byId.get(row.medicineB)]);
  }
});
after(async () => {
  await mongoose.disconnect();
  assert.ok(commands.has('find'));
  assert.deepEqual([...commands].filter(name => !['find', 'getMore', 'killCursors', 'endSessions'].includes(name)), []);
});

test('verified alias and canonical spellings produce the same pair and one medicine per ID', async () => {
  const warfarin = { name: 'Warfarin' };
  const alias = { name: 'Aspirin' };
  const canonical = { name: 'Acetylsalicylic acid' };
  const direct = await analyzePrescription(rx([warfarin, canonical]));
  const viaAlias = await analyzePrescription(rx([warfarin, alias]));
  assert.equal(direct.interactions.length, 1);
  assert.equal(direct.interactions[0].severity, 'major');
  assert.deepEqual(viaAlias.interactions, direct.interactions);
  assert.equal(viaAlias.status, 'complete');
  assert.deepEqual(viaAlias.notChecked, []);
  const mapped = viaAlias.medicinesInvolved.find(m => m.matchedVia === 'synonym');
  assert.equal(mapped.alias, alias.name);
  assert.equal(mapped.genericName, canonical.name);
  for (const entries of [[alias, canonical, warfarin], [warfarin, canonical, alias]]) {
    assert.deepEqual(await analyzePrescription(rx(entries)), viaAlias);
  }
  const one = await analyzePrescription(rx([alias, canonical]));
  assert.equal(one.status, 'not_enough_medicines');
  assert.equal(one.medicinesInvolved.length, 1);
});

test('aliases stay prescription-scoped and unresolved names do not enter checks', async () => {
  const split = await analyzePrescriptions([rx([{ name: 'Warfarin' }]), rx([{ name: 'aspirin' }], 2)]);
  assert.equal(summarizeAnalyses(split).prescriptionsWithInteractions, 0);
  for (const item of split) {
    assert.equal(item.status, 'not_enough_medicines');
    assert.equal(item.medicinesInvolved.length, 1);
    assert.deepEqual(item.interactions, []);
  }
  const incomplete = await analyzePrescription(rx(['aspirin', 'Panadol', 'warfarinn'].map(name => ({ name }))));
  assert.deepEqual(incomplete.notChecked.map(item => item.status), ['not_found', 'suggestions']);
  assert.equal(incomplete.medicinesInvolved.length, 1);
  assert.deepEqual(incomplete.interactions, []);
});

test('real pair, ID priority, name resolution, duplicate removal and reversal', async () => {
  const [a, b] = pairs[0];
  const inputs = [{ ...a, name: b.name }, { name: b.name }, a, { name: a.name }];
  const result = await analyzePrescription(rx(inputs));
  assert.deepEqual(result, await analyzePrescription(rx(inputs.reverse())));
  assert.equal(result.status, 'complete');
  assert.equal(result.medicinesInvolved.length, 2);
  assert.equal(result.interactions.length, 1);
  const hit = result.interactions[0];
  assert.equal(hit.severity, 'major');
  assert.equal(hit.descriptionAvailable, false);
  assert.deepEqual([hit.medicineA.genericName, hit.medicineB.genericName], [a.name, b.name]);
});

test('same pair split between two singletons stays unchecked', async () => {
  const results = await analyzePrescriptions(pairs[0].map((entry, i) => rx([entry], i)));
  for (const result of results) {
    assert.equal(result.status, 'not_enough_medicines');
    assert.deepEqual(result.interactions, []);
  }
  const summary = summarizeAnalyses(results);
  assert.equal(summary.prescriptionsNotChecked, 2);
  assert.equal(summary.prescriptionsAnalyzed, 0);
  assert.equal(summary.highestSeverity, null);
});

test('suggestions and unmatched text remain excluded even alongside a matched pair', async () => {
  const typo = { name: pairs[0][0].name + 'x' };
  const extra = [typo, { name: '???' }];
  const single = await analyzePrescription(rx([pairs[0][1], ...extra]));
  assert.equal(single.status, 'not_enough_medicines');
  assert.deepEqual(single.notChecked.map(item => item.status).sort(), ['not_found', 'suggestions']);
  const partial = await analyzePrescription(rx([...pairs[0], ...extra]));
  assert.equal(partial.status, 'partial');
  assert.equal(partial.interactions.length, 1);
  assert.equal(summarizeAnalyses([partial]).prescriptionsAnalyzed, 1);
});

test('dashboard counts each occurrence and keeps unknown separate', async () => {
  const results = await analyzePrescriptions([...pairs, pairs[0], []].map(rx));
  const summary = summarizeAnalyses(results);
  assert.equal(summary.prescriptionsAnalyzed, 5);
  assert.equal(summary.prescriptionsWithInteractions, 5);
  assert.equal(summary.prescriptionsNotChecked, 1);
  assert.equal(summary.highestSeverity, 'major');
  assert.deepEqual(summary.severityTotals, { major: 2, moderate: 1, minor: 1, unknown: 1 });
  for (const [severity, count] of Object.entries(summary.severityTotals)) {
    assert.equal(count, results.flatMap(r => r.interactions).filter(hit => hit.severity === severity).length);
  }
  assert.equal(summarizeAnalyses([results[3]]).highestSeverity, 'unknown');
  assert.equal(results[3].interactions[0].message, 'Recorded, severity not classified.');
});

test('limit, invalid ID and database-confirmed missing pair', async () => {
  const entries = catalog.slice(0, 21).map(row => ({ name: row.genericName, medicineId: row._id }));
  assert.equal((await analyzePrescription(rx(entries))).status, 'review_required');
  await assert.rejects(analyzePrescription(rx([{ ...entries[0], medicineId: {} }])), TypeError);
  const [a, b] = entries;
  assert.equal(await DrugInteraction.exists({ medicineA: a.medicineId, medicineB: b.medicineId }), null);
  const result = await analyzePrescription(rx([a, b]));
  assert.equal(result.message, 'No interaction found in this database for this prescription');
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.interactions, []);
});

test('analysis emits no console output', async t => {
  const spies = ['log', 'warn', 'error', 'info', 'debug'].map(key => t.mock.method(console, key, () => {}));
  summarizeAnalyses(await analyzePrescriptions([rx(pairs[0].map(({ name }) => ({ name })))]));
  for (const spy of spies) assert.equal(spy.mock.callCount(), 0);
});

test('an absent ID cannot fall back to an exact name, regardless of order', async () => {
  const missing = 'DDInter' + (Math.max(...catalog.map(row => Number(row._id.slice('DDInter'.length)))) + 1);
  assert.equal(await Medicine.exists({ _id: missing }), null);
  const entries = pairs[0].map(({ name }) => ({ name, medicineId: missing }));
  entries.push(pairs[0][0]);
  const result = await analyzePrescription(rx(entries));
  assert.equal(result.status, 'not_enough_medicines');
  assert.equal(result.notChecked.length, 1);
  assert.equal(result.notChecked[0].status, 'not_found');
  assert.deepEqual(result, await analyzePrescription(rx(entries.reverse())));
});
