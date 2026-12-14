const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const reportService = require('../services/report.service');
const { qualitativeOptions } = require('../utils/referenceRange');

const withLegacyOptions = (report) => {
  const value = typeof report.toObject === 'function' ? report.toObject({ virtuals: true }) : report;
  return { ...value, items: (value.items || []).map((item) =>
    item.resultConfig ? item : { ...item, legacyResultOptions: qualitativeOptions(item.rangeSnapshot, item.inputType) }) };
};

const getReports = catchAsync(async (req, res) => {
  const result = await reportService.getReports(req.laboratoryId, req.query);
  return sendSuccess(res, 200, 'Reports retrieved successfully', result.reports.map(withLegacyOptions), {
    pagination: result.pagination,
  });
});

const getCurrentReportLayout = catchAsync(async (req, res) => {
  const design = await reportService.getCurrentReportLayout(req.laboratoryId, req.params.id);
  return sendSuccess(res, 200, 'Current approved report layout', design);
});

const getReportById = catchAsync(async (req, res) => {
  const report = await reportService.getReportById(req.laboratoryId, req.params.id);
  return sendSuccess(res, 200, 'Report retrieved successfully', withLegacyOptions(report));
});

const createReport = catchAsync(async (req, res) => {
  const result = await reportService.createReport(req.laboratoryId, req.body, req.user, req);
  return sendSuccess(res, 201, 'Draft report created successfully', withLegacyOptions(result.report));
});

const updateResults = catchAsync(async (req, res) => {
  const report = await reportService.updateResults(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Results saved successfully', withLegacyOptions(report));
});

const finalizeReport = catchAsync(async (req, res) => {
  const report = await reportService.finalizeReport(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report finalised successfully', withLegacyOptions(report));
});

const reopenReport = catchAsync(async (req, res) => {
  const report = await reportService.reopenReport(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report reopened successfully for corrections', withLegacyOptions(report));
});

const requestDocument = catchAsync(async (req, res) => {
  const document = await reportService.requestDocument(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 201, 'Document generated successfully', document);
});

const amendReport = catchAsync(async (req, res) => {
  const report = await reportService.amendReport(req.laboratoryId, req.params.id, req.body, req.user, req);
  return sendSuccess(res, 200, 'Report updated and finalised', withLegacyOptions(report));
});

const updateReport = catchAsync(async (req, res) => {
  const report = await reportService.updateReport(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report updated successfully', withLegacyOptions(report));
});

const reorderReportItems = catchAsync(async (req, res) => {
  const report = await reportService.reorderReportItems(
    req.laboratoryId,
    req.params.id,
    req.body.orderedItemIds,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report items reordered successfully', withLegacyOptions(report));
});

const previewResults = catchAsync(async (req, res) => {
  const items = await reportService.previewResults(req.laboratoryId, req.params.id, req.body.items);
  return sendSuccess(res, 200, 'Results preview', items);
});

const applyApprovedFormulas = catchAsync(async (req, res) => {
  const result = await reportService.applyApprovedFormulas(req.laboratoryId, req.params.id,
    req.body.expectedVersion, req.user, req, req.body.refreshStale);
  return sendSuccess(res, 200, 'Approved formulas applied', result);
});

const getFormulaPreviews = catchAsync(async (req, res) => {
  const result = await reportService.getFormulaPreviews(req.laboratoryId, req.params.id);
  return sendSuccess(res, 200, 'Formula previews', result);
});

const saveCalculationInputs = catchAsync(async (req, res) => {
  const report = await reportService.saveCalculationInputs(req.laboratoryId, req.params.id, req.body, req.user, req);
  return sendSuccess(res, 200, 'Calculation inputs saved', withLegacyOptions(report));
});

module.exports = {
  saveCalculationInputs,
  getFormulaPreviews,
  applyApprovedFormulas,
  previewResults,
  getReports,
  getReportById,
  getCurrentReportLayout,
  createReport,
  updateResults,
  finalizeReport,
  reopenReport,
  amendReport,
  requestDocument,
  updateReport,
  reorderReportItems,
};
