
const Groq = require("groq-sdk");
const Interview = require("../models/Interview.js");

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY,
});

const MODEL = "openai/gpt-oss-120b";
const MAX_QUESTIONS = 5;
const MIN_DIFFICULTY = 1;
const MAX_DIFFICULTY = 5;

// --------------------------------------------------
// Helpers
// --------------------------------------------------

const callAI = async (messages) => {
  const response = await groq.chat.completions.create({
    model: MODEL,
    messages,
    temperature: 0.7,
  });

  return response.choices[0].message.content.trim();
};

const normalizeText = (text = "") =>
  text.toLowerCase().replace(/\s+/g, " ").trim();

const clampDifficulty = (level) =>
  Math.max(MIN_DIFFICULTY, Math.min(MAX_DIFFICULTY, level));

const isRateLimitError = (error) =>
  error?.status === 429 ||
  error?.error?.code === "rate_limit_exceeded";

const parseJSON = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    const cleaned = text
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();

    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");

    if (start !== -1 && end !== -1) {
      try {
        return JSON.parse(cleaned.substring(start, end + 1));
      } catch {
        return null;
      }
    }

    return null;
  }
};

const getInterviewContext = (interview) =>
  interview.progression
    .map((item, index) => {
      return `Question ${index + 1}: ${item.question}
Difficulty: ${item.difficulty}
Answer: ${item.skipped ? "SKIPPED" : item.answer}
Score: ${item.answerScore}
Evaluation: ${item.evaluation}`;
    })
    .join("\n\n");

const getFallbackQuestion = (domain, difficulty, askedQuestions) => {
  const templates = {
    1: `What are the fundamental concepts of ${domain}?`,
    2: `Explain an important concept in ${domain} with a practical example.`,
    3: `How would you apply your knowledge of ${domain} to solve a real-world problem?`,
    4: `Describe a challenging problem in ${domain} and explain how you would approach solving it.`,
    5: `How would you design, optimize, and evaluate a complex solution involving ${domain}?`,
  };

  let question = templates[difficulty];

  if (
    askedQuestions.some(
      (q) => normalizeText(q) === normalizeText(question)
    )
  ) {
    question = `What are the common mistakes in ${domain}, and how would you prevent them at difficulty level ${difficulty}?`;
  }

  return question;
};

const getFallbackReport = (interview, averageScore) => {
  const progressionSummary = interview.progression
    .map(
      (item, index) =>
        `Question ${index + 1}: Difficulty ${item.difficulty}/5, Score ${item.answerScore}/100, ${
          item.skipped ? "Skipped" : "Answered"
        }`
    )
    .join("\n");

  return `Interview completed.

Domain: ${interview.domain}
Average score: ${averageScore}/100
Maximum difficulty reached: ${interview.maxDifficultyReached}/5

Progression:
${progressionSummary}

The detailed AI-generated report is temporarily unavailable because the AI service request limit was reached or the service encountered an error.

Your interview results have been saved successfully.`;
};

// --------------------------------------------------
// Start Interview
// --------------------------------------------------

const startInterview = async (req, res) => {
  try {
    const { domain } = req.body;

    if (!domain || !domain.trim()) {
      return res.status(400).json({
        message: "Please provide an interview domain.",
      });
    }

    const cleanDomain = domain.trim();

    let firstQuestion;

    try {
      firstQuestion = await callAI([
        {
          role: "system",
          content: `You are a professional technical interviewer.

Conduct an adaptive interview in the domain: ${cleanDomain}.

Start at difficulty level 1 out of 5.
Ask one clear, relevant interview question.
Do not provide its answer, hints, or explanations.
Return only the question.`,
        },
      ]);
    } catch (error) {
      console.error("Initial AI question failed:", error.message);

      firstQuestion = getFallbackQuestion(cleanDomain, 1, []);
    }

    const interview = await Interview.create({
      userId: req.userId,
      domain: cleanDomain,
      currentDifficulty: 1,
      maxDifficultyReached: 1,
      maxQuestions: MAX_QUESTIONS,
      currentQuestion: firstQuestion,
      messages: [
        {
          role: "ai",
          content: firstQuestion,
        },
      ],
      progression: [
        {
          question: firstQuestion,
          difficulty: 1,
          topic: cleanDomain,
        },
      ],
    });

    return res.status(201).json({
      sessionId: interview._id,
      question: firstQuestion,
      difficulty: 1,
      questionNumber: 1,
      maxQuestions: MAX_QUESTIONS,
    });
  } catch (error) {
    console.error("Start Interview Error:", error);

    return res.status(500).json({
      message: "Unable to start interview.",
    });
  }
};

// --------------------------------------------------
// Submit Answer / Skip Question
// --------------------------------------------------

