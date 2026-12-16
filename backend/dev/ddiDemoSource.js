const mongoose = require('mongoose');
const { validateLocalTarget } = require('./ddiLocal');
const User = require('../models/User');
const Medicine = require('../models/Medicine');
const DrugInteraction = require('../models/DrugInteraction');
const { PrescriptionSourceError } = require('../services/ddi/prescriptionSource');

// DEMO DATA, local only. Synthetic groupings, with reference pairs from this local catalog.
async function getDemoPrescriptions(userId, profileId, { page, limit }) {
  if (mongoose.connection.name !== validateLocalTarget() ||
      !['127.0.0.1', 'localhost', '::1'].includes(mongoose.connection.host)) {
    throw new PrescriptionSourceError();
  }
  const self = await require('../models/PatientProfile').exists({
    _id: profileId, accountOwnerId: userId, relationship: 'self', isActive: true
  });
  if (!self) throw new PrescriptionSourceError();
  const fixture = await User.exists({
    _id: userId, email: /^member3-ddi-local(?:-[a-f0-9]{12})?@example\.invalid$/, name: 'Member 3 local DDI test'
  });
  if (!fixture) throw new PrescriptionSourceError();

  const [major, unknown, split] = await Promise.all([
    DrugInteraction.findOne({ severity: 'major' }).sort({ _id: 1 }).lean(),
    DrugInteraction.findOne({ severity: 'unknown' }).sort({ _id: 1 }).lean(),
    DrugInteraction.findOne({ severity: 'major' }).sort({ _id: -1 }).lean()
  ]);
  const ids = pair => [pair.medicineA, pair.medicineB];
  const rows = await Medicine.find({ _id: { $in: [major, unknown, split].flatMap(ids) } }).lean();
  const names = new Map(rows.map(row => [row._id, row.genericName]));
  const records = [ids(major), ids(unknown), [split.medicineA], [split.medicineB]];
  const sample = await Medicine.find().sort({ _id: 1 }).limit(2).lean();
  const candidate = sample.map(row => row._id);
  if (!await DrugInteraction.exists(DrugInteraction.canonicalPair(...candidate))) {
    for (const row of sample) names.set(row._id, row.genericName);
    records.push(candidate);
  }
  const date = new Date().toISOString().slice(0, 10);
  const batch = records.map((group, index) => ({
    id: 'demo-' + (index + 1), date,
    medicines: group.map(medicineId => ({ name: names.get(medicineId), medicineId }))
  }));
  const offset = (page - 1) * limit;
  return { total: batch.length, records: batch.slice(offset, offset + limit), hasMore: batch.length > offset + limit };
}

module.exports = { getDemoPrescriptions };
