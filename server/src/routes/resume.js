
const express = require("express");
const { protect } = require("../middleware/auth.js");
const multer = require("multer");

const {
    analyzeResume,
    getSavedResumeAnalysis,
} = require("../controllers/resumecontroller.js");

const router = express.Router();

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB limit
    },
    fileFilter: (req, file, cb) => {
        const allowedTypes = [
            "application/pdf",
            "text/plain",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ];

        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error("Invalid file type"), false);
        }
    },
});

// Analyze and save resume
router.post(
    "/analyze",
    protect,
    upload.single("resume"),
    analyzeResume
);

// Fetch saved resume analysis
router.get(
    "/saved",
    protect,
    getSavedResumeAnalysis
);

module.exports = router;
