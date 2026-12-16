const Medicine = require('../models/Medicine');
const standardization = require('../services/ddi/standardization');
const interactions = require('../services/ddi/interactionChecking');

const { analyzePrescriptions, summarizeAnalyses } = require('../services/ddi/prescriptionAnalysis');
const { PrescriptionSourceNotConnectedError } = require('../services/ddi/prescriptionSource');

const MAX_PRESCRIPTIONS = 20;

function prescriptionController(getCurrentPrescriptions, summaryOnly = false) {
  return async (req, res) => {
    try {
      if (Object.keys(req.query).length || req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0) {
        invalid('This endpoint accepts no query parameters or request body.');
      }
      const records = await getCurrentPrescriptions(req.user._id);
      if (!Array.isArray(records)) throw new TypeError('Invalid prescription source response');
      if (records.length > MAX_PRESCRIPTIONS) {
        return res.status(422).json({ success: false, message: 'More than 20 current prescriptions. No analysis performed.' });
      }
      const prescriptions = await analyzePrescriptions(records);
      return res.json({
        success: true,
        message: prescriptions.length ? 'Prescription analysis completed.' : 'No current prescriptions.',
        data: summaryOnly ? summarizeAnalyses(prescriptions) : { prescriptions }
      });
    } catch (error) {
      if (error instanceof PrescriptionSourceNotConnectedError) {
        return res.status(503).json({ success: false, message: 'Prescription records are not connected yet.' });
      }
      return handleError(res, error);
    }
  };
}

class InputError extends Error {}
const invalid = message => { throw new InputError(message); };
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function jsonObject(req, allowed) {
  if (!req.is('application/json') || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    invalid('Body must be a JSON object with Content-Type application/json.');
  }
  if (Object.keys(req.body).some(key => !allowed.includes(key))) {
    invalid('Body contains unsupported fields.');
  }
  return req.body;
}

function stringList(value, field) {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    invalid(`${field} must be an array of strings.`);
  }
  // Limit the supplied array before trimming, dropping blanks or deduplicating.
  if (value.length > interactions.MAX_MEDICINES) invalid(`${field} must contain at most 20 items.`);
  const cleaned = value.map(item => item.trim()).filter(Boolean);
  if (field === 'names' && cleaned.some(name => name.length > 100)) {
    invalid('Each name must be at most 100 characters after trimming.');
  }
  if (field === 'names' && cleaned.some(name => standardization.normalizeInput(name).length > 256)) {
    invalid('A normalized name exceeds the supported length.');
  }
  if (field === 'medicineIds' && cleaned.some(id => !Medicine.idPattern.test(id))) {
    invalid('Each medicine ID must be an exact DDInter ID, for example DDInter1951.');
  }
  return cleaned;
}

const clientCodes = new Set([
  'INVALID_MEDICINE_IDS', 'INVALID_MEDICINE_ID', 'TOO_FEW_MEDICINES',
  'TOO_MANY_MEDICINES', 'MEDICINE_NOT_FOUND'
]);

function handleError(res, error) {
  if (error instanceof InputError ||
      (error instanceof interactions.InteractionCheckError && clientCodes.has(error.code))) {
    return res.status(400).json({ success: false, message: error.message });
  }
  // Never serialize driver messages, request contents, stacks or service internals.
  return res.status(500).json({ success: false, message: 'Internal server error' });
}

// @route GET /api/interactions/medicines/search
const searchMedicines = async (req, res) => {
  try {
    if (Object.keys(req.query).some(key => !['q', 'limit'].includes(key)) || typeof req.query.q !== 'string') {
      invalid('q is required and must be a single string. Only q and limit are supported.');
    }
    const q = req.query.q.trim();
    if (q.length < 2 || q.length > 100) invalid('q must contain 2 to 100 characters after trimming.');
    if (standardization.normalizeInput(q).length > 256) invalid('Normalized q exceeds the supported length.');
    let limit = 10;
    if (req.query.limit !== undefined) {
      if (typeof req.query.limit !== 'string' || !/^(?:[1-9]|1[0-9]|20)$/.test(req.query.limit.trim())) {
        invalid('limit must be an integer from 1 to 20.');
      }
      limit = Number(req.query.limit.trim());
    }
    const medicines = await standardization.autocomplete(q, limit);
    return res.status(200).json({ success: true, message: 'Medicine search completed', data: { medicines } });
  } catch (error) {
    return handleError(res, error);
  }
};

// @route POST /api/interactions/resolve
const resolveMedicines = async (req, res) => {
  try {
    const body = jsonObject(req, ['names']);
    const names = stringList(body.names, 'names');
    const resolution = await standardization.resolveMany(names);
    return res.status(200).json({ success: true, message: 'Medicine names resolved', data: resolution });
  } catch (error) {
    return handleError(res, error);
  }
};

// @route POST /api/interactions/check
const checkInteractions = async (req, res) => {
  try {
    const body = jsonObject(req, ['names', 'medicineIds']);
    if (owns(body, 'names') === owns(body, 'medicineIds')) {
      invalid('Provide exactly one of names or medicineIds, never both.');
    }
    if (owns(body, 'names')) {
      const result = await interactions.checkInteractionsByNames(stringList(body.names, 'names'));
      return res.status(200).json({
        success: true,
        message: result.message,
        data: {
          checked: result.check !== null,
          complete: result.status === 'complete',
          requiresConfirmation: result.requiresConfirmation,
          resolution: result.resolution,
          unresolved: result.unresolvedItems,
          check: result.check
        }
      });
    }
    const ids = [...new Set(stringList(body.medicineIds, 'medicineIds'))].sort();
    if (ids.length < 2) {
      // Even a single supplied ID must identify a real catalog medicine.
      const found = await Medicine.find({ _id: { $in: ids } }).select({ _id: 1 }).lean();
      if (found.length !== ids.length) invalid('Some medicine IDs are absent from the medicine catalog.');
      return res.status(200).json({
        success: true,
        message: 'At least 2 distinct medicines are required to check interactions.',
        data: { checked: false, complete: false, requiresConfirmation: false, resolution: null, unresolved: [], check: null }
      });
    }
    const check = await interactions.checkInteractionsByIds(ids);
    return res.status(200).json({
      success: true, message: 'Interaction check completed.',
      data: { checked: true, complete: true, requiresConfirmation: false, resolution: null, unresolved: [], check }
    });
  } catch (error) {
    return handleError(res, error);
  }
};

// @route GET /api/interactions/meta
const getMetadata = (req, res) => res.status(200).json({
  success: true, message: 'DDInter reference metadata',
  data: { ...interactions.getReferenceMetadata(), disclaimer: interactions.DISCLAIMER }
});

module.exports = { prescriptionController, searchMedicines, resolveMedicines, checkInteractions, getMetadata };
