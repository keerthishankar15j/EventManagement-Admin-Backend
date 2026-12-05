const mongoose = require("mongoose");

const LoginEventRateLimitSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
    },

    count: {
      type: Number,
      required: true,
      min: 1,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    versionKey: false,
  }
);

LoginEventRateLimitSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

module.exports = mongoose.model(
  "LoginEventRateLimit",
  LoginEventRateLimitSchema
);
