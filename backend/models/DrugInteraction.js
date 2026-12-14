const mongoose = require('mongoose');
const { idPattern } = require('./Medicine');

const levels = ['major', 'moderate', 'minor', 'unknown'];

function canonicalPair(a, b) {
  if (!idPattern.test(a) || !idPattern.test(b) || a === b) throw new Error('Invalid medicine pair');
  return a < b ? { medicineA: a, medicineB: b } : { medicineA: b, medicineB: a };
}

const reference = { type: String, required: true, match: idPattern, ref: 'Medicine' };
const schema = new mongoose.Schema({
  medicineA: reference,
  medicineB: reference,
  severity: { type: String, enum: levels, required: true },
  source: { type: String, enum: ['DDInter'], required: true },
  sourceVersion: { type: String, match: /^[a-f0-9]{64}$/, required: true }
}, { versionKey: false });

schema.pre('validate', function () {
  this.set(canonicalPair(this.medicineA, this.medicineB));
});
schema.index({ medicineA: 1, medicineB: 1 }, { unique: true });
schema.statics.canonicalPair = canonicalPair;

schema.statics.levels = levels;
module.exports = mongoose.model('DrugInteraction', schema);
