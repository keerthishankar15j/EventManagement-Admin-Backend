const mongoose = require("mongoose");

const SuspiciousUserModelSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: "suspicious-user-isolation-forest",
    },
    name: {
      type: String,
      required: true,
      enum: ["Isolation Forest"],
    },
    version: {
      type: String,
      required: true,
      maxlength: 32,
    },
    forestFormatVersion: {
      type: Number,
      required: true,
      min: 1,
    },
    featureNames: {
      type: [String],
      required: true,
    },
    trees: {
      type: [mongoose.Schema.Types.Mixed],
      required: true,
    },
    sampleSize: {
      type: Number,
      required: true,
      min: 2,
    },
    featureMedians: {
      type: [Number],
      required: true,
    },
    thresholds: {
      suspicious: {
        type: Number,
        required: true,
        min: 0,
        max: 1,
      },
      high: {
        type: Number,
        required: true,
        min: 0,
        max: 1,
      },
    },
    trainingProfileCount: {
      type: Number,
      required: true,
      min: 2,
    },
    calibrationProfileCount: {
      type: Number,
      required: true,
      min: 1,
    },
    trainingEventCount: {
      type: Number,
      required: true,
      min: 1,
    },
    trainedAt: {
      type: Date,
      required: true,
    },
    trainingRangeStart: Date,
    trainingRangeEnd: Date,
  },
  {
    timestamps: true,
    collection: "suspicious_user_models",
  }
);

module.exports = mongoose.model(
  "SuspiciousUserModel",
  SuspiciousUserModelSchema
);
