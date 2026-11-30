const express = require('express');
const authMW = require('../middlewares/authMW');
const checkRoleMW = require('../middlewares/checkRoleMW');
const asyncHandler = require('../utils/asyncHandler');
const PopupBanner = require('../models/popupBannerModel');
const {
  getFeatureFlags, setFeatureFlags, getPricing, setPricing,
  getNursingSettings, setNursingSettings,
} = require('../services/appSettingsService');

const router = express.Router();

// يقرأه التطبيق ولوحة التحكم لإظهار/إخفاء الأقسام (الأطباء، الذكاء الاصطناعي)
router.get('/features', asyncHandler(async (req, res) => {
  const flags = await getFeatureFlags();
  return res.json({ success: true, data: flags });
}));

// تعديل أعلام الميزات من اللوحة (STAFF/ADMIN)
router.patch('/features', authMW, checkRoleMW('STAFF', 'ADMIN'), asyncHandler(async (req, res) => {
  const flags = await setFeatureFlags(req.body || {});
  return res.json({ success: true, data: flags });
}));

// الإعلانات المنبثقة النشطة دلوقتي (يقرأها التطبيق)
router.get('/popups', asyncHandler(async (req, res) => {
  const now = new Date();
  const popups = await PopupBanner.find({
    isActive: true,
    $and: [
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
    ],
  }).sort({ sortOrder: 1, createdAt: -1 }).lean();
  return res.json({ success: true, data: popups });
}));

router.get('/pricing', asyncHandler(async (req, res) => {
  const pricing = await getPricing();
  return res.json({ success: true, data: pricing });
}));

router.patch('/pricing', authMW, checkRoleMW('STAFF', 'ADMIN'), asyncHandler(async (req, res) => {
  const pricing = await setPricing(req.body || {});
  return res.json({ success: true, data: pricing });
}));

// إعدادات التمريض: مدة قبول الممرض للطلب وإعادة التعيين التلقائي
router.get('/nursing-settings', asyncHandler(async (req, res) => {
  const settings = await getNursingSettings();
  return res.json({ success: true, data: settings });
}));

router.patch('/nursing-settings', authMW, checkRoleMW('STAFF', 'ADMIN'), asyncHandler(async (req, res) => {
  const settings = await setNursingSettings(req.body || {});
  return res.json({ success: true, data: settings });
}));

module.exports = router;
