const { SANGAM_LABORATORY } = require('../constants/laboratory');
const ApiError = require('../utils/ApiError');

const defaults = {
  letterheadAssetUrl: SANGAM_LABORATORY.letterheadAssetUrl,
  watermarkAssetUrl: '',
  logoAssetUrl: '/sangam-logo.jpg',
  signatureAssetUrl: '/doctor-signature-transparent.png',
};

function validateBrandingAsset(field, value) {
  if (value === defaults[field]) return;
  const image = typeof value === 'string' && value.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!image || image[2].length > 600_000) throw ApiError.badRequest('Use a PNG or JPEG image up to 450 KB.');
  const bytes = Buffer.from(image[2], 'base64');
  const valid = image[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  if (!valid) throw ApiError.badRequest('The image data does not match its format.');
}

module.exports = { brandingFields: Object.keys(defaults), validateBrandingAsset };
