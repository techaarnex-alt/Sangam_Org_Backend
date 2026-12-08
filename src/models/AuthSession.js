const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, required: true },
  role: { type: String, required: true },
  passwordChangedAt: Date,
  refreshHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  idleUntil: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('AuthSession', schema);
