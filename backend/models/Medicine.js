const mongoose = require('mongoose');
const { normalizeDisplay, normalizeInput } = require('../shared/medicineName');

const idPattern = /^DDInter[0-9]+$/;
const normalize = normalizeDisplay;

const schema = new mongoose.Schema({
  _id: { type: String, match: idPattern, required: true },
  genericName: { type: String, required: true, set: normalize },
  searchName: { type: String, required: true, index: true }
}, { versionKey: false });

schema.pre('validate', function () {
  this.searchName = this.genericName == null ? undefined : normalizeInput(this.genericName);
});

schema.statics.idPattern = idPattern;
schema.statics.normalize = normalize;
module.exports = mongoose.model('Medicine', schema);
