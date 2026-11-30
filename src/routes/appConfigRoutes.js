const express = require('express');
const flags = require('../config/featureFlags');

const router = express.Router();

// يقرأه التطبيق ولوحة التحكم لإظهار/إخفاء الأقسام (الأطباء، الذكاء الاصطناعي)
router.get('/features', (req, res) => res.json({ success: true, data: flags }));

module.exports = router;
