const MedicalRecord = require('../../models/MedicalRecord');

class PrescriptionSourceError extends Error {
  constructor() {
    super('Prescription records are unavailable.');
    this.name = 'PrescriptionSourceError';
  }
}

// The single inclusion policy for both reads and counts. No treatment dates inferred.
function prescriptionFilter(accountOwnerId, patientProfileId) {
  return { accountOwnerId, patientProfileId, recordType: 'prescription' };
}

async function getSavedPrescriptions(accountOwnerId, patientProfileId, { page, limit, cursor }) {
  const filter = prescriptionFilter(accountOwnerId, patientProfileId);
  const query = cursor ? {
    ...filter,
    $or: [
      { recordDate: { $lt: cursor.date } },
      { recordDate: cursor.date, _id: { $lt: cursor.id } }
    ]
  } : filter;
  try {
    const [total, rows] = await Promise.all([
      MedicalRecord.countDocuments(filter),
      MedicalRecord.find(query).select('_id recordDate medicines.name')
        .sort({ recordDate: -1, _id: -1 }).skip(cursor ? 0 : (page - 1) * limit)
        .limit(limit + 1).lean()
    ]);
    const records = rows.slice(0, limit).map(row => ({
      id: String(row._id), date: row.recordDate.toISOString(),
      medicines: row.medicines.map(({ name }) => ({ name }))
    }));
    return { total, records, hasMore: rows.length > limit };
  } catch {
    throw new PrescriptionSourceError();
  }
}

module.exports = { getSavedPrescriptions, PrescriptionSourceError };
