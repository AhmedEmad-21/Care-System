const express = require('express');
const authMW = require('../middlewares/authMW');
const validateAjvMW = require('../middlewares/validateAjvMW');
const asyncHandler = require('../utils/asyncHandler');
const Governorate = require('../models/governorateModel');
const User = require('../models/userModel');
const { getGovernorateOrThrow } = require('../services/governorateService');
const { BadRequestError } = require('../errors/appErrors');

const router = express.Router();
const fmt = (g) => ({ id: String(g._id), code: g.code, name: g.name, isActive: g.isActive });

// المحافظات المفعّلة (للمريض عند الاختيار)
router.get('/', asyncHandler(async (req, res) => {
  const list = await Governorate.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean();
  return res.json({ success: true, data: list.map(fmt) });
}));

// محافظة المريض الحالية
router.get('/me', authMW, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id || req.user._id).select('governorateId').lean();
  const gov = user && user.governorateId ? await Governorate.findById(user.governorateId).lean() : null;
  return res.json({ success: true, data: { governorate: gov ? fmt(gov) : null } });
}));

// المريض يختار/يغيّر محافظته. لا يغيّر محافظة الطلبات القديمة.
router.put('/me', authMW, validateAjvMW({ type: 'object', additionalProperties: false, required: ['governorateId'], properties: { governorateId: { type: 'string', minLength: 1 } } }), asyncHandler(async (req, res) => {
  const gov = await getGovernorateOrThrow(req.body.governorateId);
  if (!gov.isActive) throw new BadRequestError(`الخدمة غير متاحة حاليًا في محافظة ${gov.name}`);
  await User.updateOne({ _id: req.user.id || req.user._id }, { governorateId: gov._id });
  return res.json({ success: true, data: { governorate: fmt(gov) } });
}));

module.exports = router;
