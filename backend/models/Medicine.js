import mongoose from 'mongoose';
import { normalizeDisplay, normalizeInput } from '../shared/medicineName.js';

export const idPattern = /^DDInter[0-9]+$/;
export const normalize = normalizeDisplay;

const schema = new mongoose.Schema({
  _id: { type: String, match: idPattern, required: true },
  genericName: { type: String, required: true, set: normalize },
  searchName: { type: String, required: true, index: true }
}, { versionKey: false });

schema.pre('validate', function () {
  this.searchName = this.genericName == null ? undefined : normalizeInput(this.genericName);
});

export default mongoose.model('Medicine', schema);
