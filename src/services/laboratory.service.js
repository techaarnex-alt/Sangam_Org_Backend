const { SANGAM_LABORATORY } = require('../constants/laboratory');
const Laboratory = require('../models/Laboratory');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { brandingFields, validateBrandingAsset } = require('../utils/laboratoryBranding');
const { logAuditEvent } = require('./audit.service');

const getLaboratoryProfile = async (laboratoryId) => {
  let lab = await Laboratory.findById(laboratoryId).lean();
  if (!lab) {
    lab = await Laboratory.findOne({ code: SANGAM_LABORATORY.code }).lean();
  }
  if (!lab) {
    throw ApiError.notFound('Laboratory profile not found', ERROR_CODES.NOT_FOUND);
  }
  return lab;
};

const updateLaboratoryProfile = async (laboratoryId, data, actor = null, req = null) => {
  const updatingBranding = brandingFields.some((field) => data[field] !== undefined);
  if (updatingBranding && !laboratoryId) throw ApiError.forbidden('Laboratory context is required.');
  let lab = await Laboratory.findById(laboratoryId);
  if (!lab && !updatingBranding) {
    lab = await Laboratory.findOne({ code: SANGAM_LABORATORY.code });
  }
  if (!lab) {
    throw ApiError.notFound('Laboratory profile not found', ERROR_CODES.NOT_FOUND);
  }

  const beforeJson = lab.toObject();

  const allowedFields = [
    'name',
    'address',
    'phones',
    'email',
    'medicalCertificate',
    'authorisedSignatory',
    'registrationDetails',
    ...brandingFields,
    'timezone',
  ];

  for (const field of allowedFields) {
    if (data[field] !== undefined) {
      if (brandingFields.includes(field)) validateBrandingAsset(field, data[field]);
      lab[field] = data[field];
    }
  }

  await lab.save();

  await logAuditEvent({
    laboratoryId: lab._id,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Laboratory',
    entityId: lab._id,
    action: 'UPDATE',
    beforeJson,
    afterJson: lab.toObject(),
    req,
  });

  return lab;
};

module.exports = {
  getLaboratoryProfile,
  updateLaboratoryProfile,
};
