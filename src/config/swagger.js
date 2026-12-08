const swaggerJsDoc = require('swagger-jsdoc');
const path = require('path');
const { SANGAM_LABORATORY } = require('../constants/laboratory');
const env = require('./env');

const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: `${SANGAM_LABORATORY.name} API`,
      version: '1.0.0',
      description:
        `REST API for ${SANGAM_LABORATORY.name}. Features role-based access control, tenant isolation, clinical immutability, frozen referral snapshots, and audit logging.`,
      contact: {
        name: SANGAM_LABORATORY.name,
        email: SANGAM_LABORATORY.email,
      },
    },
    servers: [
      {
        url: `http://localhost:${env.PORT}`,
        description: 'Development Server',
      },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter your JWT token to authenticate',
        },
      },
      schemas: {
        StandardSuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            message: { type: 'string', example: 'Operation successful' },
            data: { type: 'object' },
            meta: {
              type: 'object',
              properties: {
                requestId: { type: 'string', example: 'req-c7a6e124-7e89-4bc6-a94f' },
              },
            },
          },
        },
        StandardErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            message: { type: 'string', example: 'Validation failed' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                details: { type: 'array', items: { type: 'object' } },
              },
            },
            meta: {
              type: 'object',
              properties: {
                requestId: { type: 'string', example: 'req-c7a6e124-7e89-4bc6-a94f' },
              },
            },
          },
        },
        LoginRequest: {
          type: 'object',
          required: ['username', 'password'],
          properties: {
            username: { type: 'string', example: 'admin' },
            password: { type: 'string', example: '<your-password>' },
          },
        },
        ForgetPasswordRequest: {
          type: 'object',
          properties: {
            email: { type: 'string', format: 'email', example: 'admin@example.com' },
            username: { type: 'string', example: 'admin' },
          },
        },
        ResetPasswordRequest: {
          type: 'object',
          required: ['otp', 'newPassword'],
          properties: {
            email: { type: 'string', format: 'email', example: 'admin@example.com' },
            username: { type: 'string', example: 'admin' },
            otp: { type: 'string', example: '123456' },
            newPassword: { type: 'string', minLength: 6, example: 'NewSecret@2026' },
          },
        },
        PatientRequest: {
          type: 'object',
          required: ['name', 'age', 'gender'],
          properties: {
            title: { type: 'string', example: 'Mr.' },
            name: { type: 'string', example: 'Jigyasa' },
            age: { type: 'number', example: 23 },
            ageUnit: { type: 'string', enum: ['Years', 'Months', 'Days'], example: 'Years' },
            gender: { type: 'string', enum: ['Male', 'Female', 'Other'], example: 'Male' },
            mobile: { type: 'string', example: '9000000000' },
            address: { type: 'string', example: 'Example patient address, Lucknow' },
            doctorId: { type: 'string', example: '673d32847a9ef02bc4501a1e' },
            testGroupIds: { type: 'array', items: { type: 'string' }, example: ['cbc', 'diabetes'] },
            testIds: { type: 'array', items: { type: 'string' }, example: [] },
          },
        },
        DoctorRequest: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string', example: 'Dr. Example' },
            specialty: { type: 'string', example: 'General Physician' },
            mobile: { type: 'string', example: '9000000001' },
            address: { type: 'string', example: 'Example clinic address, Lucknow' },
            referralPercentage: { type: 'number', minimum: 0, maximum: 100, example: 60 },
          },
        },
        TestRequest: {
          type: 'object',
          required: ['name', 'referenceRange'],
          properties: {
            code: { type: 'string', example: 'HB' },
            name: { type: 'string', example: 'Haemoglobin' },
            category: { type: 'string', example: 'Haematology' },
            unit: { type: 'string', example: 'g/dL' },
            referenceRange: { type: 'string', example: '12.00–15.00' },
            rate: { type: 'number', example: 120 },
            alertable: { type: 'boolean', example: true },
          },
        },
        TestGroupRequest: {
          type: 'object',
          required: ['code', 'name'],
          properties: {
            code: { type: 'string', example: 'CBC' },
            name: { type: 'string', example: 'Complete Blood Count (CBC)' },
            description: { type: 'string', example: 'Core blood count with differential and platelets' },
            category: { type: 'string', example: 'Haematology' },
            testNames: {
              type: 'array',
              items: { type: 'string' },
              example: ['Haemoglobin', 'Packed Cell Volume (PCV)', 'RBC Count'],
            },
          },
        },
        ReportCreateRequest: {
          type: 'object',
          required: ['patientId'],
          properties: {
            patientId: { type: 'string', example: '673d32847a9ef02bc4501a1e' },
            doctorId: { type: 'string', example: '673d32847a9ef02bc4501a1f' },
            testGroupIds: { type: 'array', items: { type: 'string' }, example: ['cbc'] },
            testIds: { type: 'array', items: { type: 'string' }, example: ['Glucose Fasting'] },
            feeOverride: { type: 'number', nullable: true, example: 500 },
          },
        },
        ResultsUpdateRequest: {
          type: 'object',
          required: ['items'],
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  testName: { type: 'string', example: 'Haemoglobin' },
                  value: { type: 'string', example: '13.5' },
                  unit: { type: 'string', example: 'g/dL' },
                  referenceRange: { type: 'string', example: '12.00–15.00' },
                  remark: { type: 'string', example: 'Normal' },
                },
              },
            },
          },
        },
        FinalizeReportRequest: {
          type: 'object',
          properties: {
            expectedVersion: { type: 'number', example: 1 },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  testName: { type: 'string', example: 'Haemoglobin' },
                  value: { type: 'string', example: '13.5' },
                },
              },
            },
          },
        },
        ReopenReportRequest: {
          type: 'object',
          required: ['reason'],
          properties: {
            reason: {
              type: 'string',
              example: 'Pathologist request: Repeat blood count sample required to verify low platelet count observation.',
            },
          },
        },
        PaymentRequest: {
          type: 'object',
          required: ['amount'],
          properties: {
            amount: { type: 'number', minimum: 0.01, example: 350 },
            method: { type: 'string', enum: ['Cash', 'UPI', 'Card', 'Net Banking', 'Other'], example: 'Cash' },
            reference: { type: 'string', example: 'UPI-REF-9812479' },
            notes: { type: 'string', example: 'Advance received at sample collection' },
          },
        },
      },
    },
  },
  apis: [
    path.resolve(__dirname, '../routes/*.js').replace(/\\/g, '/'),
    path.resolve(__dirname, '../docs/*.js').replace(/\\/g, '/'),
  ],
};

