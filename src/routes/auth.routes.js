const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { authenticate, optionalAuth } = require('../middlewares/auth');
const { rateLimit } = require('express-rate-limit');
const { csrf } = require('../middlewares/sessionCookies');
const env = require('../config/env');
const AuthRateStore = require('../middlewares/authRateStore');

const limit = (max, namespace) => rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: max,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  ...(env.NODE_ENV === 'production' ? { store: new AuthRateStore(namespace) } : {}),
  message: { success: false, message: 'Too many authentication attempts.', error: { code: 'RATE_LIMIT_EXCEEDED' } },
});
const credentialLimit = limit(30, 'credentials');
const sessionLimit = limit(180, 'session');
const validateRequest = require('../middlewares/validate');
const {
  loginSchema,
  forgetPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
} = require('../validators/auth.validator');

/**
 * @openapi
 * /api/v1/auth/login:
 *   post:
 *     summary: User login
 *     description: Authenticate laboratory staff and receive JWT access token.
 *     tags:
 *       - Authentication
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LoginRequest'
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardErrorResponse'
 */
router.post('/login', csrf, credentialLimit, validateRequest(loginSchema), authController.login);

/**
 * @openapi
 * /api/v1/auth/logout:
 *   post:
 *     summary: User logout
 *     description: Revoke the active session and clear the refresh cookie.
 *     tags:
 *       - Authentication
 *     responses:
 *       200:
 *         description: Logout successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 */
router.post('/refresh', csrf, sessionLimit, authController.refresh);
router.post('/activity', csrf, authenticate, authController.activity);
router.post('/logout', csrf, sessionLimit, optionalAuth, authController.logout);

/**
 * @openapi
 * /api/v1/auth/forget-password:
 *   post:
 *     summary: Request password reset OTP
 *     description: Generates a 6-digit OTP, stores its expiration (10 mins), and sends an email via EmailJS.
 *     tags:
 *       - Authentication
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ForgetPasswordRequest'
 *     responses:
 *       200:
 *         description: OTP generated and sent
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       404:
 *         description: Account not found
 */
router.post('/forget-password', credentialLimit, validateRequest(forgetPasswordSchema), authController.forgetPassword);
router.post('/forgot-password', credentialLimit, validateRequest(forgetPasswordSchema), authController.forgetPassword);

/**
 * @openapi
 * /api/v1/auth/password-reset:
 *   post:
 *     summary: Reset password with OTP
 *     description: Validates the 6-digit OTP and resets the user password.
 *     tags:
 *       - Authentication
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ResetPasswordRequest'
 *     responses:
 *       200:
 *         description: Password reset successful
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       400:
 *         description: Invalid or expired OTP
 */
router.post('/password-reset', credentialLimit, validateRequest(resetPasswordSchema), authController.resetPassword);
router.post('/reset-password', credentialLimit, validateRequest(resetPasswordSchema), authController.resetPassword);
router.post('/change-password', credentialLimit, validateRequest(resetPasswordSchema), authController.resetPassword);

/**
 * @openapi
 * /api/v1/me:
 *   get:
 *     summary: Get current authenticated user profile
 *     description: Retrieve current user identity, role, and laboratory context.
 *     tags:
 *       - Authentication
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: User profile retrieved
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       401:
 *         description: Unauthorized
 */
router.get('/me', authenticate, authController.getMe);

/**
 * @openapi
 * /api/v1/auth/profile:
 *   put:
 *     summary: Update authenticated user profile
 *     description: Update name, username, email, phone number, address, and authorised signatory. Requires valid token.
 *     tags:
 *       - Authentication
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, example: 'Super Administrator' }
 *               fullName: { type: string, example: 'Super Administrator' }
 *               username: { type: string, example: 'admin' }
 *               email: { type: string, example: 'admin@example.com' }
 *               phone: { type: string, example: '0522-3189685, 9452679795' }
 *               phones: { type: array, items: { type: string } }
 *               phoneNumber: { type: string }
 *               address: { type: string, example: 'Shop No. 17, City Trade Centre' }
 *               authorisedSignatory: { type: string, example: 'Dr. Abha Mishra, MBBS, MD, PATH' }
 *     responses:
 *       200:
 *         description: User profile updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StandardSuccessResponse'
 *       400:
 *         description: Validation error or username already taken
 *       401:
 *         description: Unauthorized - token missing or invalid
 */
router.put('/profile', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);
router.patch('/profile', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);
router.put('/me', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);
router.patch('/me', authenticate, validateRequest(updateProfileSchema), authController.updateProfile);

module.exports = router;
