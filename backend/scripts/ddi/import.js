const connect = require('../../config/db');
const { run } = require('./run');
const Medicine = require('../../models/Medicine');
const DrugInteraction = require('../../models/DrugInteraction');
const { snapshot } = require('./snapshot');

async function upsert(model, documents) {
  let inserted = 0, matched = 0, modified = 0;
  for (let i = 0; i < documents.length; i += 1000) {
    const batch = documents.slice(i, i + 1000);
    // Include all fields so conflicting stored data trips a unique index.
    const result = await model.bulkWrite(batch.map(doc => ({
      updateOne: { filter: doc, update: { $setOnInsert: doc }, upsert: true }
    })));
    inserted += result.upsertedCount;
    matched += result.matchedCount;
    modified += result.modifiedCount;
    if ((i + batch.length) % 40000 === 0) console.log(model.modelName, i + batch.length);
  }
  console.log(model.modelName, { inserted, matched, modified });
}

run(async () => {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--dry-run')) throw new Error('Only --dry-run is supported');
  const { medicines, pairs, total, sourceVersion } = snapshot(true);
  const counts = {};
  for (const { severity } of pairs.values()) counts[severity] = (counts[severity] ?? 0) + 1;
  console.log({ total, duplicates: total - pairs.size, medicines: medicines.size, pairs: pairs.size, counts, sourceVersion });
  if (args.includes('--dry-run')) return console.log('Dry run complete. No database connection.');
  await connect();
  await Medicine.createIndexes();
  await DrugInteraction.createIndexes();
  await upsert(Medicine, [...medicines.values()]);
  await upsert(DrugInteraction, Array.from(pairs.values(), ({ medicineA, medicineB, severity }) => ({
    medicineA, medicineB, severity, source: 'DDInter', sourceVersion
  })));
});