const swaggerSpec = swaggerJsDoc(swaggerOptions);

const clinicalPaths = {
  '/reports/{id}/results/calculation-inputs': { patch: 'Save verified specimen and measured formula inputs' },
  '/result-option-templates': { get: 'List laboratory and shared result option templates' },
  '/formulas/{id}/import-draft': { post: 'Import a seed record as an inactive laboratory draft' },
  '/formulas': { get: 'List laboratory formulas', post: 'Create a formula draft' },
  '/formulas/validate': { post: 'Validate a draft expression' },
  '/formulas/preview': { post: 'Preview a draft using synthetic inputs' },
  '/formulas/{id}': { get: 'Read a formula', patch: 'Create a draft revision' },
  '/formulas/{id}/validate': { post: 'Validate a formula revision' },
  '/formulas/{id}/preview': { post: 'Preview a formula revision' },
  '/formulas/{id}/approve': { post: 'Approve a revision as administrator or pathologist' },
  '/formulas/{id}/activate': { post: 'Activate an approved revision as administrator or pathologist' },
  '/formulas/{id}/deactivate': { post: 'Deactivate the current revision for future bookings' },
  '/formulas/{id}/versions': { get: 'List formula revisions' },
  '/formulas/{id}/usages': { get: 'List laboratory parameter assignments' },
  '/formulas/{id}/restore': { post: 'Restore an approved version as a new draft' },
  '/reports/{id}/results/preview': { post: 'Recalculate draft observations without saving' },
};
const parameter = '/test-catalogue/tests/{testId}/parameters/{paramId}';
clinicalPaths[parameter + '/dependency-candidates'] = { get: 'Search compatible catalogue dependency identities' };
clinicalPaths[parameter + '/configuration-draft'] = { patch: 'Save result type and formula assignment together' };
clinicalPaths[parameter + '/result-config'] = { get: 'Read result configuration', patch: 'Save a result configuration draft' };
clinicalPaths[parameter + '/formula-config'] = { get: 'Read an assignment', patch: 'Save a formula assignment draft' };
clinicalPaths[parameter + '/approve-config'] = { post: 'Approve a saved configuration as administrator or pathologist' };
clinicalPaths[parameter + '/result-options'] = { get: 'List result options', post: 'Add a result option' };
clinicalPaths[parameter + '/result-options/{optionId}'] = { patch: 'Edit a result option', delete: 'Deactivate a result option' };
clinicalPaths[parameter + '/result-options/reorder'] = { put: 'Reorder result options' };
for (const [route, methods] of Object.entries(clinicalPaths)) {
  swaggerSpec.paths['/api/v1' + route] = Object.fromEntries(Object.entries(methods).map(([method, summary]) => [
    method,
    {
      summary,
      tags: [route.startsWith('/formulas') ? 'Formulas' : route.startsWith('/reports') ? 'Reports' : 'Test Catalogue'],
      security: [{ bearerAuth: [] }],
      parameters: [...route.matchAll(/\{(\w+)\}/g)].map(([, name]) =>
        ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      ...(method === 'get' ? {} : { requestBody: {
        required: true,
        content: { 'application/json': { schema: { type: 'object' } } },
      } }),
      responses: {
        200: { description: 'Successful request with a data envelope' },
        400: { description: 'Validation error' },
        401: { description: 'Authentication required' },
        403: { description: 'Role or laboratory access denied' },
        404: { description: 'Record unavailable' },
        409: { description: 'Revision or status conflict' },
        422: { description: 'Clinical validation failed' },
      },
    },
  ]));
}

module.exports = {
  swaggerOptions,
  swaggerSpec,
};
