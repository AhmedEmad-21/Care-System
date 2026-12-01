const express = require('express');
const rateLimit = require('express-rate-limit');
const asyncHandler = require('../utils/asyncHandler');
const svc = require('../services/nurseApplicationService');

const router = express.Router();

// في الاختبارات بس: عنوان IP صناعي لكل طلب عشان نختبر الحد من غير ما الطلبات تأثر على بعض
const keyGenerator = (req) => (process.env.NODE_ENV === 'test' && req.headers['x-test-ip']) || req.ip;
const msg = { success: false, message: 'محاولات كتير، جرب بعد شوية' };
// 5 طلبات في الساعة لكل IP + 3 في الدقيقة (مفعّل في كل البيئات)
const hourly = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, keyGenerator, standardHeaders: true, legacyHeaders: false, message: msg });
const burst = rateLimit({ windowMs: 60 * 1000, max: 3, keyGenerator, standardHeaders: true, legacyHeaders: false, message: msg });

router.post('/', burst, hourly, express.json({ limit: '8kb' }), asyncHandler(async (req, res) => {
  await svc.submit(req.body);
  return res.status(201).json({ status: 'success', message: 'تم استلام طلبك، هنتواصل معاك قريبًا' });
}));

module.exports = router;
