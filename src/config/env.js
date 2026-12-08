const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const boundedInt = (name, fallback, min, max) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(name + ' is outside its allowed range');
  return value;
};

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT, 10) || 5000,
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/sangam',
  JWT_SECRET: process.env.JWT_SECRET || 'sangam_fallback_secret_key_change_in_production',
  SESSION_REFRESH_DAYS: boundedInt('SESSION_REFRESH_DAYS', 7, 1, 7),
  SESSION_IDLE_MINUTES: boundedInt('SESSION_IDLE_MINUTES', 20, 15, 30),
  SESSION_COOKIE_SECURE: process.env.SESSION_COOKIE_SECURE === 'true',
  SESSION_COOKIE_SAME_SITE: (process.env.SESSION_COOKIE_SAME_SITE || 'lax').toLowerCase(),
  TRUST_PROXY_HOPS: boundedInt('TRUST_PROXY_HOPS', 0, 0, 5),
  CLIENT_URL: process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',').map((url) => url.trim()).filter(Boolean) : ['http://localhost:5173', 'http://localhost:3000'],
  EMAILJS_SERVICE_ID: process.env.EMAILJS_SERVICE_ID || '',
  EMAILJS_TEMPLATE_ID: process.env.EMAILJS_TEMPLATE_ID || '',
  EMAILJS_PUBLIC_KEY: process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID || '',
  EMAILJS_PRIVATE_KEY: process.env.EMAILJS_PRIVATE_KEY || process.env.EMAILJS_ACCESS_TOKEN || '',
};

if (env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32)) {
  throw new Error('JWT_SECRET must be at least 32 bytes in production');
}
if (!['lax', 'strict', 'none'].includes(env.SESSION_COOKIE_SAME_SITE) ||
    (env.SESSION_COOKIE_SAME_SITE === 'none' && env.NODE_ENV !== 'production' && !env.SESSION_COOKIE_SECURE)) {
  throw new Error('Invalid session SameSite policy. SameSite=None requires a secure cookie.');
}
if (env.NODE_ENV === 'production' && env.CLIENT_URL.some((origin) => !origin.startsWith('https://'))) {
  throw new Error('CLIENT_URL must contain explicit HTTPS origins in production');
}

module.exports = env;
