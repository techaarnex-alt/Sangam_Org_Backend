const { createHash } = require('node:crypto');
const WriteReservation = require('../models/WriteReservation');
const ApiError = require('../utils/ApiError');

module.exports = async function reserveWrite(req) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return;
  const key = req.get('Idempotency-Key');
  if (!key) return; // Compatibility for clients that do not retry protected writes.
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(key)) throw ApiError.badRequest('Invalid idempotency key.');

  const id = createHash('sha256').update(JSON.stringify([
    req.laboratoryId, req.user._id, req.method, req.originalUrl.split('?')[0], key,
  ])).digest('hex');
  try {
    // A reservation survives disconnects or an ambiguous response. A duplicate
    // must be reconciled against the existing record, never executed again.
    await WriteReservation.create({ _id: id, expiresAt: new Date(Date.now() + 86400000) });
  } catch (error) {
    if (error.code !== 11000) throw error;
    throw ApiError.conflict('This request was already submitted. Check the existing record before trying again.', 'DUPLICATE_REQUEST');
  }
}
