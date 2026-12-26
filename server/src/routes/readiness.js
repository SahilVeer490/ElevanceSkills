
const express = require("express");
const {
  generateReadiness,
  getReadiness,
} = require("../controllers/readinessController.js");
const { protect } = require("../middleware/auth.js");

const router = express.Router();

router.use(protect);

router.post("/generate", generateReadiness);
router.get("/", getReadiness);

module.exports = router;
