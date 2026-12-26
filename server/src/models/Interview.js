
const mongoose = require("mongoose");

const MessageSchema = new mongoose.Schema({
  role: {
    type: String,
    enum: ["ai", "user"],
    required: true,
  },
  content: {
    type: String,
    required: true,
  },
  timestamp: {
    type: Date,
    default: Date.now,
  },
});

const ProgressSchema = new mongoose.Schema({
  question: {
    type: String,
    required: true,
  },
  answer: {
    type: String,
    default: "",
  },
  difficulty: {
    type: Number,
    min: 1,
    max: 5,
    default: 1,
  },
  evaluation: {
    type: String,
    default: "",
  },
  answerScore: {
    type: Number,
    min: 0,
    max: 100,
    default: 0,
  },
  skipped: {
    type: Boolean,
    default: false,
  },
  topic: {
    type: String,
    default: "",
  },
});

const InterviewSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },

  domain: {
    type: String,
    required: true,
  },

  score: {
    type: Number,
    default: 0,
  },

  duration: {
    type: Number,
    default: 0,
  },

  questionsAnswered: {
    type: Number,
    default: 0,
  },

  messages: [MessageSchema],

  feedback: {
    type: String,
    default: "",
  },

  isComplete: {
    type: Boolean,
    default: false,
  },

  // Adaptive interview state
  currentDifficulty: {
    type: Number,
    min: 1,
    max: 5,
    default: 1,
  },

  maxDifficultyReached: {
    type: Number,
    min: 1,
    max: 5,
    default: 1,
  },

  maxQuestions: {
    type: Number,
    default: 5,
  },

  currentQuestion: {
    type: String,
    default: "",
  },

  progression: [ProgressSchema],

  createdAt: {
    type: Date,
    default: Date.now,
  },
});

module.exports = mongoose.model("Interview", InterviewSchema);
