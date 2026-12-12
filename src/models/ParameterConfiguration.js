const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, required: true },
  testId: { type: String, required: true },
  parameterId: { type: String, required: true },
  rangeDraft: Object,
  rangeApproved: Object,
  rangeHistory: { type: [Object], default: () => [] },
  draft: Object,
  approved: Object,
  approvedBy: mongoose.Schema.Types.ObjectId,
  approvedAt: Date,
  approvalHistory: { type: [Object], default: () => [] },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ laboratoryId: 1, testId: 1, parameterId: 1 }, { unique: true });

module.exports = mongoose.model('ParameterConfiguration', schema);
