const router = require('express').Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const { authenticate, authorize } = require('../middlewares/auth');
const { ROLES } = require('../constants/roles');
const validate = require('../middlewares/validate');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { sendSuccess } = require('../utils/response');
const Config = require('../models/ParameterConfiguration');
const { logAuditEvent } = require('../services/audit.service');
const { defaults, keyFor, getAbnormalSettings } = require('../services/abnormalSettings.service');

const color = Joi.string().pattern(/^#[a-f0-9]{6}$/i);
const settings = Joi.object({
  enabled: Joi.boolean().required(),
  highLabel: Joi.string().trim().max(8).required(),
  lowLabel: Joi.string().trim().max(8).required(),
  highColor: color.required(), lowColor: color.required(),
  showEntry: Joi.boolean().required(), showPreview: Joi.boolean().required(), showFinal: Joi.boolean().required(),
  position: Joi.string().valid('before', 'after').required(),
  fontFamily: Joi.string().valid('Arial Black', 'Arial', 'Times New Roman', 'Verdana').required(),
  fontWeight: Joi.number().integer().valid(400, 500, 600, 700, 800, 900).required(),
  bold: Joi.boolean().required(),
  resultColor: color.required(), flagColor: color.required(),
  fontSize: Joi.number().min(8).max(14).allow(null).required(),
  highlight: Joi.boolean().required(),
  highlightTestName: Joi.boolean().default(false),
  formatValue: Joi.boolean().required(), formatFlag: Joi.boolean().required(),
});
const version = Joi.number().integer().min(0).required();
const reason = Joi.string().trim().min(3).max(500).required();

router.use(authenticate, authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST));
router.use((req, res, next) => req.laboratoryId ? next() : next(ApiError.forbidden('Laboratory context is required.')));
router.get('/', catchAsync(async (req, res) => sendSuccess(res, 200, 'Abnormal result settings', await getAbnormalSettings(req.laboratoryId))));
router.post('/preview', validate(Joi.object({ settings: settings.required() })), (req, res) =>
  sendSuccess(res, 200, 'Abnormal result settings preview', req.body.settings));

function save(restore) {
  return catchAsync(async (req, res) => {
    let result;
    try {
      result = await mongoose.connection.transaction(async (session) => {
        const key = keyFor(req.laboratoryId);
        const record = await Config.findOne(key).session(session) || new Config(key);
        const before = record.approved;
        if ((before?.version || 0) !== req.body.version) throw ApiError.conflict('Settings changed. Refresh and retry.');
        const next = { settings: restore ? defaults : req.body.settings, version: req.body.version + 1,
          approvedBy: req.user._id, approvedAt: new Date(), reason: req.body.reason };
        record.approved = next;
        await record.save({ session });
        await logAuditEvent({ laboratoryId: req.laboratoryId, actorId: req.user._id, actorRole: req.user.role,
          entityType: 'ParameterConfiguration', entityId: record._id,
          action: restore ? 'RESTORE_ABNORMAL_SETTINGS' : 'APPROVE_ABNORMAL_SETTINGS',
          beforeJson: before, afterJson: next, req, session });
        return { ...next.settings, version: next.version };
      });
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError || error.code === 11000) throw ApiError.conflict('Settings changed. Refresh and retry.');
      throw error;
    }
    return sendSuccess(res, 200, 'Abnormal result settings saved', result);
  });
}

const approve = authorize(ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR);
router.put('/', approve, validate(Joi.object({ version, reason, settings: settings.required() })), save(false));
router.post('/restore', approve, validate(Joi.object({ version, reason })), save(true));
module.exports = router;
