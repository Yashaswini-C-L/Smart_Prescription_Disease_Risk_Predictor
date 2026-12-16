const { readFileSync, appendFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { parse } = require('csv-parse/sync');
const { normalizeInput } = require('../../shared/medicineName');
const { normalize, idPattern } = require('../../models/Medicine');
const { canonicalPair, levels } = require('../../models/DrugInteraction');

const data = new URL('../../../data/', pathToFileURL(__filename));
const log = new URL('import-skipped.log', data);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const header = ['DDInterID_A', 'Drug_A', 'DDInterID_B', 'Drug_B', 'Level'];
const labels = levels.map(s => s[0].toUpperCase() + s.slice(1));

function snapshot(audit = false) {
  const medicines = new Map(), pairs = new Map(), hashes = [];
  let total = 0, invalid = 0, auditHeaderWritten = false;
  const writeAuditHeader = () => {
    if (audit && !auditHeaderWritten) {
      appendFileSync(log, JSON.stringify({ run: new Date() }) + '\n');
      auditHeaderWritten = true;
    }
  };
  for (const code of 'ABDHLPRV') {
    const file = 'ddinter_downloads_code_' + code + '.csv';
    const bytes = readFileSync(new URL('raw/ddinter/' + file, data));
    writeAuditHeader();
    hashes.push(hash(bytes));
    let rows;
    try {
      rows = parse(bytes, { bom: true, relax_column_count: true });
    } catch (e) {
      const reason = file + ' CSV syntax error near line ' + e.lines;
      appendFileSync(log, JSON.stringify({ reason, row: bytes.toString().split(/\r?\n/)[e.lines - 1] }) + '\n');
      throw new Error(reason);
    }
    if (JSON.stringify(rows[0]) !== JSON.stringify(header)) {
      appendFileSync(log, JSON.stringify({ file, reason: 'invalid header', row: rows[0] }) + '\n');
      throw new Error(file + ' invalid header');
    }
    const entries = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const [a, x, b, y, level] = row;
      const reject = reason => {
        invalid++;
        entries.push(JSON.stringify({ file, record: i + 1, row, reason }));
      };
      total++;
      if (row.length !== header.length || row.some(s => !s.trim() || /[\u0000\uFFFD]/.test(s))) {
        reject('wrong field count, empty or invalid text');
        continue;
      }
      if (!idPattern.test(a) || !idPattern.test(b) || a === b || !labels.includes(level)) {
        reject('invalid ID, self-pair or severity');
        continue;
      }
      const names = [[a, normalize(x)], [b, normalize(y)]];
      if (names.some(([id, name]) => medicines.has(id) && medicines.get(id).genericName !== name)) {
        reject('conflicting name for ID');
        continue;
      }
      const pair = canonicalPair(a, b);
      const key = pair.medicineA + '/' + pair.medicineB;
      const severity = level.toLowerCase();
      const prior = pairs.get(key);
      if (prior && prior.severity !== severity) {
        reject('conflicting severity');
        continue;
      }
      for (const [_id, genericName] of names) {
        medicines.set(_id, { _id, genericName, searchName: normalizeInput(genericName) });
      }
      if (!prior) pairs.set(key, { ...pair, severity, file, record: i + 1, row });
      if (audit) entries.push(JSON.stringify({
        file, record: i + 1, row, reason: prior ? 'duplicate skipped' : 'lowercase severity and search names',
        severity, reordered: a !== pair.medicineA,
        normalizedDisplay: x !== names[0][1] || y !== names[1][1] ? names : undefined
      }));
    }
    if (entries.length) appendFileSync(log, entries.join('\n') + '\n');
    if (audit) console.log(file, rows.length - 1);
  }
  if (invalid) throw new Error(invalid + ' malformed or conflicting records. See data/import-skipped.log');
  const sourceVersion = hash(hashes.join('/'));
  if (sourceVersion !== 'be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a') {
    throw new Error('File checksums differ from approved inspection. Review snapshot before use.');
  }
  return { medicines, pairs, sourceVersion, total };
}

module.exports = { snapshot };
