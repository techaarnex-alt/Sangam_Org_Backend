const Bucket = require('../models/AuthRateBucket');

module.exports = class AuthRateStore {
  constructor(namespace) {
    this.namespace = namespace;
  }

  init({ windowMs }) {
    this.windowMs = windowMs;
  }

  window(key) {
    const start = Math.floor(Date.now() / this.windowMs) * this.windowMs;
    return {
      id: this.namespace + ':' + start + ':' + key,
      resetTime: new Date(start + this.windowMs),
    };
  }

  async increment(key) {
    const { id, resetTime } = this.window(key);
    const update = { $inc: { hits: 1 }, $setOnInsert: { expiresAt: resetTime } };
    const query = (upsert) => Bucket.collection.findOneAndUpdate(
      { _id: id }, update, { upsert, returnDocument: 'after' }
    );
    let record;
    try { record = await query(true); } catch (error) {
      if (error.code !== 11000) throw error;
      record = await query(false);
    }
    return { totalHits: record.hits, resetTime };
  }

  async decrement(key) {
    const { id } = this.window(key);
    await Bucket.collection.updateOne({ _id: id, hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key) {
    await Bucket.collection.deleteOne({ _id: this.window(key).id });
  }
};
