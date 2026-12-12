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
const catalogue = require('../services/testCatalogue.service');
const { templateKey, loadReportAssets } = require('../services/reportDesign.service');

const layout = Joi.object({
  top: Joi.number().min(35).max(75).required(),
  side: Joi.number().min(8).max(22).required(),
  x: Joi.number().min(-8).max(8).required(),
  y: Joi.number().min(-8).max(8).required(),
  rows: Joi.number().integer().min(3).max(20).required(),
  fontSize: Joi.number().integer().min(10).max(16).required(),
  rowPadding: Joi.number().min(1).max(4).required(),
  nameWidth: Joi.number().integer().min(28).max(50).required(),
  showInterpretation: Joi.boolean().required(),
  showSignature: Joi.boolean().required(),
  showLogo: Joi.boolean().default(false),
  showWatermark: Joi.boolean().default(true),
});
const globalSettings = Joi.object({ modes: Joi.object({ with: layout.required(), without: layout.required() }).required() });
const testSettings = Joi.object({
  startNewPage: Joi.boolean().required(),
  rows: Joi.number().integer().min(3).max(12).allow(null).required(),
  fontSize: Joi.number().integer().min(10).max(16).allow(null).default(null),
  rowPadding: Joi.number().min(1).max(4).allow(null).default(null),
  interpretations: Joi.array().max(20).items(Joi.string().trim().min(1).max(1000)).unique().required(),
});
const target = Joi.string().trim().max(150);
const revision = Joi.number().integer().min(-1).required();
const reason = Joi.string().trim().min(3).max(500).required();
const settings = Joi.alternatives().conditional('testId', { is: Joi.exist(), then: testSettings, otherwise: globalSettings });
const writeSchema = Joi.object({ testId: target, revision, reason, enabled: Joi.boolean().required(), settings: settings.required() });

router.use(authenticate, authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST));
async function key(req, targetId) {
  if (!req.laboratoryId) throw ApiError.forbidden('Laboratory context is required.');
  if (targetId) await catalogue.getTestById(req.laboratoryId, targetId);
  return templateKey(req.laboratoryId, targetId);
}
function summary(record) {
  return { revision: record?.__v ?? -1, draft: record?.draft, approved: record?.approved,
    history: record?.approvalHistory || [] };
}
const handler = (fn) => catchAsync(async (req, res) => {
  try {
    return sendSuccess(res, 200, 'Report design', await fn(req));
  } catch (error) {
    if (error instanceof mongoose.Error.VersionError || error.code === 11000) {
      throw ApiError.conflict('Report design changed. Reload before editing.');
    }
    throw error;
  }
});
router.get('/', validate(Joi.object({ testId: target }), 'query'),
  handler(async (req) => summary(await Config.findOne(await key(req, req.query.testId)).lean())));
router.post('/preview', validate(Joi.object({ testId: target, settings: settings.required() })),
  handler(async (req) => {
    await key(req, req.body.testId);
    if (req.body.testId) return req.body.settings;
    return { ...req.body.settings, assets: await loadReportAssets(req.laboratoryId) };
  }));

function change(action) {
  return handler(async (req) => {
    const identity = await key(req, req.body.testId);
    return mongoose.connection.transaction(async (session) => {
      const existing = await Config.findOne(identity).session(session);
      if ((existing?.__v ?? -1) !== req.body.revision) throw ApiError.conflict('Report design changed. Reload before editing.');
      const record = existing || new Config(identity);
      const before = existing?.toObject();
      const actor = { by: req.user._id, at: new Date(), reason: req.body.reason };
      if (action === 'DRAFT') {
        record.draft = { settings: req.body.settings, enabled: req.body.enabled, ...actor };
      } else if (action === 'DISCARD') {
        if (!record.draft) throw ApiError.badRequest('There is no saved draft.');
        record.draft = undefined;
      } else {
        const next = action === 'RESTORE'
          ? record.approvalHistory.find((version) => version.version === req.body.version)
          : record.draft;
        if (!next) throw ApiError.badRequest('Saved revision not found.');
        record.approved = { settings: next.settings, enabled: next.enabled, version: (record.approved?.version ?? 0) + 1, ...actor };
        record.approvalHistory.push(record.approved);
        record.draft = undefined;
      }
      await record.save({ session });
      await logAuditEvent({ laboratoryId: req.laboratoryId, actorId: req.user._id, actorRole: req.user.role,
        entityType: 'ParameterConfiguration', entityId: record._id, action: 'REPORT_DESIGN_' + action,
        beforeJson: before, afterJson: record.toObject(), req, session });
      return summary(record);
    });
  });
}
const changeFields = { testId: target, revision, reason };
router.put('/draft', validate(writeSchema), change('DRAFT'));
router.delete('/draft', validate(Joi.object(changeFields)), change('DISCARD'));
router.post('/approve', validate(Joi.object(changeFields)), change('APPROVE'));
router.post('/restore', validate(Joi.object({ ...changeFields, version: Joi.number().integer().min(1).required() })), change('RESTORE'));
module.exports = router;
