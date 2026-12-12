const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const Laboratory = require('../models/Laboratory');
const ApiError = require('../utils/ApiError');
const laboratoryService = require('../services/laboratory.service');

const getProfile = catchAsync(async (req, res) => {
  const lab = await laboratoryService.getLaboratoryProfile(req.laboratoryId);
  const profile = { ...lab };
  for (const field of ['letterheadAssetUrl', 'watermarkAssetUrl', 'logoAssetUrl', 'signatureAssetUrl']) {
    if (profile[field]?.startsWith('data:')) delete profile[field];
  }
  return sendSuccess(res, 200, 'Laboratory profile retrieved successfully', profile);
});

const updateProfile = catchAsync(async (req, res) => {
  const lab = await laboratoryService.updateLaboratoryProfile(
    req.laboratoryId,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Laboratory profile updated successfully', lab);
});

const getBranding = catchAsync(async (req, res) => {
  const lab = req.laboratoryId && await Laboratory.findById(req.laboratoryId)
    .select('letterheadAssetUrl watermarkAssetUrl logoAssetUrl signatureAssetUrl -_id').lean();
  if (!lab) throw ApiError.notFound('Laboratory not found.');
  return sendSuccess(res, 200, 'Report branding', lab);
});

module.exports = {
  getBranding,
  getProfile,
  updateProfile,
};
