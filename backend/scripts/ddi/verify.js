const { randomInt } = require('node:crypto');
const connect = require('../../config/db');
const { run } = require('./run');
const Medicine = require('../../models/Medicine');
const DrugInteraction = require('../../models/DrugInteraction');
const { snapshot } = require('./snapshot');

run(async () => {
  const raw = snapshot();
  await connect();
  let failures = 0;
  function check(label, actual, expected) {
    const ok = actual === expected;
    if (!ok) failures++;
    console.log(label, actual, ok ? 'PASS' : 'FAIL expected ' + expected + ' difference ' + (actual - expected));
  }
  const names = new Map();
  for await (const doc of Medicine.find().lean().cursor()) names.set(doc._id, doc);
  check('Medicines', names.size, 1939);
  let badNames = 0;
  for (const [id, m] of raw.medicines) {
    const stored = names.get(id);
    if (stored?.genericName !== m.genericName || stored?.searchName !== m.searchName) badNames++;
  }
  check('Missing or mismatched medicines', badNames, 0);
  const seen = new Set(), counts = new Map();
  let total = 0, order = 0, missing = 0, mismatch = 0;
  for await (const d of DrugInteraction.find().lean().cursor()) {
    total++;
    const { medicineA: a, medicineB: b, severity } = d;
    if (!(a < b)) order++;
    if (!names.has(a) || !names.has(b)) missing++;
    const key = [a, b].sort().join('/');
    seen.add(key);
    counts.set(severity, (counts.get(severity) ?? 0) + 1);
    if (!raw.pairs.has(key) || raw.pairs.get(key).severity !== severity ||
        d.source !== 'DDInter' || d.sourceVersion !== raw.sourceVersion) mismatch++;
  }
  check('Interaction documents', total, 160235);
  check('Unique pairs', seen.size, 160235);
  check('Duplicate or reversed copies', total - seen.size, 0);
  check('Noncanonical or self pairs', order, 0);
  check('Dangling pairs', missing, 0);
  check('Pair or provenance mismatches', mismatch, 0);
  check('Missing CSV pairs', [...raw.pairs.keys()].filter(k => !seen.has(k)).length, 0);
  for (const [level, expected] of Object.entries({ major: 26914, moderate: 96675, minor: 6833, unknown: 29813 })) {
    check(level, counts.get(level) ?? 0, expected);
  }
  for (const [model, key, unique] of [[Medicine, { _id: 1 }, true], [Medicine, { searchName: 1 }, false],
    [DrugInteraction, { medicineA: 1, medicineB: 1 }, true]]) {
    const indexes = await model.collection.indexes();
    const found = indexes.some(i => JSON.stringify(i.key) === JSON.stringify(key) &&
      (i.name === '_id_' || !!i.unique === unique) && !i.partialFilterExpression && !i.collation && !i.hidden);
    check(model.modelName + ' index ' + Object.keys(key).join(','), Number(found), 1);
  }
  const pool = [...raw.pairs.values()];
  for (let i = 0; i < 5; i++) {
    const [{ file, record, row }] = pool.splice(randomInt(pool.length), 1);
    const [a, x, b, y, level] = row;
    const [medicineA, medicineB] = [a, b].sort();
    const doc = await DrugInteraction.findOne({ medicineA, medicineB }).lean();
    const ok = doc && names.get(a)?.genericName === x && names.get(b)?.genericName === y &&
      doc.severity === level.toLowerCase() && doc.source === 'DDInter' && doc.sourceVersion === raw.sourceVersion;
    check(file + '#' + record + ' ' + row.join(' | '), Number(!!ok), 1);
  }
  if (failures) throw new Error(failures + ' checks failed');
});
