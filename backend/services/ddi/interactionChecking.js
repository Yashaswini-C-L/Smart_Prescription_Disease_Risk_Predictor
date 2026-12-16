const Medicine = require('../../models/Medicine');
const DrugInteraction = require('../../models/DrugInteraction');
const { resolveMany } = require('./standardization');

const MAX_MEDICINES = 20;
const SEVERITIES = ['major', 'moderate', 'minor', 'unknown'];
const DATASET_VERSION = 'be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a';
const CITATION = 'Tian Y, et al. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Research. 2025, 53(D1), D1356–D1362. https://doi.org/10.1093/nar/gkae726';
const DISCLAIMER = 'Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice.';
const NO_RECORD_MESSAGE = 'no interaction found in this database';
const UNKNOWN_MESSAGE = 'recorded, severity not classified';

function getReferenceMetadata() {
  return { source: 'DDInter', datasetVersion: DATASET_VERSION, citation: CITATION };
}

class InteractionCheckError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'InteractionCheckError';
    this.code = code;
    this.details = details;
  }
}

function validateIds(medicineIds) {
  if (!Array.isArray(medicineIds)) {
    throw new InteractionCheckError('INVALID_MEDICINE_IDS', 'Expected an array of confirmed medicine IDs.');
  }
  for (const id of medicineIds) {
    if (typeof id !== 'string' || id.trim() !== id || !Medicine.idPattern.test(id)) {
      throw new InteractionCheckError('INVALID_MEDICINE_ID', 'Each medicine ID must be an exact DDInter ID string.');
    }
  }
  const ids = [...new Set(medicineIds)].sort();
  if (ids.length < 2) {
    throw new InteractionCheckError('TOO_FEW_MEDICINES', 'At least 2 distinct medicines are required.');
  }
  if (ids.length > MAX_MEDICINES) {
    throw new InteractionCheckError('TOO_MANY_MEDICINES', 'At most 20 distinct medicines are allowed.');
  }
  return ids;
}

async function checkInteractionsByIds(medicineIds) {
  const ids = validateIds(medicineIds);
  const medicines = await Medicine.find({ _id: { $in: ids } })
    .select({ _id: 1, genericName: 1 }).lean();
  const medicineById = new Map(medicines.map(medicine => [
    medicine._id, { id: medicine._id, genericName: medicine.genericName }
  ]));
  const missingIds = ids.filter(id => !medicineById.has(id));
  if (missingIds.length) {
    throw new InteractionCheckError('MEDICINE_NOT_FOUND', 'Some medicine IDs are absent from the medicine catalog.', { missingIds });
  }

  // Detect an absent/wrong reference snapshot before returning any no-record results.
  // Full dataset consistency is established by the import verifier.
  const dataset = await DrugInteraction.findOne().sort({ _id: 1 })
    .select({ source: 1, sourceVersion: 1, _id: 0 }).lean();
  if (!dataset) {
    throw new InteractionCheckError('DATASET_UNAVAILABLE', 'The interaction reference dataset is unavailable.');
  }
  if (dataset.source !== 'DDInter' || dataset.sourceVersion !== DATASET_VERSION) {
    throw new InteractionCheckError('DATASET_MISMATCH', 'The interaction reference snapshot differs from the approved dataset.');
  }

  const pairs = [];
  for (let first = 0; first < ids.length; first++) {
    for (let second = first + 1; second < ids.length; second++) {
      pairs.push(DrugInteraction.canonicalPair(ids[first], ids[second]));
    }
  }
  const records = await DrugInteraction.find({ $or: pairs })
    .select({ _id: 0, medicineA: 1, medicineB: 1, severity: 1, source: 1, sourceVersion: 1 })
    .collation({ locale: 'simple' })
    .hint({ medicineA: 1, medicineB: 1 })
    .lean();
  const recordByPair = new Map();
  for (const record of records) {
    const key = record.medicineA + '/' + record.medicineB;
    if (!SEVERITIES.includes(record.severity) || record.source !== 'DDInter' ||
        record.sourceVersion !== DATASET_VERSION || recordByPair.has(key)) {
      throw new InteractionCheckError('DATASET_MISMATCH', 'An interaction record failed reference-data validation.');
    }
    recordByPair.set(key, record);
  }

  const summary = { major: 0, moderate: 0, minor: 0, unknown: 0 };
  const interactions = [];
  const pairsChecked = pairs.map(pair => {
    const record = recordByPair.get(pair.medicineA + '/' + pair.medicineB);
    const medicineA = medicineById.get(pair.medicineA);
    const medicineB = medicineById.get(pair.medicineB);
    if (!record) {
      return { medicineA, medicineB, status: 'no_record', severity: null, message: NO_RECORD_MESSAGE };
    }
    summary[record.severity]++;
    const message = record.severity === 'unknown' ? UNKNOWN_MESSAGE : 'interaction recorded in this database';
    interactions.push({
      medicineA, medicineB, severity: record.severity,
      descriptionAvailable: false, description: null, message
    });
    return { medicineA, medicineB, status: 'recorded', severity: record.severity, message };
  });
  // The initial canonical pair order provides deterministic tie ordering.
  interactions.sort((first, second) => SEVERITIES.indexOf(first.severity) - SEVERITIES.indexOf(second.severity));
  return {
    checkedMedicines: ids.map(id => medicineById.get(id)),
    interactions,
    summary,
    totalPairsChecked: pairs.length,
    noRecordPairCount: pairs.length - interactions.length,
    pairsChecked,
    metadata: getReferenceMetadata(),
    disclaimer: DISCLAIMER
  };
}

async function checkInteractionsByNames(inputs) {
  const resolution = await resolveMany(inputs);
  const matchedIds = resolution.items
    .filter(item => item.status === 'matched')
    .map(item => item.medicine.id);
  const unresolvedItems = resolution.items.filter(item => item.status !== 'matched');
  const requiresConfirmation = unresolvedItems.length > 0;
  if (new Set(matchedIds).size < 2) {
    return {
      status: 'not_checked',
      requiresConfirmation,
      message: requiresConfirmation
        ? 'Some inputs need confirmation. At least 2 distinct matched medicines are required to check interactions.'
        : 'At least 2 distinct matched medicines are required to check interactions.',
      resolution,
      unresolvedItems,
      check: null,
      disclaimer: DISCLAIMER
    };
  }
  const check = await checkInteractionsByIds(matchedIds);
  return {
    status: requiresConfirmation ? 'partial' : 'complete',
    requiresConfirmation,
    message: requiresConfirmation
      ? 'Some inputs need confirmation. Only matched medicines were checked.'
      : 'All inputs matched. Interaction check completed.',
    resolution,
    unresolvedItems,
    check,
    disclaimer: DISCLAIMER
  };
}

module.exports = {
  checkInteractionsByIds, checkInteractionsByNames, InteractionCheckError,
  MAX_MEDICINES, DISCLAIMER, getReferenceMetadata
};
