const mongoose = require('mongoose');

const version = new mongoose.Schema({
  number: { type: Number, required: true },
  definition: { type: Object, required: true },
  createdBy: mongoose.Schema.Types.ObjectId,
  approvedBy: mongoose.Schema.Types.ObjectId,
  approvedAt: Date,
  restoredFrom: Number,
}, { _id: false, timestamps: true });

const formula = new mongoose.Schema({
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, required: true },
  key: { type: String, required: true },
  versions: { type: [version], required: true },
  activeVersion: { type: Number, default: null },
  archivedAt: Date,
  archivedBy: mongoose.Schema.Types.ObjectId,
}, { timestamps: true, optimisticConcurrency: true });
formula.index({ laboratoryId: 1, key: 1 }, { unique: true });
module.exports = mongoose.model('Formula', formula);
