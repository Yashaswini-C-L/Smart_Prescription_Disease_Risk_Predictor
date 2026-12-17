const Medicine = require('../../models/Medicine');
const { resolveMedicine } = require('./standardization');
const { checkInteractionsByIds, DISCLAIMER, MAX_MEDICINES } = require('./interactionChecking');

const text = Object.freeze({
  title: 'Drug Interaction Check',
  section: 'Prescription analysis',
  medicinesLabel: 'Medicines involved',
  detected: 'Potential drug interaction detected',
  explanation: 'These medicines may interact when taken together.',
  recommendation: 'Recommendation: Consult your doctor or pharmacist before taking them together.',
  advice: 'Do not stop or change any medicine without professional advice.',
  noRecord: 'No interaction found in this database for this prescription',
  unknown: 'Recorded, severity not classified.',
  insufficient: 'Not enough medicines to compare.',
  excluded: 'Some medicines were not checked. Review the excluded entries.',
  tooMany: `Review required. This prescription exceeds the limit of ${MAX_MEDICINES} distinct medicines.`
});

async function analyzePrescription({ id, date, medicines }) {
  if (id == null || date == null || !Array.isArray(medicines)) {
    throw new TypeError('Expected prescription id, date and medicines array.');
  }
  const matched = new Map();
  const excluded = new Map();
  const ids = new Map();
  const names = new Set();
  for (const entry of medicines) {
    if (typeof entry?.name !== 'string' || !entry.name.trim()) {
      throw new TypeError('Expected a nonempty medicine name.');
    }
    const name = entry.name.trim();
    if (entry.medicineId == null) names.add(name);
    else {
      if (typeof entry.medicineId !== 'string' || !Medicine.idPattern.test(entry.medicineId)) {
        throw new TypeError('Invalid DDInter ID.');
      }
      // Keep the displayed exclusion deterministic if duplicate labels differ.
      const previous = ids.get(entry.medicineId);
      if (!previous || name < previous) ids.set(entry.medicineId, name);
    }
  }

  // Validate even a single supplied ID. Never substitute its free-text label.
  if (ids.size) {
    const rows = await Medicine.find({ _id: { $in: [...ids.keys()] } }).select('genericName').lean();
    for (const row of rows) matched.set(row._id, { id: row._id, genericName: row.genericName });
    for (const [medicineId, input] of ids) {
      if (!matched.has(medicineId)) excluded.set('id:' + medicineId, { input, medicineId, status: 'not_found' });
    }
  }
  for (const name of [...names].sort()) {
    const item = await resolveMedicine(name);
    if (item.status !== 'matched') {
      excluded.set('name:' + item.normalizedInput, item);
      continue;
    }
    const medicine = item.medicine;
    // Keep the first alias in sorted order even if the canonical name also appears.
    if (item.matchedVia === 'synonym' && !matched.get(medicine.id)?.alias) {
      matched.set(medicine.id, { ...medicine, matchedVia: 'synonym', alias: item.input });
    } else if (!matched.has(medicine.id)) {
      matched.set(medicine.id, medicine);
    }
  }
  const keys = [...matched.keys()].sort();
  const notChecked = [...excluded.keys()].sort().map(key => excluded.get(key));
  const base = {
    id, date, medicinesInvolved: keys.map(key => matched.get(key)), notChecked,
    interactions: [], title: text.title, section: text.section, medicinesLabel: text.medicinesLabel,
    advice: text.advice, disclaimer: DISCLAIMER, notice: notChecked.length ? text.excluded : null
  };
  if (keys.length < 2) return { ...base, status: 'not_enough_medicines', message: text.insufficient };
  if (keys.length > MAX_MEDICINES) return { ...base, status: 'review_required', message: text.tooMany };

  const check = await checkInteractionsByIds(keys);
  const interactions = check.interactions.map(item => ({
    ...item, message: item.severity === 'unknown' ? text.unknown : text.explanation
  }));
  return {
    ...base, interactions,
    status: notChecked.length ? 'partial' : 'complete',
    message: interactions.length ? text.detected : text.noRecord,
    explanation: interactions.length ? text.explanation : null,
    recommendation: interactions.length ? text.recommendation : null
  };
}

async function analyzePrescriptions(list) {
  if (!Array.isArray(list)) throw new TypeError('Expected a prescription array.');
  const results = [];
  for (const prescription of list) results.push(await analyzePrescription(prescription));
  return results;
}

function summarizeAnalyses(results) {
  const severityTotals = { major: 0, moderate: 0, minor: 0, unknown: 0 };
  let prescriptionsAnalyzed = 0;
  let prescriptionsWithInteractions = 0;
  for (const result of results) {
    if (!['complete', 'partial'].includes(result.status)) continue;
    prescriptionsAnalyzed++;
    if (result.interactions.length) prescriptionsWithInteractions++;
    for (const { severity } of result.interactions) severityTotals[severity]++;
  }
  const highestSeverity = ['major', 'moderate', 'minor', 'unknown'].find(level => severityTotals[level]) ?? null;
  return {
    prescriptionsAnalyzed, prescriptionsWithInteractions,
    prescriptionsNotChecked: results.length - prescriptionsAnalyzed,
    severityTotals, highestSeverity, prescriptions: results
  };
}

module.exports = { analyzePrescription, analyzePrescriptions, summarizeAnalyses };
