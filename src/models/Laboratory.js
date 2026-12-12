const mongoose = require('mongoose');
const { SANGAM_LABORATORY } = require('../constants/laboratory');

const laboratorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Laboratory name is required'],
      trim: true,
      maxlength: 120,
    },
    code: {
      type: String,
      required: [true, 'Laboratory code is required'],
      unique: true,
      uppercase: true,
      trim: true,
      default: SANGAM_LABORATORY.code,
    },
    address: {
      type: String,
      required: [true, 'Laboratory address is required'],
      trim: true,
    },
    phones: {
      type: [String],
      default: () => [...SANGAM_LABORATORY.phones],
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: SANGAM_LABORATORY.email,
    },
    medicalCertificate: {
      type: String,
      trim: true,
      default: SANGAM_LABORATORY.medicalCertificate,
    },
    authorisedSignatory: {
      type: String,
      trim: true,
      default: SANGAM_LABORATORY.authorisedSignatory,
    },
    registrationDetails: {
      type: String,
      trim: true,
      default: SANGAM_LABORATORY.registrationDetails,
    },
    logoAssetUrl: String,
    signatureAssetUrl: String,
    letterheadAssetUrl: {
      type: String,
      default: SANGAM_LABORATORY.letterheadAssetUrl,
    },
    watermarkAssetUrl: {
      type: String,
      default: SANGAM_LABORATORY.watermarkAssetUrl,
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
    },
    sessionPolicy: {
      refreshDays: { type: Number, min: 1, max: 7 },
      idleMinutes: { type: Number, min: 15, max: 30 },
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

laboratorySchema.index({ code: 1, isActive: 1 });

const Laboratory = mongoose.model('Laboratory', laboratorySchema);

module.exports = Laboratory;
