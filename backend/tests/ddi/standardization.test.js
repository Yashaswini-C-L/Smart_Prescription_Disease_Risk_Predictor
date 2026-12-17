const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { connectTestDatabase } = require('./connectTestDatabase');
const Medicine = require('../../models/Medicine');
const { createStandardizer, normalizeInput } = require('../../services/ddi/standardization');
let medicines;
let service;
let dbService;
before(async () => {
  await connectTestDatabase();
  medicines = await Medicine.find().sort({ searchName: 1 }).lean();
  service = createStandardizer(medicines);
  dbService = createStandardizer(medicines, Medicine);
});
after(() => mongoose.disconnect());
test('every curated alias resolves to one real, unambiguous catalog target', async () => {
  const synonyms = require('../../services/ddi/synonyms.json');
  assert.ok(synonyms.length);
  for (const { alias, canonical, sourceUrl } of synonyms) {
    assert.equal(new URL(sourceUrl).protocol, 'https:');
    const matches = medicines.filter(m => m.genericName === canonical);
    assert.equal(matches.length, 1, 'Missing or ambiguous canonical name: ' + canonical);
    const result = await service.resolveMedicine('  ' + alias.toUpperCase() + '  ');
    assert.equal(result.status, 'matched');
    assert.equal(result.matchedVia, 'synonym');
    assert.equal(result.medicine.id, matches[0]._id);
    assert.equal((await service.resolveMany([alias, canonical])).medicines.length, 1);
    const withoutTarget = createStandardizer(medicines.filter(m => m._id !== matches[0]._id));
    assert.notEqual((await withoutTarget.resolveMedicine(alias)).status, 'matched');
  }
});

test('recognized doses allow exact aliases, never brands, qualifiers or fuzzy acceptance', async () => {
  const dose = await service.resolveMedicine('aspirin 500mg tablet');
  assert.equal(dose.matchedVia, 'synonym');
  assert.deepEqual(dose.stripped, ['500mg', 'tablet']);
  assert.equal((await service.resolveMedicine('Panadol')).status, 'not_found');
  assert.notEqual((await service.resolveMedicine('aspirin / warfarin')).status, 'matched');
  assert.notEqual((await service.resolveMedicine('aspirin hydrochloride')).status, 'matched');
  assert.notEqual((await service.resolveMedicine('aspirn')).status, 'matched');
  const fuzzy = await service.resolveMedicine('warfarinn');
  assert.equal(fuzzy.status, 'suggestions');
  assert.equal(fuzzy.candidates[0].medicine.genericName, 'Warfarin');
});

test('every existing search field remains unchanged', () => {
  assert.equal(medicines.length, 1939);
  for (const m of medicines) assert.equal(normalizeInput(m.genericName), m.searchName);
});
test('case, whitespace, accents, Unicode and punctuation variants', async () => {
  for (const m of medicines) {
    const input = '  ' + m.genericName.toUpperCase().replace(/ /g, '   ').replace(/A/g, 'Á').replace(/-/g, '–').replace(/\(/g, '（').replace(/\)/g, '）') + ' ';
    const result = await service.resolveMedicine(input);
    assert.equal(result.status, 'matched');
    assert.equal(result.medicine.id, m._id);
  }
});
test('dose and form stripping, duplicates and preserving qualifiers', async () => {
  const m = medicines.find(m => m.searchName === 'metformin');
  assert.ok(m);
  for (const suffix of ['500mg tablet', '500 mg capsules', '5mg/5ml syrup']) {
    const r = await service.resolveMedicine(m.genericName + ' ' + suffix);
    assert.equal(r.medicine.id, m._id);
    assert.ok(r.stripped.length);
  }
  const r = await service.resolveMany([m.genericName, 'METFORMIN', 'metformin 500mg tablet', 'Panadol']);
  assert.equal(r.medicines.length, 1);
  assert.deepEqual(r.items.map(i => i.duplicateOf), [null, 0, 0, null]);
  for (const q of ['Calcitriol', 'Calcitriol (topical)']) {
    const result = await service.resolveMedicine(q);
    assert.equal(result.medicine.genericName, q);
    assert.deepEqual(result.stripped, []);
  }
  const special = medicines.find(m => m.genericName.includes('A/B'));
  assert.equal((await service.resolveMedicine(special.genericName)).medicine.id, special._id);
});
test('unrecognized inputs and ambiguity', async () => {
  for (const text of ['Panadol', 'zxqvzxqvzxqv', 'qqqqqqqq', '', '500mg tablet']) {
    assert.equal((await service.resolveMedicine(text)).status, 'not_found');
  }
  const result = await service.resolveMedicine('sodium');
  assert.equal(result.status, 'suggestions');
  assert.ok(result.candidates.length > 1 && result.candidates.length <= 5);
  const salt = medicines.find(m => / hydrochloride$/i.test(m.genericName) &&
    !medicines.some(n => n.searchName === m.searchName.replace(/ hydrochloride$/, '')));
  if (salt) {
    const r = await service.resolveMedicine(salt.genericName.replace(/ hydrochloride$/i, ''));
    assert.notEqual(r.status, 'matched');
  }
  console.log('Salt-only omission case present:', Boolean(salt));
});
test('autocomplete database and memory ordering, limits and literal punctuation', async () => {
  for (const q of ['met', 'sodium', '(', '.*', '']) {
    for (const limit of [1, 5, 10]) {
      const expected = await service.autocomplete(q, limit);
      assert.deepEqual(await dbService.autocomplete(q, limit), expected);
      assert.ok(expected.length <= limit);
    }
  }
  assert.deepEqual(await service.autocomplete('a'), await service.autocomplete('a', 10));
  await assert.rejects(service.autocomplete('a', 0), RangeError);
});
test('programmatic misspellings, measured without a target rate', async () => {
  const selected = medicines.filter(m => /^[a-z]{5,}$/.test(m.searchName)).slice(0, 100);
  const results = {};
  for (const type of ['swap', 'drop', 'insert']) {
    let hit = 0, exact = 0, missed = [];
    for (const m of selected) {
      const s = m.searchName;
      let i = 1;
      while (i < s.length - 1 && s[i] === s[i + 1]) i++;
      const typo = type === 'swap' ? s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2) :
        type === 'drop' ? s.slice(0, 2) + s.slice(3) : s.slice(0, 2) + 'x' + s.slice(2);
      const r = await service.resolveMedicine(typo);
      if (r.status === 'matched') exact++;
      if (r.candidates?.some(c => c.medicine.id === m._id)) hit++;
      else missed.push({ name: s, typo, status: r.status });
    }
    results[type] = { total: selected.length, hit, exact, rate: hit / selected.length, missed };
  }
  console.log('TYPO_RESULTS', JSON.stringify(results));
});
test('1000 lookups timing, 500 exact plus 500 typo inputs', async () => {
  const start = performance.now();
  for (let i = 0; i < 1000; i++) {
    const name = medicines[i % medicines.length].genericName;
    await service.resolveMedicine(i % 2 ? name.slice(0, -1) : name);
  }
  console.log('1000_LOOKUPS_MS', (performance.now() - start).toFixed(3));
});
