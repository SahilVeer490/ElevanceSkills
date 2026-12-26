
const Groq = require("groq-sdk");
const pdfjslib = require("pdfjs-dist/legacy/build/pdf.js");
const ResumeAnalysis = require("../models/ResumeAnalysis.js");

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY,
});

const DOMAINS = [
  "JavaScript/Node.js",
  "React",
  "Python",
  "Data Science",
  "DevOps",
  "System Design",
  "Database Design",
  "General",
];

async function extractTextFromPDF(buffer) {
  const uint8Array = new Uint8Array(buffer);
  const loadingTask = pdfjslib.getDocument({ data: uint8Array });
  const pdf = await loadingTask.promise;

  let textContent = "";

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const strings = content.items.map((item) => item.str);

    textContent += strings.join(" ") + "\n";
  }

  return textContent;
}

const analyzeResume = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        error: "No file uploaded",
      });
    }

    let resumeText;

    if (req.file.mimetype === "application/pdf") {
      const parsed = await extractTextFromPDF(req.file.buffer);
      resumeText = parsed || "No text extracted from PDF.";
    } else {
      resumeText = req.file.buffer.toString("utf-8");
    }

    if (!resumeText || resumeText.trim().length < 50) {
      return res.status(400).json({
        error: "Failed to extract text from resume",
      });
    }

    const truncated = resumeText.slice(0, 6000);

    const prompt = `
You are an expert technical recruiter and career coach.
Analyze the following resume and respond ONLY with a valid JSON object. No text outside JSON.

Available interview domains: ${DOMAINS.join(", ")}

Resume text:
"""
${truncated}
"""

Respond with this exact JSON structure:
{
  "summary": "2-3 sentence professional summary of the candidate",
  "experienceLevel": "Junior" | "Mid" | "Senior",
  "skillsDetected": ["skill1", "skill2", "skill3", ...],
  "strengths": ["strength1", "strength2", "strength3"],
  "recommendedDomains": [
    {
      "label": "exact domain name from the available list",
      "reason": "one sentence why this domain fits them",
      "confidence": 85
    }
  ]
}

Rules:
- experienceLevel must be exactly "Junior", "Mid", or "Senior"
- skillsDetected: list up to 12 actual skills found in the resume
- strengths: list 3 specific professional strengths
- recommendedDomains: recommend 3 domains ordered by best fit, confidence is 0-100
- domain label must exactly match one from the available domains list
- confidence scores should be realistic and different for each domain
`.trim();

    const response = await groq.chat.completions.create({
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.7,
    });

    const raw = response.choices[0].message.content || "{}";

    let analysis;

    try {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      analysis = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    } catch {
      return res.status(500).json({
        error: "Failed to parse analysis result",
      });
    }

    if (
      !analysis ||
      !analysis.summary ||
      !analysis.experienceLevel ||
      !Array.isArray(analysis.skillsDetected) ||
      !Array.isArray(analysis.strengths) ||
      !Array.isArray(analysis.recommendedDomains)
    ) {
      return res.status(500).json({
        error: "Invalid resume analysis result",
      });
    }

    if (!["Junior", "Mid", "Senior"].includes(analysis.experienceLevel)) {
      analysis.experienceLevel = "Junior";
    }

    analysis.skillsDetected = analysis.skillsDetected.slice(0, 12);

    analysis.recommendedDomains = analysis.recommendedDomains
      .filter((domain) => DOMAINS.includes(domain.label))
      .slice(0, 3);

    // Save or update the analysis for the logged-in user
    const savedAnalysis = await ResumeAnalysis.findOneAndUpdate(
      { userId: req.userId },
      {
        $set: {
          summary: analysis.summary,
          experienceLevel: analysis.experienceLevel,
          skillsDetected: analysis.skillsDetected,
          strengths: analysis.strengths,
          recommendedDomains: analysis.recommendedDomains,
          updatedAt: new Date(),
        },
      },
      {
        returnDocument: "after",
        upsert: true,
        runValidators: true,
      }
    );

    res.json({
      analysis,
      saved: true,
    });
  } catch (error) {
    console.error("Error analyzing resume:", error);

    res.status(500).json({
      error: "Internal server error",
    });
  }
};

const getSavedResumeAnalysis = async (req, res) => {
    try {
        const savedAnalysis = await ResumeAnalysis.findOne({
            userId: req.userId,
        });

        if (!savedAnalysis) {
            return res.status(404).json({
                message: "No saved resume analysis found. Please analyze your resume first.",
            });
        }

        res.status(200).json({
            analysis: savedAnalysis,
        });
    } catch (error) {
        console.error("Error fetching saved resume analysis:", error);

        res.status(500).json({
            error: "Internal server error",
        });
    }
};

// REPLACE YOUR OLD EXPORT WITH THIS
module.exports = {
    analyzeResume,
    getSavedResumeAnalysis,
};
