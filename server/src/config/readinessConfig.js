
const readinessConfig = {
  weights: {
    resume: 25,
    interview: 40,
    communication: 20,
    industrySkills: 15,
  },

  thresholds: {
    placementReady: 80,
    highPotential: 60,
  },

  classification: {
    placementReady: "Placement Ready",
    highPotential: "High Potential Candidate",
    needsImprovement: "Needs Improvement",
  },
};

module.exports = readinessConfig;
