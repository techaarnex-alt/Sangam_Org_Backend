const { createReport } = require('./report.service');
const mongoose = require('mongoose');
const Patient = require('../models/Patient');
const Doctor = require('../models/Doctor');
const Report = require('../models/Report');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { logAuditEvent } = require('./audit.service');

const generatePatientNumber = async (laboratoryId, session = null) => {
  const count = await Patient.countDocuments({ laboratoryId }).session(session);
  return `SD-${String(count + 1).padStart(4, '0')}`;
};

const getPatients = async (laboratoryId, query = {}) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const filter = { laboratoryId, isActive: true };

  if (query.search) {
    const searchRegex = new RegExp(query.search.trim(), 'i');
    filter.$or = [
      { name: searchRegex },
      { patientNumber: searchRegex },
      { mobile: searchRegex },
    ];
  }

  if (query.patientNumber) {
    filter.patientNumber = query.patientNumber.trim().toUpperCase();
  }

  if (query.mobile) {
    filter.mobile = query.mobile.trim();
  }

  const [patients, total] = await Promise.all([
    Patient.find(filter)
      .populate('doctorId', 'doctorCode name specialty referralPercentage')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Patient.countDocuments(filter),
  ]);

  return {
    patients,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  };
};

const getPatientById = async (laboratoryId, id) => {
  const query = mongoose.isValidObjectId(id)
    ? { _id: id, laboratoryId, isActive: true }
    : { patientNumber: String(id).trim().toUpperCase(), laboratoryId, isActive: true };
  const patient = await Patient.findOne(query)
    .populate('doctorId', 'doctorCode name specialty referralPercentage')
    .lean();

  if (!patient) {
    throw ApiError.notFound('Patient not found', ERROR_CODES.NOT_FOUND);
  }

  const reports = await Report.find({
    laboratoryId,
    $or: [{ patientId: patient._id }, { 'patientSnapshot.patientNumber': patient.patientNumber }],
  })
    .sort({ createdAt: -1 })
    .select('reportNumber status fee paid testGroupNames createdAt reportedOn')
    .lean();

  return {
    ...patient,
    reports,
  };
};

const createPatient = async (laboratoryId, data, actor = null, req = null) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    let doctor = null;
    let doctorNameSnapshot = 'Self';

    if (data.doctorId) {
      doctor = await Doctor.findOne({ _id: data.doctorId, laboratoryId, isActive: true }).session(session);
      if (doctor) {
        doctorNameSnapshot = doctor.name;
      }
    }

    const patientNumber = await generatePatientNumber(laboratoryId, session);
    const today = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
    const registeredOn = data.registeredOn || today;
    const collectedOn = data.collectedOn || registeredOn;
    const reportedOn = data.reportedOn || '';
    const sampleType = data.sampleType || 'Blood';

    const [patient] = await Patient.create(
      [
        {
          laboratoryId,
          patientNumber,
          title: data.title || '',
          name: data.name.trim(),
          age: data.age,
          ageUnit: data.ageUnit || 'Years',
          gender: data.gender,
          mobile: data.mobile ? data.mobile.trim() : '',
          email: data.email ? data.email.trim().toLowerCase() : '',
          aadhaar: data.aadhaar ? data.aadhaar.trim() : '',
          patientHistory: data.patientHistory ? data.patientHistory.trim() : '',
          onlineReportRequested: Boolean(data.onlineReportRequested),
          address: data.address ? data.address.trim() : '',
          doctorId: doctor ? doctor._id : null,
          doctorNameSnapshot,
          sampleType,
          registeredOn,
          collectedOn,
        },
      ],
      { session }
    );

    let createdReport = null;
    const requestedGroupIds = [...(data.testGroupIds || []), ...(data.testGroups || [])];
    const requestedTestIds = [...(data.bookableTestIds || []), ...(data.testIds || []), ...(data.tests || [])];
    if (requestedGroupIds.length || requestedTestIds.length) {
      const result = await createReport(laboratoryId, { ...data, patientId: String(patient._id) }, actor, req, session);
      createdReport = result.report;
    }

    await logAuditEvent({
      laboratoryId,
      actorId: actor?._id,
      actorRole: actor?.role,
      entityType: 'Patient',
      entityId: patient._id,
      action: 'CREATE',
      afterJson: patient.toObject(),
      req,
      session,
    });

    await session.commitTransaction();
    session.endSession();

    return {
      patient,
      report: createdReport,
    };
  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    throw error;
  }
};

const updatePatient = async (laboratoryId, id, data, actor = null, req = null) => {
  const query = mongoose.isValidObjectId(id)
    ? { _id: id, laboratoryId, isActive: true }
    : { patientNumber: String(id).trim().toUpperCase(), laboratoryId, isActive: true };

  const patient = await Patient.findOne(query);
  if (!patient) {
    throw ApiError.notFound('Patient not found', ERROR_CODES.NOT_FOUND);
  }

  const beforeJson = patient.toObject();

  if (data.doctorId !== undefined) {
    if (data.doctorId && mongoose.isValidObjectId(data.doctorId)) {
      const doctor = await Doctor.findOne({ _id: data.doctorId, laboratoryId, isActive: true });
      if (doctor) {
        patient.doctorId = doctor._id;
        patient.doctorNameSnapshot = doctor.name;
      }
    } else if (!data.doctorId || data.doctorId === 'Self') {
      patient.doctorId = null;
      patient.doctorNameSnapshot = 'Self';
    }
  }

  ['title', 'name', 'age', 'ageUnit', 'gender', 'mobile', 'email', 'aadhaar', 'patientHistory', 'onlineReportRequested', 'address', 'sampleType', 'registeredOn', 'collectedOn'].forEach((field) => {
    if (data[field] !== undefined) {
      patient[field] = data[field];
    }
  });

  await patient.save();
  await patient.populate('doctorId', 'doctorCode name specialty referralPercentage');

  // Update open report demographics while preserving finalized snapshots.
  await Report.updateMany(
    { laboratoryId, patientId: patient._id, status: 'Draft' },
    {
      $set: {
        'patientSnapshot.name': patient.name,
        'patientSnapshot.title': patient.title,
        'patientSnapshot.age': patient.age,
        'patientSnapshot.ageUnit': patient.ageUnit,
        'patientSnapshot.gender': patient.gender,
        'patientSnapshot.mobile': patient.mobile,
        'patientSnapshot.address': patient.address,
        'patientSnapshot.sampleType': patient.sampleType,
      },
    }
  );

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Patient',
    entityId: patient._id,
    action: 'UPDATE',
    beforeJson,
    afterJson: patient.toObject(),
    req,
  });

  return patient;
};

module.exports = {
  getPatients,
  getPatientById,
  createPatient,
  updatePatient,
};
