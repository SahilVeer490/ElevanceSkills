
const mongoose = require("mongoose");

const ReadinessSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    unique: true,
  },

  candidateType: {
    type: String,
    enum: ["Fresher", "Internship Seeker", "Experienced"],
    default: "Internship Seeker",
  },

  resumeScore: {
    type: Number,
    default: 0,
  },

  interviewScore: {
    type: Number,
    default: 0,
  },

  communicationScore: {
    type: Number,
    default: 0,
  },

  industrySkillScore: {
    type: Number,
    default: 0,
  },

  readinessScore: {
    type: Number,
    default: 0,
  },

  classification: {
    type: String,
    enum: [
      "Placement Ready",
      "Needs Improvement",
      "High Potential Candidate",
    ],
    default: "Needs Improvement",
  },

  weakAreas: [String],
  missingSkills: [String],

  roadmap: [
    {
      technology: String,
      project: String,
      certification: String,
      interviewTopics: [String],
      priority: String,
    },
  ],

  history: [
    {
      readinessScore: Number,
      classification: String,
      date: {
        type: Date,
        default: Date.now,
      },
    },
  ],

  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

module.exports = mongoose.model("Readiness", ReadinessSchema);
