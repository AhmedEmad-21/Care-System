const asyncHandler = require('../utils/asyncHandler');
const User = require('../models/userModel');
const { NotFoundError, BadRequestError } = require('../errors/appErrors');
const { normalizeGeoPoint } = require('../utils/geoPoint');
const { getGovernorateOrThrow } = require('../services/governorateService');

const sync = (user) => {
  // العنوان الأساسي يتزامن مع address و location (المستخدم في باقي النظام)
  const p = user.addresses.find((a) => a.isPrimary) || user.addresses[0];
  if (p) {
    p.isPrimary = true;
    user.address = p.text;
    if (p.location && p.location.coordinates) user.location = p.location;
  }
};

const list = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id || req.user._id).select('addresses address location').lean();
  if (!user) throw new NotFoundError('User not found');
  return res.json({ success: true, data: user.addresses || [] });
});

const add = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id || req.user._id);
  if (!user) throw new NotFoundError('User not found');
  const { label, text, location, makePrimary, governorateId } = req.body;
  // لو العنوان اتبعت من غير محافظة (نسخة قديمة) بناخد محافظة المريض المختارة كقيمة افتراضية لنموذج العنوان
  const gov = governorateId ? await getGovernorateOrThrow(governorateId) : null;
  user.addresses.push({
    label: label || 'عنوان',
    text,
    location: location ? normalizeGeoPoint(location, 'location') : null,
    isPrimary: false,
    governorateId: gov ? gov._id : (user.governorateId || null),
  });
  if (makePrimary || user.addresses.length === 1) {
    user.addresses.forEach((a, i) => { a.isPrimary = i === user.addresses.length - 1; });
  }
  sync(user);
  await user.save();
  return res.status(201).json({ success: true, data: user.addresses });
});

const setPrimary = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id || req.user._id);
  if (!user) throw new NotFoundError('User not found');
  const target = user.addresses.id(req.params.id);
  if (!target) throw new NotFoundError('Address not found');
  user.addresses.forEach((a) => { a.isPrimary = String(a._id) === String(target._id); });
  sync(user);
  await user.save();
  return res.json({ success: true, data: user.addresses });
});

const setGovernorate = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id || req.user._id);
  if (!user) throw new NotFoundError('User not found');
  const target = user.addresses.id(req.params.id);
  if (!target) throw new NotFoundError('Address not found');
  const gov = await getGovernorateOrThrow(req.body.governorateId);
  target.governorateId = gov._id;
  await user.save();
  return res.json({ success: true, data: user.addresses });
});

const remove = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id || req.user._id);
  if (!user) throw new NotFoundError('User not found');
  const target = user.addresses.id(req.params.id);
  if (!target) throw new NotFoundError('Address not found');
  if (target.isPrimary && user.addresses.length > 1) throw new BadRequestError('غيّر العنوان الأساسي قبل حذف هذا العنوان');
  target.deleteOne();
  await user.save();
  return res.json({ success: true, data: user.addresses });
});

module.exports = { list, add, setPrimary, setGovernorate, remove };
