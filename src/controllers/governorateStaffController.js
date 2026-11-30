const mongoose = require('mongoose');
const asyncHandler = require('../utils/asyncHandler');
const Governorate = require('../models/governorateModel');
const Nurse = require('../models/nurseModel');
const User = require('../models/userModel');
const NursingBooking = require('../models/nursingBookingModel');
const { logAuditEvent } = require('../services/auditLogService');
const { BadRequestError, NotFoundError } = require('../errors/appErrors');
const { getGovernorateOrThrow, countsByGovernorate } = require('../services/governorateService');

const actor = (req) => ({ actorId: req.user.id || req.user._id, actorRole: req.user.role });
const asObjectIds = (arr) => (arr || []).filter((i) => mongoose.Types.ObjectId.isValid(String(i))).map((i) => new mongoose.Types.ObjectId(String(i)));

const list = asyncHandler(async (req, res) => {
  const [govs, counts] = await Promise.all([Governorate.find({}).sort({ sortOrder: 1, name: 1 }).lean(), countsByGovernorate()]);
  const data = govs.map((g) => ({
    ...g,
    nursesCount: counts.nurses.get(String(g._id)) || 0,
    patientsCount: counts.patients.get(String(g._id)) || 0,
  }));
  return res.json({
    success: true,
    data,
    unassigned: { nurses: counts.nurses.get('none') || 0, patients: counts.patients.get('none') || 0 },
  });
});

const create = asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw new BadRequestError('اسم المحافظة مطلوب');
  if (await Governorate.findOne({ name })) throw new BadRequestError('المحافظة موجودة بالفعل');
  const code = (req.body.code ? String(req.body.code) : `gov-${Date.now().toString(36)}`).trim().toLowerCase();
  if (await Governorate.findOne({ code })) throw new BadRequestError('كود المحافظة مستخدم بالفعل');
  const last = await Governorate.findOne({}).sort({ sortOrder: -1 }).lean();
  const gov = await Governorate.create({ code, name, isActive: req.body.isActive !== false, sortOrder: (last ? last.sortOrder : 0) + 1 });
  await logAuditEvent({ ...actor(req), action: 'CREATE_GOVERNORATE', entityId: gov._id, entityType: 'Governorate', meta: { name, isActive: gov.isActive } });
  return res.status(201).json({ success: true, data: gov });
});

// تفعيل/إيقاف أو تغيير الاسم. الإيقاف بيمنع الطلبات الجديدة بس، والطلبات القديمة بتكمل.
const update = asyncHandler(async (req, res) => {
  const gov = await Governorate.findById(req.params.id);
  if (!gov) throw new NotFoundError('المحافظة غير موجودة');
  const changes = {};
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();
    if (!name) throw new BadRequestError('اسم المحافظة مطلوب');
    const dup = await Governorate.findOne({ name, _id: { $ne: gov._id } });
    if (dup) throw new BadRequestError('المحافظة موجودة بالفعل');
    gov.name = name; changes.name = name;
  }
  if (req.body.isActive !== undefined) { gov.isActive = !!req.body.isActive; changes.isActive = gov.isActive; }
  await gov.save();
  await logAuditEvent({ ...actor(req), action: 'UPDATE_GOVERNORATE', entityId: gov._id, entityType: 'Governorate', meta: changes });
  return res.json({ success: true, data: gov });
});

// مراجعة البيانات القديمة: ممرضين ومرضى من غير محافظة (مفيش افتراض تلقائي)
const review = asyncHandler(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 200);
  const [nurses, patients, nursesTotal, patientsTotal] = await Promise.all([
    Nurse.find({ governorateId: null }).select('name phoneNumber address location isAvailable').sort({ createdAt: -1 }).limit(limit).lean(),
    User.find({ role: 'Patient', governorateId: null }).select('name phoneNumber address addresses.text addresses.governorateId').sort({ createdAt: -1 }).limit(limit).lean(),
    Nurse.countDocuments({ governorateId: null }),
    User.countDocuments({ role: 'Patient', governorateId: null }),
  ]);
  return res.json({ success: true, data: { nurses, patients, nursesTotal, patientsTotal } });
});

// تعيين محافظة صريح من الأدمن لممرضين/مرضى محددين (مفيش ترحيل تلقائي)
const assign = asyncHandler(async (req, res) => {
  const gov = await getGovernorateOrThrow(req.body.governorateId);
  const nurseIds = asObjectIds(req.body.nurseIds);
  const patientIds = asObjectIds(req.body.patientIds);
  if (!nurseIds.length && !patientIds.length) throw new BadRequestError('حدد ممرضين أو مرضى');
  const nr = nurseIds.length ? await Nurse.updateMany({ _id: { $in: nurseIds } }, { governorateId: gov._id }) : { modifiedCount: 0 };
  // المرضى: بنحدّد محافظة الحساب وعناوينه المحفوظة اللي من غير محافظة
  let pr = { modifiedCount: 0 };
  if (patientIds.length) {
    pr = await User.updateMany({ _id: { $in: patientIds }, role: 'Patient' }, { governorateId: gov._id });
    await User.updateMany({ _id: { $in: patientIds }, role: 'Patient' }, { $set: { 'addresses.$[a].governorateId': gov._id } }, { arrayFilters: [{ 'a.governorateId': null }] });
  }
  await logAuditEvent({ ...actor(req), action: 'ASSIGN_GOVERNORATE', entityId: gov._id, entityType: 'Governorate', meta: { nurses: nr.modifiedCount, patients: pr.modifiedCount } });
  return res.json({ success: true, data: { nurses: nr.modifiedCount, patients: pr.modifiedCount } });
});

module.exports = { list, create, update, review, assign };
