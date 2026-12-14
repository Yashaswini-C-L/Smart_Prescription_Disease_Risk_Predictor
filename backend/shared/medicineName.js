function normalizeDisplay(text) {
  if (typeof text !== 'string') throw new TypeError('Medicine name must be a string');
  return text.trim().replace(/\s+/gu, ' ');
}

function normalizeInput(text) {
  return normalizeDisplay(text).normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[\u2010-\u2015\u2212]/gu, '-')
    .replace(/[\u2018\u2019]/gu, "'").replace(/[\u201c\u201d]/gu, '"')
    .toLowerCase();
}

module.exports = { normalizeDisplay, normalizeInput };