const submitAnswer = async (req, res) => {
  try {
    const { sessionId, answer = "", skip = false } = req.body;

    if (!sessionId) {
      return res.status(400).json({
        message: "Interview session ID is required.",
      });
    }

    const interview = await Interview.findOne({
      _id: sessionId,
      userId: req.userId,
    });

    if (!interview) {
      return res.status(404).json({
        message: "Interview session not found.",
      });
    }

    if (interview.isComplete) {
      return res.status(400).json({
        message: "This interview has already been completed.",
      });
    }

    const currentProgress =
      interview.progression[interview.progression.length - 1];

    if (!currentProgress || currentProgress.answer !== "") {
      return res.status(400).json({
        message: "No pending question was found.",
      });
    }

    const question = interview.currentQuestion;
    const difficulty = interview.currentDifficulty;

    const isSkipped = skip === true;
    const cleanAnswer =
      typeof answer === "string" ? answer.trim() : "";

    if (!isSkipped && !cleanAnswer) {
      return res.status(400).json({
        message: "Please provide an answer or skip the question.",
      });
    }

    // --------------------------------------------------
    // Detect repeated answers
    // --------------------------------------------------

    const repeatedAnswer =
      !isSkipped &&
      interview.progression.some(
        (item, index) =>
          index !== interview.progression.length - 1 &&
          item.answer &&
          normalizeText(item.answer) === normalizeText(cleanAnswer)
      );

    let evaluation = "";
    let answerScore = 0;
    let topic = interview.domain;
    let provisional = false;

    // --------------------------------------------------
    // Evaluate Answer
    // --------------------------------------------------

    if (isSkipped) {
      evaluation = "Question skipped. No answer was submitted.";
      answerScore = 0;
    } else {
      try {
        const evaluationResponse = await callAI([
          {
            role: "system",
            content: `You are an experienced interview evaluator.

Evaluate the candidate's answer based on:
- Correctness
- Understanding
- Clarity
- Relevance
- Depth appropriate to the question difficulty

Return valid JSON only in this exact format:
{
  "score": 0,
  "feedback": "Short constructive feedback",
  "topic": "Main topic tested"
}

Score must be an integer between 0 and 100.
Feedback should be concise, honest, and helpful.`,
          },
          {
            role: "user",
            content: `Domain: ${interview.domain}
Difficulty: ${difficulty}/5
Question: ${question}
Candidate answer: ${cleanAnswer}

${
  repeatedAnswer
    ? "The candidate has repeated a previous answer. Consider this in the evaluation."
    : ""
}`,
          },
        ]);

        const parsedEvaluation = parseJSON(evaluationResponse);

        if (parsedEvaluation) {
          answerScore = Math.max(
            0,
            Math.min(100, Number(parsedEvaluation.score) || 0)
          );

          evaluation =
            parsedEvaluation.feedback ||
            "Answer evaluated successfully.";

          topic = parsedEvaluation.topic || interview.domain;
        } else {
          evaluation = evaluationResponse;
          answerScore = 50;
        }
      } catch (error) {
        console.error("AI Evaluation Error:", error.message);

        provisional = true;
        answerScore = 50;

        evaluation =
          "AI evaluation unavailable. Your answer has been saved with a provisional score of 50/100. This is not an AI-generated evaluation.";
      }

      // Repeated answers should not be rewarded as new knowledge.
      if (repeatedAnswer) {
        answerScore = Math.min(answerScore, 30);

        evaluation +=
          " Your response closely repeats an earlier answer, so it does not demonstrate new understanding.";
      }
    }

    // --------------------------------------------------
    // Store Answer
    // --------------------------------------------------

    currentProgress.answer = isSkipped ? "" : cleanAnswer;
    currentProgress.skipped = isSkipped;
    currentProgress.answerScore = answerScore;
    currentProgress.evaluation = evaluation;
    currentProgress.topic = topic;

    interview.messages.push({
      role: "user",
      content: isSkipped ? "[Question skipped]" : cleanAnswer,
    });

    interview.messages.push({
      role: "ai",
      content: evaluation,
    });

    interview.questionsAnswered = interview.progression.filter(
      (item) => item.answer !== "" || item.skipped
    ).length;

    // --------------------------------------------------
    // Adaptive Difficulty
    // --------------------------------------------------

    let nextDifficulty = difficulty;

    if (isSkipped || answerScore <= 40) {
      nextDifficulty -= 1;
    } else if (answerScore >= 80) {
      nextDifficulty += 1;
    }

    nextDifficulty = clampDifficulty(nextDifficulty);

    interview.currentDifficulty = nextDifficulty;

    interview.maxDifficultyReached = Math.max(
      interview.maxDifficultyReached,
      nextDifficulty
    );

    // --------------------------------------------------
    // Finish Interview
    // --------------------------------------------------

    if (interview.questionsAnswered >= interview.maxQuestions) {
      const scores = interview.progression.map(
        (item) => item.answerScore
      );

      const averageScore = Math.round(
        scores.reduce((sum, score) => sum + score, 0) /
          scores.length
      );

      const progressionSummary = interview.progression
        .map(
          (item, index) =>
            `Question ${index + 1}: Difficulty ${item.difficulty}/5, Score ${item.answerScore}/100, ${
              item.skipped ? "Skipped" : "Answered"
            }`
        )
        .join("\n");

      let finalReport;

      try {
        finalReport = await callAI([
          {
            role: "system",
            content: `You are an interview coach.
Write a concise but useful final interview report.

Include:
- Overall performance
- Strong areas
- Areas needing improvement
- Difficulty progression
- Practical recommendations for future preparation

Be encouraging but honest. Do not invent performance details.`,
          },
          {
            role: "user",
            content: `Domain: ${interview.domain}
Average score: ${averageScore}/100
Maximum difficulty reached: ${interview.maxDifficultyReached}/5

Interview progression:
${getInterviewContext(interview)}

Progress summary:
${progressionSummary}`,
          },
        ]);
      } catch (error) {
        console.error("Final AI Report Error:", error.message);

        finalReport = getFallbackReport(
          interview,
          averageScore
        );
      }

      interview.score = averageScore;
      interview.feedback = finalReport;
      interview.isComplete = true;

      interview.duration = Math.max(
        1,
        Math.round(
          (Date.now() - new Date(interview.createdAt).getTime()) /
            60000
        )
      );

      await interview.save();

      return res.json({
        feedback: evaluation,
        score: averageScore,
        isComplete: true,
        report: finalReport,
        progression: interview.progression,
        maxDifficultyReached: interview.maxDifficultyReached,
        provisional,
      });
    }

    // --------------------------------------------------
    // Generate Next Contextual Question
    // --------------------------------------------------

    const previousQuestions = interview.progression.map(
      (item) => item.question
    );

    let nextQuestion = "";
    const interviewContext = getInterviewContext(interview);

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const generatedQuestion = await callAI([
          {
            role: "system",
            content: `You are an adaptive professional interviewer.

Domain: ${interview.domain}
Current difficulty: ${nextDifficulty}/5

Adapt the next question to the candidate's previous performance:
- High scores: ask a harder question or a deeper follow-up.
- Low scores: reinforce fundamentals or ask a clearer, simpler question.
- Average scores: continue at a similar level.
- Keep context from earlier questions and answers.
- Ask one question only.
- Do not repeat any previous question.
- Make the question relevant to the interview domain.

Return only the question.`,
          },
          {
            role: "user",
            content: `Interview history:
${interviewContext}

Previous questions to avoid:
${previousQuestions.join("\n")}

Generate the next question.`,
          },
        ]);

        const duplicate = previousQuestions.some(
          (oldQuestion) =>
            normalizeText(oldQuestion) ===
            normalizeText(generatedQuestion)
        );

        if (!duplicate) {
          nextQuestion = generatedQuestion;
          break;
        }
      } catch (error) {
        console.error("Next AI Question Error:", error.message);
        break;
      }
    }

    // --------------------------------------------------
    // Fallback Question
    // --------------------------------------------------

    if (!nextQuestion) {
      nextQuestion = getFallbackQuestion(
        interview.domain,
        nextDifficulty,
        previousQuestions
      );
    }

    interview.currentQuestion = nextQuestion;

    interview.progression.push({
      question: nextQuestion,
      difficulty: nextDifficulty,
      topic: interview.domain,
    });

    interview.messages.push({
      role: "ai",
      content: nextQuestion,
    });

    // Save progress even if AI generation fails.
    await interview.save();

    return res.json({
      feedback: evaluation,
      nextQuestion,
      isComplete: false,
      difficulty: nextDifficulty,
      questionNumber: interview.questionsAnswered + 1,
      maxQuestions: interview.maxQuestions,
      answerScore,
      progression: interview.progression,
      provisional,
    });
  } catch (error) {
    console.error("Submit Answer Error:", error);

    if (isRateLimitError(error)) {
      return res.status(429).json({
        message:
          "Groq AI request limit reached. Please try again after the quota resets.",
      });
    }

    return res.status(500).json({
      message: "Unable to process your answer.",
    });
  }
};

