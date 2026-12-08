# New Sangam Diagnostic Centre - Backend API

Production-ready backend for **New Sangam Diagnostic Centre**, Lucknow.
Built with Node.js, Express.js, MongoDB Atlas, Mongoose, and Strict MVC Architecture.

---

## Table of Contents

1. [Architectural Overview](#architectural-overview)
2. [Folder Structure](#folder-structure)
3. [Core Technologies](#core-technologies)
4. [Database Models & Tenancy](#database-models--tenancy)
5. [API Modules & Endpoints](#api-modules--endpoints)
6. [Business Logic & Invariants](#business-logic--invariants)
7. [Security & Performance Optimizations](#security--performance-optimizations)
8. [Swagger & OpenAPI 3.0 Automation](#swagger--openapi-30-automation)
9. [Environment Variables](#environment-variables)
10. [Installation & Execution](#installation--execution)
11. [Testing & Verification](#testing--verification)

---

## 1. Architectural Overview

The backend adheres strictly to the **MVC (Model-View-Controller)** pattern with a dedicated **Service Layer**:

- **Models**: Mongoose schemas with compound indexes, timestamps, soft-delete flags, and schema-level validation.
- **Controllers**: Handle HTTP requests and responses, delegate orchestration to services, and format standardized responses.
- **Services**: Encapsulate all business logic, transactions, demographic/pricing snapshots, and audit trail events.
- **Routes**: RESTful endpoint declarations with JSDoc OpenAPI 3.0 annotations and middleware chains.
- **Middlewares**: JWT authentication, role-based authorization, request ID tracking (`X-Request-Id`), Joi schema validation, and centralized error handling.
- **Config**: Connection-pooled MongoDB Atlas configuration with DNS resolution resilience and Swagger options.
- **Utils**: Custom operational errors (`ApiError`), structured logging (`logger`), response formatters, and reference range interpreters.

---

## 2. Folder Structure

```text
sangam-pathology-backend/
│
├── src/
│   ├── config/
│   │   ├── db.js               # MongoDB connection pooling & DNS fallback
│   │   ├── env.js              # Environment variable loading & validation
│   │   └── swagger.js          # Swagger JSDoc / OpenAPI 3.0 configuration
│   │
│   ├── constants/
│   │   ├── errorCodes.js       # Standardized error codes
│   │   ├── roles.js            # Laboratory user roles
│   │   └── status.js           # Report, Invoice & Payment statuses
│   │
│   ├── controllers/
│   │   ├── auth.controller.js
│   │   ├── billing.controller.js
│   │   ├── dashboard.controller.js
│   │   ├── doctor.controller.js
│   │   ├── document.controller.js
│   │   ├── health.controller.js
│   │   ├── laboratory.controller.js
│   │   ├── patient.controller.js
│   │   ├── report.controller.js
│   │   ├── test.controller.js
│   │   └── testGroup.controller.js
│   │
│   ├── middlewares/
│   │   ├── auth.js             # authenticate & authorize middlewares
│   │   ├── errorHandler.js     # Centralized error handler
│   │   ├── notFoundHandler.js  # 404 handler
│   │   ├── requestId.js        # Request ID tracking (X-Request-Id)
│   │   └── validate.js         # Joi schema validation middleware
│   │
│   ├── models/
│   │   ├── AuditEvent.js       # Immutable audit log
│   │   ├── Doctor.js           # Referring doctors directory
│   │   ├── Document.js         # Report & Invoice PDF document artifacts
│   │   ├── Invoice.js          # Billing invoices
│   │   ├── Laboratory.js       # Laboratory profile & tenancy boundary
│   │   ├── Patient.js          # Patient demographics & index
│   │   ├── Payment.js          # Append-only payment ledger
│   │   ├── Report.js           # Investigation reports & snapshots
│   │   ├── ReportItem.js       # Investigation test snapshots & results
│   │   ├── Test.js             # Catalogue investigations master
│   │   ├── TestGroup.js        # Panels / Profiles (CBC, LFT, etc.)
│   │   ├── User.js             # Laboratory staff accounts & bcrypt auth
│   │   └── index.js            # Model exports aggregator
│   │
│   ├── routes/
│   │   ├── auth.routes.js
│   │   ├── billing.routes.js
│   │   ├── dashboard.routes.js
│   │   ├── doctor.routes.js
│   │   ├── document.routes.js
│   │   ├── health.routes.js
│   │   ├── laboratory.routes.js
│   │   ├── patient.routes.js
│   │   ├── report.routes.js
│   │   ├── test.routes.js
│   │   ├── testGroup.routes.js
│   │   └── index.js            # API v1 route aggregator
│   │
│   ├── services/
│   │   ├── audit.service.js
│   │   ├── auth.service.js
│   │   ├── billing.service.js
│   │   ├── dashboard.service.js
│   │   ├── doctor.service.js
│   │   ├── document.service.js
│   │   ├── laboratory.service.js
│   │   ├── patient.service.js
│   │   ├── report.service.js
│   │   ├── test.service.js
│   │   └── testGroup.service.js
│   │
│   ├── utils/
│   │   ├── ApiError.js         # Operational error class
│   │   ├── catchAsync.js       # Async handler wrapper
│   │   ├── logger.js           # Redacted structured logger
│   │   ├── referenceRange.js   # Biological range parsing & flags
│   │   ├── response.js         # Standard success and error responses
│   │   └── seeder.js           # Initial database seeder
│   │
│   ├── validators/
│   │   ├── auth.validator.js
│   │   ├── billing.validator.js
│   │   ├── doctor.validator.js
│   │   ├── patient.validator.js
│   │   ├── report.validator.js
│   │   ├── test.validator.js
│   │   └── testGroup.validator.js
│   │
│   ├── app.js                  # Express app setup & middleware pipeline
│   └── server.js               # Server bootstrap & graceful shutdown
│
├── scripts/
│   └── generateSwagger.js      # Swagger JSON generator script
│
├── swagger/
│   └── swagger.json            # Auto-generated OpenAPI 3.0 specification
│
├── tests/
│   └── runner.js               # 25-step automated integration test suite
│
├── .env                        # Active environment configuration
├── .env.example                # Sample environment template
├── .gitignore
├── package.json
└── README.md
```

---

## 3. Core Technologies

- **Runtime**: Node.js (v20+)
- **Framework**: Express.js
- **Database**: MongoDB Atlas via Mongoose
- **Language**: JavaScript (ES6+ CommonJS)
- **Authentication**: JSON Web Tokens (`jsonwebtoken`) & `bcryptjs`
- **Validation**: `joi`
- **API Documentation**: `swagger-ui-express` & `swagger-jsdoc` (OpenAPI 3.0)
- **Security**: `helmet`, `cors`, `express-rate-limit`, `compression`, `morgan`
- **Testing**: `supertest` with custom assertion runner

---

## 4. Database Models & Tenancy

All operational models carry `laboratoryId` to guarantee laboratory-level data isolation.

| # | Model | Collection | Primary Responsibility |
|---|-------|------------|------------------------|
| 1 | `Laboratory` | `laboratories` | Establishment credentials, letterhead/watermark assets, Lucknow registration. |
| 2 | `User` | `users` | Staff credentials with bcrypt hashing and RBAC (`administrator`, `pathologist`, `technician`, `receptionist`, `billing`, `read-only auditor`). |
| 3 | `Patient` | `patients` | Patient demographics (`SD-0001`), compound text search indexes on name and mobile. |
| 4 | `Doctor` | `doctors` | Directory of referring clinicians (`DR-001`) with agreed referral percentage. |
| 5 | `Test` | `tests` | Master catalogue of laboratory investigations with ranges, units, rates, alertable flags. |
| 6 | `TestGroup` | `testgroups` | Predefined investigation panels (CBC, LFT, RFT, Lipid, Diabetes, Thyroid, etc.). |
| 7 | `Report` | `reports` | Clinical investigation reports (`SD-R-0001`) with frozen patient and doctor snapshots. |
| 8 | `ReportItem` | Embedded / `reportitems` | Immutable clinical snapshot of test definition, pricing, observed value, and out-of-range flag. |
| 9 | `Invoice` | `invoices` | Billing tax invoices (`SD/INV/0001`) linked to reports with balance tracking. |
| 10 | `Payment` | `payments` | Append-only payment ledger entries with methods (Cash, UPI, Card, Net Banking). |
| 11 | `Document` | `documents` | PDF render requests and downloadable artifacts with audit trails. |
| 12 | `AuditEvent` | `auditevents` | Append-only clinical and billing audit logs capturing actor, action, before/after JSON. |

---

## 5. API Modules & Endpoints

Base URL prefix: `/api/v1`

### Authentication
- `POST /api/v1/auth/login` - Staff login; returns JWT access token.
- `GET /api/v1/me` - Read current user profile and laboratory context.

### Patients
- `GET /api/v1/patients` - List/search patients with pagination (`search`, `page`, `limit`).
- `POST /api/v1/patients` - Register patient; supports atomic Draft report creation when tests are selected.
- `GET /api/v1/patients/:id` - Read patient demographics and report history.
- `PATCH /api/v1/patients/:id` - Update patient demographics.

### Doctors & Earnings
- `GET /api/v1/doctors` - List referring doctors directory.
- `POST /api/v1/doctors` - Register new referring doctor.
- `PATCH /api/v1/doctors/:id` - Update doctor details and referral percentage.
- `GET /api/v1/doctors/:id/earnings` - Calculate historical referral earnings strictly from snapshot percentages.

### Tests Catalogue & Panels
- `GET /api/v1/tests` - List available catalogue investigations.
- `POST /api/v1/tests` - Add test to catalogue (Admin/Pathologist).
- `PATCH /api/v1/tests/:id` - Edit test metadata or rates.
- `DELETE /api/v1/tests/:id` - Soft-delete/retire test from active catalogue.
- `GET /api/v1/test-groups` - List investigation panels (CBC, Diabetes, LFT, etc.).
- `POST /api/v1/test-groups` - Create new test group/panel.

### Reports & Observations
- `GET /api/v1/reports` - List reports filtered by status (`Draft`, `Final`), patient, doctor, or date.
- `POST /api/v1/reports` - Create Draft report with expanded panels and snapshot test rates.
- `GET /api/v1/reports/:id` - Retrieve full report with observations and invoice.
- `PATCH /api/v1/reports/:id/results` - Save observation results (Rejects if report is Final).
- `POST /api/v1/reports/:id/finalize` - Finalize report (Pathologist/Admin only; requires all values).
- `POST /api/v1/reports/:id/reopen` - Reopen report for corrections (Pathologist/Admin only; reason required).
- `POST /api/v1/reports/:id/documents` - Request PDF document generation with or without letterhead.

### Documents
- `GET /api/v1/documents/:id/download` - Authorize and log document download.

### Invoices & Billing
- `GET /api/v1/invoices` - List invoices and balances.
- `POST /api/v1/invoices` - Create invoice for report.
- `POST /api/v1/invoices/:id/payments` - Record append-only payment; prevents overpayment.
- `GET /api/v1/billing/summary` - Real-time financial summary (billed, collected, outstanding).

### Dashboard & System
- `GET /api/v1/dashboard/stats` - Aggregated operational metrics and recent activity.
- `GET /api/v1/health` - System health and MongoDB Atlas connectivity status.

---

## 6. Business Logic & Invariants

1. **Atomic Visit Creation**: Registering a patient with selected investigations atomically creates the patient record, expands group panels, snapshots test rates/ranges, creates the Draft report, and generates the initial invoice shell in a single database transaction.
2. **Clinical Immutability**: Once a report is finalised, its test results cannot be modified directly via results PATCH. Corrections must follow the authorized reopen route (`POST /reports/:id/reopen`) requiring a clinical reason and recording an audit event.
3. **Completeness Check**: A report cannot be finalised without an observed value for every included investigation.
4. **Historical Earnings Preservation**: When calculating doctor referral earnings, the system uses `report.doctorSnapshot.referralPercentage` stored at report creation time, guaranteeing that future changes to a doctor's master commission rate never retroactively alter historical payout reports.
5. **Append-Only Payment Ledger**: Payments are recorded as discrete ledger entries. The remaining balance is computed server-side, and overpayment beyond the invoice total is strictly rejected.

---

## 7. Security & Performance Optimizations

- **MongoDB Connection Pooling**: Configured with `maxPoolSize: 50`, `minPoolSize: 10`, `serverSelectionTimeoutMS: 5000`, `socketTimeoutMS: 45000`, and `maxIdleTimeMS: 30000`.
- **DNS Resilience**: Configured with fallback public DNS resolvers (`8.8.8.8`, `1.1.1.1`) to resolve MongoDB SRV records reliably on Windows environments.
- **Read Query Optimization**: Read-only endpoints use `.lean()` and explicit field `.select()`.
- **Compound Indexes**: Applied on frequently queried fields (`{ laboratoryId: 1, reportNumber: 1 }`, `{ laboratoryId: 1, patientNumber: 1 }`, `{ laboratoryId: 1, name: 1 }`).
- **Standardized Response Envelopes**:
  - Success: `{ success: true, message: "...", data: {}, meta: { requestId: "..." } }`
  - Error: `{ success: false, message: "...", error: { code: "..." }, meta: { requestId: "..." } }`
- **Security Middlewares**: `helmet` headers, configurable CORS, and rate limiting (`express-rate-limit`).

---

## 8. Swagger & OpenAPI 3.0 Automation

Swagger documentation is fully automated. The specification is generated directly from JSDoc annotations across all route files.

- Interactive Swagger UI: `http://localhost:5000/api-docs`
- Raw OpenAPI 3.0 JSON: `http://localhost:5000/api-docs.json`

To regenerate `swagger/swagger.json` automatically:

```bash
npm run swagger
```

---

## 9. Environment Variables

Create `.env` in the root of `sangam-pathology-backend`:

```env
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/sangam?retryWrites=true&w=majority
JWT_SECRET=<generate-a-long-random-secret>
CLIENT_URL=http://localhost:5173,http://localhost:3000
SESSION_REFRESH_DAYS=7
SESSION_IDLE_MINUTES=20
SESSION_COOKIE_SAME_SITE=lax
SESSION_COOKIE_SECURE=false
TRUST_PROXY_HOPS=0
```

Access JWTs expire after 15 minutes. The global session policy supports 1–7 days
of absolute validity and 15–30 minutes of inactivity. A laboratory document can
tighten those limits through `sessionPolicy.refreshDays` and
`sessionPolicy.idleMinutes`. Access and refresh validation use MongoDB session
state. Password changes, logout, and detected refresh reuse revoke sessions.
Legacy access tokens require users to sign in again.

In production use HTTPS, a random secret of at least 32 bytes, and an exact
comma-separated list of frontend HTTPS origins in `CLIENT_URL`. Production
refresh cookies always use Secure and HttpOnly. Use the default SameSite=Lax
for same-site deployments. For genuinely cross-site deployments,
`SESSION_COOKIE_SAME_SITE=none` also requires the browser to permit third-party
cookies. Prefer a same-site API host or reverse proxy. Set `TRUST_PROXY_HOPS`
only to the verified hop count when direct access to the backend is blocked.
The MongoDB application user must be able to create the session and write
reservation indexes.

`POST /api/v1/auth/login`, `/refresh`, and `/logout` manage the refresh cookie.
Browser requests include credentials and `X-Sangam-Session: 1`. The same header
and a Bearer token are required at `POST /api/v1/auth/activity`. Only trusted
UI interactions send activity. Production authentication limits are shared
across API instances through MongoDB.

The browser keeps access tokens and open form drafts in memory. The session
dialog hides the workspace until the same user, laboratory, and role are
authenticated. A full reload restores authentication through the cookie.
Unsaved drafts require the original tab to remain open.

Protected writes accept an `Idempotency-Key` and reserve it for 24 hours before
business logic runs. Duplicate submissions return `409 DUPLICATE_REQUEST`.
If delivery is uncertain, reconcile against the saved record before starting a
new operation. The reservation stores no request or response data.

---

## 10. Installation & Execution

### Formula Management

Administrators and pathologists can open **Formula Management** or follow **Formula mapping** from a catalogue parameter. Formulas are versioned in `formulas`. Mappings are keyed by laboratory, test and stable parameter ID in `parameterconfigurations`. Reports store calculated values and formula snapshots in embedded report items.

1. Create a formula draft or choose **Import JSON drafts** and preview a versioned JSON export. Review every definition, reference, unit and calculation with the laboratory before use.
2. Test the draft with synthetic inputs, approve the version and activate it.
3. Select a test and parameter, map every dependency, validate the mapping, then save and approve the mapping draft. Approved versions using collection demographics or specimen metadata require a verified metadata workflow.
4. For retirement, open each mapped parameter and approve its replacement or unassignment before deactivating or archiving the formula. Approved and historically referenced versions are protected from deletion.

New formula API operations under `/api/v1/formulas` include `POST /import/preview`, `POST /import/drafts`, `POST /:id/duplicate`, `POST /:id/archive`, `DELETE /:id`, and `GET /:id/audit`. Lifecycle writes accept `expectedRevision` for optimistic concurrency. Mapping validation, draft saves and approval use `POST /validate-formula`, `PATCH /configuration-draft` and `POST /approve-config` below `/api/v1/test-catalogue/tests/:testId/parameters/:paramId`. Result Entry uses the existing results preview and save endpoints.

`POST /api/v1/formulas/assignments/bulk` accepts up to 20 distinct target mappings. Preview checks references, units and revisions. Saving commits only mapping drafts in one transaction. Each target still goes through configuration approval and cycle validation before clinical use.

Before a production import, back up the target laboratory's formula and parameter configuration collections, review the preview, and record the imported keys. The import accepts definitions and keys, creates unapproved drafts only and skips existing keys. Source IDs, laboratory ownership, approvals and assignments are excluded. To roll back an unused import, delete the corresponding unapproved drafts. For formulas already approved or used, revert through reviewed unassignment or reassignment and archival. Keep historical report snapshots.

Deployment requires a transactional MongoDB replica set. Verify the unique formula and configuration indexes can be built before rollout. Deploy backend and frontend together, then test the workflow in a review laboratory using synthetic inputs.

### Prerequisites
- Node.js v20+ and npm

### Installation
```bash
cd sangam-pathology-backend
npm install
```

### Seed a fresh Sangam database

Set `MONGODB_URI` to the intended Sangam database. Add `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` to the backend `.env` with a unique email and a strong password you choose. Set `SEED_PATHOLOGIST_EMAIL` and `SEED_PATHOLOGIST_PASSWORD` too if you need a pathologist account.

```bash
npm run seed
```

The seeder creates the New Sangam Diagnostic Centre laboratory (code `SD`) and any requested missing accounts. If the laboratory or accounts already exist, seeding keeps their stored details.

### Debug login in Postman

1. Restart the backend after editing `.env`. Send `GET http://localhost:5000/api/v1/health` and check `data.database.status` and `data.database.name`. For a fresh install, use a URI that explicitly names the intended database (for example, `/sangam` before the query string).
2. Send `POST http://localhost:5000/api/v1/auth/login` with `Content-Type: application/json`. Use the account's email because copied databases can contain multiple accounts named `admin`.

   ```json
   {
     "email": "your-sangam-admin@example.com",
     "password": "your-account-password"
   }
   ```

3. A `401` means the email or password did not match an active account. A `400` saying the laboratory does not exist means the password matched, but the account's `laboratoryId` failed to resolve. Open the running backend's database in Atlas or Compass and inspect `users` and `laboratories`. In mongosh on that database, the read-only check is

   ```javascript
   const user = db.users.findOne(
     { email: "your-sangam-admin@example.com" },
     { username: 1, isActive: 1, laboratoryId: 1 }
   );
   if (user) db.laboratories.findOne({ _id: user.laboratoryId }, { name: 1, code: 1 });
   db.laboratories.findOne({ code: "SD" }, { name: 1, code: 1 });
   ```

4. If the reference is missing, check which records use the old ID (for example, `db.tests.countDocuments({ laboratoryId: user.laboratoryId })` and `db.testgroups.countDocuments({ laboratoryId: user.laboratoryId })`). For a missing laboratory with existing data, restore that laboratory from backup with its original `_id`. If the existing `SD` laboratory is the verified owner of those records, review the account and its linked data together before migrating them to that ID. Changing only the user reference leaves catalogue records under the old ID.
5. After login returns `200`, send `GET http://localhost:5000/api/v1/me` with the returned `data.token` as a bearer token and confirm the laboratory name. The [Postman collection](postman/Sangam-Pathology.postman_collection.json) saves the token automatically.

### Generate Swagger Documentation
```bash
npm run swagger
```

### Start Development Server
```bash
npm run dev
```

### Start Production Server
```bash
npm start
```

---

## 11. Testing & Verification

Run the automated integration test suite:

```bash
npm test
```

### Test Suite Coverage:
- ✓ MongoDB Atlas connection pooling & database seeding
- ✓ Health check & uptime statistics
- ✓ OpenAPI 3.0 JSON specification generation
- ✓ JWT authentication (login, invalid password rejection, `/me` profile)
- ✓ Role-based authorization checks
- ✓ Joi request validation & error formatting
- ✓ Doctors directory CRUD & historical referral earnings calculation
- ✓ Catalogue investigations & panel availability
- ✓ Atomic patient registration with test panel selection
- ✓ Observation result entry & out-of-range biological flags
- ✓ Incomplete report finalization rejection
- ✓ Authorized finalization by Pathologist/Administrator
- ✓ Final report immutability enforcement
- ✓ Controlled report reopening with mandatory clinical reason & audit trail
- ✓ Invoice generation & ledger validation
- ✓ Overpayment rejection
- ✓ Real-time dashboard statistics aggregation
- ✓ Financial billing summary aggregation
- ✓ Graceful connection shutdown

**Test Suite Status**: 25/25 Tests Passing.
