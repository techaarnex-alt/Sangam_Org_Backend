const Joi = require('joi');
const { REPORT_STATUS } = require('../constants/status');

const createReportSchema = Joi.object({
  patientId: Joi.string().trim().required().messages({
    'any.required': 'Patient ID is required',
  }),
  doctorId: Joi.string().trim().allow(null, '').default(null),
  sampleType: Joi.string().trim().allow('').default('Blood'),
  registeredOn: Joi.string().trim().allow('').default(''),
  collectedOn: Joi.string().trim().allow('').default(''),
  reportedOn: Joi.string().trim().allow('').default(''),
  testGroupIds: Joi.array().items(Joi.string().trim()).default([]),
  testIds: Joi.array().items(Joi.string().trim()).default([]),
  bookableTestIds: Joi.array().items(Joi.string().trim()).default([]),
  tests: Joi.array().items(Joi.string().trim()).default([]),
  testGroups: Joi.array().items(Joi.string().trim()).default([]),
  feeOverride: Joi.number().min(0).allow(null),
});

const resultItemSchema = Joi.object({
  reportItemId: Joi.string().hex().length(24).required(),
  bookedServiceId: Joi.string().trim().allow(null, ''),
  parameterDefId: Joi.string().trim().allow(null, ''),
  testName: Joi.string().trim(),
  value: Joi.alternatives().try(
    Joi.string().trim().allow(''),
    Joi.number().custom((val, helpers) => (Number.isFinite(val) ? String(val) : helpers.error('any.invalid')))
  ),
  override: Joi.object({ value: Joi.string().trim().min(1).max(100).required(),
    reason: Joi.string().trim().min(5).max(1000).required() }),
  optionIds: Joi.array().items(Joi.string().max(80)).max(100),
  unit: Joi.string().trim().allow(''),
  referenceRange: Joi.string().trim().allow(''),
  remark: Joi.string().trim().allow(''),
});

const updateResultsSchema = Joi.object({
  interpretation: Joi.string().trim().max(4000).allow(''),
  expectedVersion: Joi.number().integer().positive(),
  items: Joi.array().items(resultItemSchema).required().messages({
    'any.required': 'Results items array is required',
  }),
});

const finalizeReportSchema = Joi.object({
  allowPartial: Joi.boolean().default(false),
  interpretation: Joi.string().trim().max(4000).allow(''),
  items: Joi.array().items(resultItemSchema).default([]),
  expectedVersion: Joi.number().integer(),
  reportedOn: Joi.string().trim().allow(''),
});

const reopenReportSchema = Joi.object({
  reason: Joi.string().trim().min(5).required().messages({
    'any.required': 'A clinical reason is required to reopen a finalised report',
    'string.min': 'Reason must be at least 5 characters long',
  }),
});

const amendReportSchema = reopenReportSchema.keys({
  allowPartial: Joi.boolean().default(false),
  expectedVersion: Joi.number().integer().positive().required(),
  sampleType: Joi.string().trim().max(100),
  collectedOn: Joi.string().trim().allow(''),
  reportedOn: Joi.string().trim().required(),
  interpretation: Joi.string().trim().max(4000).allow(''),
  fee: Joi.number().min(0),
  items: Joi.array().items(resultItemSchema).required(),
});

const documentRequestSchema = Joi.object({
  withLetterhead: Joi.boolean().default(true),
});

const queryReportSchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  status: Joi.string().valid(...Object.values(REPORT_STATUS)),
  patientId: Joi.string().trim(),
  doctorId: Joi.string().trim(),
  search: Joi.string().trim().allow('').default(''),
  reportNumber: Joi.string().trim(),
});

const updateReportSchema = Joi.object({
  interpretation: Joi.string().trim().max(4000).allow(''),
  status: Joi.string().valid(...Object.values(REPORT_STATUS)),
  sampleType: Joi.string().trim().allow(''),
  registeredOn: Joi.string().trim().allow(''),
  collectedOn: Joi.string().trim().allow(''),
  reportedOn: Joi.string().trim().allow(''),
  fee: Joi.number().min(0),
  discount: Joi.number().min(0),
  paid: Joi.number().min(0),
  doctorId: Joi.string().trim().allow(null, ''),
  items: Joi.array().items(resultItemSchema),
  tests: Joi.array().items(resultItemSchema),
  expectedVersion: Joi.number().integer(),
}).min(1);

const reorderReportItemsSchema = Joi.object({
  orderedItemIds: Joi.array()
    .items(Joi.string().trim().required())
    .min(1)
    .required()
    .messages({
      'any.required': 'orderedItemIds array is required',
      'array.min': 'At least one item ID is required',
    }),
});

const calculationInputsSchema = Joi.object({
  expectedVersion: Joi.number().integer().positive().required(),
  reportItemId: Joi.string().hex().length(24).required(),
  sameSpecimenItemIds: Joi.array().items(Joi.string().hex().length(24)).unique().max(100).default([]),
  existingSpecimenRowId: Joi.string().hex().length(24),
  specimenContext: Joi.object({
    specimenId: Joi.string().trim().max(100).required(),
    specimenType: Joi.string().trim().max(100).required(),
    collectedAt: Joi.date().iso().required(),
    method: Joi.string().trim().max(150).required(),
  }),
  sourceSelections: Joi.array().max(24).items(Joi.object({
    variable: Joi.string().pattern(/^[A-Za-z_][A-Za-z_0-9]*$/).max(32).required(),
    reportItemId: Joi.string().hex().length(24).required(),
  })).default([]),
  inputs: Joi.array().max(24).items(Joi.object({
    variable: Joi.string().max(32).required(),
    value: Joi.number().required(),
  })).default([]),
}).xor('specimenContext', 'existingSpecimenRowId');

module.exports = {
  calculationInputsSchema,
  createReportSchema,
  updateResultsSchema,
  finalizeReportSchema,
  reopenReportSchema,
  amendReportSchema,
  documentRequestSchema,
  queryReportSchema,
  updateReportSchema,
  reorderReportItemsSchema,
};
