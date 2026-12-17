const Medicine = require('../../models/Medicine');
const { normalizeInput } = require('../../shared/medicineName');
const synonyms = require('./synonyms.json');

// Levenshtein distance with linear memory, no language or clinical inference.
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1]));
    }
    prev = row;
  }
  return prev[b.length];
}
const publicMedicine = ({ _id, genericName }) => ({ id: _id, genericName });
const compare = (a, b) => a.searchName < b.searchName ? -1 : a.searchName > b.searchName ? 1 : a._id.localeCompare(b._id);
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function createStandardizer(medicines, model = null) {
  const all = medicines.map(m => ({ ...m })).sort(compare);
  for (const m of all) {
    if (normalizeInput(m.genericName) !== m.searchName) throw new Error('Stored search normalization differs for ' + m._id);
  }
  const exact = new Map();
  for (const m of all) exact.set(m.searchName, [...(exact.get(m.searchName) ?? []), m]);
  // Only a unique catalog target is eligible. Never chain synonyms or fuzzy-match them.
  const aliases = new Map();
  for (const { alias, canonical } of synonyms) {
    const key = normalizeInput(alias);
    const targets = exact.get(normalizeInput(canonical));
    if (aliases.has(key)) throw new Error('Duplicate normalized DDI synonym');
    if (targets?.length === 1) aliases.set(key, targets[0]);
  }
  async function resolveMedicine(text) {
    const normalizedInput = normalizeInput(text);
    if (normalizedInput.length > 256) throw new RangeError('Medicine input exceeds 256 characters');
    let query = normalizedInput;
    const stripped = [];
    // Only strip recognized suffixes. Existing full names always take precedence.
    if (!exact.has(query)) {
      while (true) {
        const match = query.match(/\s+(?:\d+(?:\.\d+)?\s*(?:mcg|ug|mg|g|ml|iu|units)(?:\s*\/\s*\d*(?:\.\d+)?\s*(?:ml|l))?|tablets?|capsules?|syrup)$/u);
        if (!match) break;
        stripped.unshift(match[0].trim());
        query = query.slice(0, match.index);
      }
    }
    const base = { input: text, normalizedInput, query, stripped };
    const found = exact.get(query) ?? [];
    if (found.length === 1) return { ...base, status: 'matched', medicine: publicMedicine(found[0]) };
    if (!found.length && aliases.has(query)) {
      return { ...base, status: 'matched', matchedVia: 'synonym', medicine: publicMedicine(aliases.get(query)) };
    }
    const candidates = found.length ? found.map(m => ({ medicine: publicMedicine(m), score: 1, reason: 'ambiguous_exact' })) :
      all.flatMap(m => {
        if (query.length < 4) return [];
        const d = distance(query, m.searchName);
        const score = 1 - d / Math.max(query.length, m.searchName.length);
        const extension = m.searchName.startsWith(query + ' ') || m.searchName.startsWith(query + '(');
        if (!extension && (score < 0.8 || d > 2)) return [];
        return [{ medicine: publicMedicine(m), score, reason: extension ? 'name_extension' : 'edit_distance' }];
      });
    candidates.sort((a, b) => b.score - a.score || a.medicine.genericName.localeCompare(b.medicine.genericName) || a.medicine.id.localeCompare(b.medicine.id));
    if (candidates.length) return { ...base, status: 'suggestions', candidates: candidates.slice(0, 5) };
    return { ...base, status: 'not_found', message: 'No matching generic medicine found. Enter the generic name; brand names are not supported.' };
  }
  async function autocomplete(prefix, limit = 10) {
    const query = normalizeInput(prefix);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RangeError('Limit must be an integer from 1 to 50');
    if (query.length > 256) throw new RangeError('Prefix exceeds 256 characters');
    if (!query) return [];
    let starts, contains;
    if (model) {
      const escaped = escapeRegex(query);
      starts = await model.find({ searchName: { $regex: '^' + escaped } }).hint({ searchName: 1 }).sort({ searchName: 1 }).limit(limit).lean();
      contains = starts.length === limit ? [] : await model.find({
        searchName: { $regex: escaped, $not: { $regex: '^' + escaped } }
      }).hint({ searchName: 1 }).sort({ searchName: 1 }).limit(limit - starts.length).lean();
    } else {
      starts = all.filter(m => m.searchName.startsWith(query)).slice(0, limit);
      contains = all.filter(m => !m.searchName.startsWith(query) && m.searchName.includes(query)).slice(0, limit - starts.length);
    }
    return [...starts, ...contains].map(publicMedicine);
  }
  async function resolveMany(list) {
    if (!Array.isArray(list) || list.some(x => typeof x !== 'string')) throw new TypeError('Expected an array of strings');
    const seen = new Map(), unique = [];
    const items = [];
    for (const [index, text] of list.entries()) {
      const result = await resolveMedicine(text);
      let duplicateOf = null;
      if (result.status === 'matched') {
        const id = result.medicine.id;
        if (seen.has(id)) duplicateOf = seen.get(id);
        else { seen.set(id, index); unique.push(result.medicine); }
      }
      items.push({ index, ...result, duplicateOf });
    }
    return { medicines: unique, items };
  }
  return { resolveMedicine, autocomplete, resolveMany };
}
let cached;
async function instance() {
  if (!cached) {
    cached = Medicine.find().lean().then(rows => createStandardizer(rows, Medicine));
    cached.catch(() => { cached = undefined; });
  }
  return cached;
}
const resolveMedicine = async text => (await instance()).resolveMedicine(text);
const autocomplete = async (prefix, limit) => (await instance()).autocomplete(prefix, limit);
const resolveMany = async list => (await instance()).resolveMany(list);

module.exports = { normalizeInput, distance, createStandardizer, resolveMedicine, autocomplete, resolveMany };
