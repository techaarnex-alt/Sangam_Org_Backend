const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  _id: String,
  hits: Number,
  expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model('AuthRateBucket', schema);
