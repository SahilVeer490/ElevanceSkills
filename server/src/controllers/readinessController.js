
const Interview = require("../models/Interview.js");
const Readiness = require("../models/Readiness.js");
const ResumeAnalysis = require("../models/ResumeAnalysis.js");
const readinessConfig = require("../config/readinessConfig.js");

// Keep every score between 0 and 100
const clampScore = (score) =>
  Math.max(0, Math.min(100, Math.round(score)));

// Calculate average safely
const average = (scores) => {
  if (!scores.length) return 0;

  return scores.reduce((sum, score) => sum + score, 0) /
    scores.length;
};

// Normalize skill/domain names
const normalize = (value) =>
  String(value || "").trim().toLowerCase();

// Generate readiness report
const generateReadiness = async (req, res) => {
  try {
    const userId = req.userId;

    // 1. Fetch completed interviews
    const interviews = await Interview.find({
      userId,
      isComplete: true,
    }).sort({ createdAt: -1 });

    if (!interviews.length) {
      return res.status(400).json({
        message: "Complete at least one interview to generate readiness.",
      });
    }

    // 2. Fetch latest saved resume analysis
    const resumeAnalysis = await ResumeAnalysis.findOne({
      userId,
    });

    // 3. Calculate interview performance score
    const interviewScore = clampScore(
      average(
        interviews.map((interview) =>
          Number(interview.score) || 0
        )
      )
    );

    // 4. Collect valid interview answers
    const validAnswers = [];
    const topicScores = {};
    let totalQuestions = 0;
    let skippedQuestions = 0;

    interviews.forEach((interview) => {
      (interview.progression || []).forEach((item) => {
        totalQuestions++;

        if (item.skipped) {
          skippedQuestions++;
          return;
        }

        if (!item.answer || !item.answer.trim()) {
          return;
        }

        const answerScore = clampScore(
          Number(item.answerScore) || 0
        );

        const topic =
          item.topic ||
          interview.domain ||
          "General";

        validAnswers.push({
          answer: item.answer,
          evaluation: item.evaluation || "",
          score: answerScore,
          topic,
        });

        if (!topicScores[topic]) {
          topicScores[topic] = [];
        }

        topicScores[topic].push(answerScore);
      });
    });

    // 5. Identify weak technical topics
    const weakAreas = Object.entries(topicScores)
      .map(([topic, scores]) => ({
        topic,
        average: average(scores),
      }))
      .filter((item) => item.average < 60)
      .map((item) => item.topic);

    // 6. Calculate resume score
    let resumeScore = 0;

    if (resumeAnalysis) {
      const skillsCount =
        resumeAnalysis.skillsDetected?.length || 0;

      const strengthsCount =
        resumeAnalysis.strengths?.length || 0;

      const domainsCount =
        resumeAnalysis.recommendedDomains?.length || 0;

      const hasSummary =
        Boolean(resumeAnalysis.summary?.trim());

      const hasExperienceLevel =
        Boolean(resumeAnalysis.experienceLevel);

      resumeScore = clampScore(
        skillsCount * 5 +
          strengthsCount * 5 +
          domainsCount * 5 +
          (hasSummary ? 20 : 0) +
          (hasExperienceLevel ? 10 : 0)
      );
    }

    // 7. Communication score estimate
    // This is a written-answer completeness estimate,
    // NOT an actual fluency, grammar, or speaking score.
    const communicationScores = validAnswers.map(
      ({ answer }) => {
        const wordCount = answer.trim().split(/\s+/).length;

        let score;

        if (wordCount < 5) {
          score = 20;
        } else if (wordCount < 15) {
          score = 40 + (wordCount - 5) * 4;
        } else if (wordCount <= 80) {
          score = 80;
        } else if (wordCount <= 120) {
          score = 90;
        } else {
          score = 85;
        }

        return score;
      }
    );

    let communicationScore = clampScore(
      average(communicationScores)
    );

    // Apply a penalty for unanswered/skipped questions
    if (totalQuestions > 0) {
      const skipRate = skippedQuestions / totalQuestions;

      communicationScore = clampScore(
        communicationScore - skipRate * 20
      );
    }

    // 8. Industry skills score
    // Based on actual evaluated technical interview answers
    const industrySkillScore = clampScore(
      average(validAnswers.map((answer) => answer.score))
    );

    // 9. Identify missing skills/domains
    const missingSkills = [];

    if (resumeAnalysis) {
      const resumeSkills = (
        resumeAnalysis.skillsDetected || []
      ).map(normalize);

      const interviewDomains = [
        ...new Set(
          interviews
            .map((interview) => interview.domain)
            .filter(Boolean)
        ),
      ];

      interviewDomains.forEach((domain) => {
        const normalizedDomain = normalize(domain);

        const found = resumeSkills.some(
          (skill) =>
            skill.includes(normalizedDomain) ||
            normalizedDomain.includes(skill)
        );

        if (!found) {
          missingSkills.push(domain);
        }
      });
    } else {
      missingSkills.push(
        "Upload and analyze your resume"
      );
    }

    const uniqueMissingSkills = [
      ...new Set(missingSkills),
    ];

    // 10. Generate personalized learning roadmap
    const roadmap = [];

    weakAreas.forEach((topic) => {
      roadmap.push({
        technology: topic,
        project: `Build a practical project demonstrating ${topic}`,
        certification: `Study and validate your knowledge of ${topic}`,
        interviewTopics: [topic],
        priority: "High",
      });
    });

    uniqueMissingSkills.forEach((skill) => {
      roadmap.push({
        technology: skill,
        project: `Create a beginner project using ${skill}`,
        certification: `Learn the fundamentals of ${skill}`,
        interviewTopics: [skill],
        priority: "Medium",
      });
    });

    // 11. Calculate weighted readiness score
    const weights = readinessConfig.weights;

    const readinessScore = clampScore(
      (
        resumeScore * weights.resume +
        interviewScore * weights.interview +
        communicationScore * weights.communication +
        industrySkillScore * weights.industrySkills
      ) / 100
    );

    // 12. Candidate classification
    let classification;

    if (
      readinessScore >=
      readinessConfig.thresholds.placementReady
    ) {
      classification =
        readinessConfig.classification.placementReady;
    } else if (
      readinessScore >=
      readinessConfig.thresholds.highPotential
    ) {
      classification =
        readinessConfig.classification.highPotential;
    } else {
      classification =
        readinessConfig.classification.needsImprovement;
    }

    // 13. Save report and history
    let readiness = await Readiness.findOne({
      userId,
    });

    const historyEntry = {
      readinessScore,
      classification,
      date: new Date(),
    };

    if (!readiness) {
      readiness = new Readiness({
        userId,
        history: [historyEntry],
      });
    } else {
      readiness.history.push(historyEntry);
    }

    readiness.resumeScore = resumeScore;
    readiness.interviewScore = interviewScore;
    readiness.communicationScore = communicationScore;
    readiness.industrySkillScore = industrySkillScore;
    readiness.readinessScore = readinessScore;
    readiness.classification = classification;
    readiness.weakAreas = weakAreas;
    readiness.missingSkills = uniqueMissingSkills;
    readiness.roadmap = roadmap;
    readiness.updatedAt = new Date();

    await readiness.save();

    // 14. Return report
    return res.json({
      message: "Placement readiness generated successfully.",
      readiness: {
        readinessScore,
        classification,
        resumeScore,
        interviewScore,
        communicationScore,
        industrySkillScore,
        weakAreas,
        missingSkills: uniqueMissingSkills,
        roadmap,
        history: readiness.history,
      },
    });
  } catch (error) {
    console.error("Readiness Generation Error:", error);

    return res.status(500).json({
      message: "Unable to generate placement readiness.",
    });
  }
};

// Retrieve saved report
const getReadiness = async (req, res) => {
  try {
    const readiness = await Readiness.findOne({
      userId: req.userId,
    });

    if (!readiness) {
      return res.status(404).json({
        message: "Readiness report not found.",
      });
    }

    return res.json({ readiness });
  } catch (error) {
    console.error("Get Readiness Error:", error);

    return res.status(500).json({
      message: "Unable to retrieve readiness report.",
    });
  }
};

module.exports = {
  generateReadiness,
  getReadiness,
};