// --------------------------------------------------
// Interview History
// --------------------------------------------------

const getInterviews = async (req, res) => {
  try {
    const interviews = await Interview.find({
      userId: req.userId,
      isComplete: true,
    })
      .select("domain score duration questionsAnswered createdAt")
      .sort({ createdAt: -1 });

    const history = interviews.map((interview) => ({
      id: interview._id,
      topic: interview.domain,
      score: interview.score,
      duration: interview.duration,
      date: interview.createdAt,
    }));

    return res.json({ history });
  } catch (error) {
    console.error("Get Interviews Error:", error);

    return res.status(500).json({
      message: "Unable to retrieve interview history.",
    });
  }
};

// --------------------------------------------------
// Get Interview Details / Report
// --------------------------------------------------

const getInterview = async (req, res) => {
  try {
    const interview = await Interview.findOne({
      _id: req.params.id,
      userId: req.userId,
    });

    if (!interview) {
      return res.status(404).json({
        message: "Interview not found.",
      });
    }

    return res.json({ interview });
  } catch (error) {
    console.error("Get Interview Error:", error);

    return res.status(500).json({
      message: "Unable to retrieve interview details.",
    });
  }
};

module.exports = {
  startInterview,
  submitAnswer,
  getInterviews,
  getInterview,
};
