const mongoose = require('mongoose');
const Governorate = require('../models/governorateModel');
const Nurse = require('../models/nurseModel');
const User = require('../models/userModel');
const { BadRequestError, NotFoundError } = require('../errors/appErrors');

const DEFAULT_GOVERNORATES = [{ code: 'fayoum', name: 'الفيوم', isActive: true, sortOrder: 1 }];

// إنشاء المحافظة الافتراضية لو مش موجودة (آمن للتكرار، ولا يعدّل محافظة موجودة)
const ensureDefaultGovernorates = async () => {
  for (const g of DEFAULT_GOVERNORATES) {
    await Governorate.updateOne({ code: g.code }, { $setOnInsert: g }, { upsert: true });
  }
};

const isValidId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));
const sameId = (a, b) => !!a && !!b && String(a) === String(b);

const getGovernorateOrThrow = async (id) => {
  if (!isValidId(id)) throw new BadRequestError('المحافظة غير صالحة');
  const g = await Governorate.findById(id).lean();
  if (!g) throw new NotFoundError('المحافظة غير موجودة');
  return g;
};

// نطاق المحافظة للمريض: لو المريض ما اختارش محافظة (نسخة قديمة من التطبيق) بنرجع null ونكمل بالسلوك القديم.
// لو اختار: المحافظة لازم تكون موجودة ومفعّلة، وعنوان الحجز لازم يكون في نفس المحافظة (من غير تحويل تلقائي).
const resolvePatientScope = async ({ user, address = null }) => {
  if (!user) return null;
  if (!user.governorateId) {
    // مرحلة التحضير: الحساب غير المصنف يشتغل بالسلوك القديم. مرحلة التفعيل: GOVERNORATES_ENFORCED=true بتلزم اختيار محافظة.
    if (process.env.GOVERNORATES_ENFORCED === 'true') throw new BadRequestError('اختار محافظتك أولاً قبل الحجز');
    return null;
  }
  const gov = await Governorate.findById(user.governorateId).lean();
  if (!gov) throw new BadRequestError('محافظتك المختارة غير موجودة، اختار محافظة من جديد');
  if (!gov.isActive) throw new BadRequestError(`الخدمة غير متاحة حاليًا في محافظة ${gov.name}`);
  if (address) {
    // عنوان قديم اتسجل قبل ما المريض يختار محافظته (governorateId فاضي): بنعتبره في محافظة المريض
    // المختارة، زي ما بنعمل لما المريض يضيف عنوان جديد من غير ما يبعت محافظة.
    const addressGovId = address.governorateId || user.governorateId;
    if (!addressGovId) {
      throw new BadRequestError(`حدّد محافظة العنوان (${gov.name}) من تعديل العنوان قبل الحجز`);
    }
    if (!sameId(addressGovId, gov._id)) {
      let other = null;
      try { other = await Governorate.findById(address.governorateId).select('name').lean(); } catch (e) { /* ignore */ }
      throw new BadRequestError(
        `عنوان الحجز في محافظة ${other ? other.name : 'مختلفة'} ومحافظتك المختارة ${gov.name}. غيّر المحافظة أو اختر عنوانًا في ${gov.name}`
      );
    }
  }
  return gov;
};

// عنوان قديم من غير محافظة: بنثبّت عليه محافظة المريض المختارة مرة واحدة عشان البيانات تتصلح
// والحارس يفضل شغال على العنوان اللي بيتغير لمحافظة تانية بالفعل.
const tagUntaggedAddresses = async ({ userId, governorateId, addressId = null }) => {
  if (!userId || !governorateId) return;
  try {
    if (addressId && isValidId(addressId)) {
      await User.updateOne(
        { _id: userId, addresses: { $elemMatch: { _id: addressId, governorateId: null } } },
        { $set: { 'addresses.$.governorateId': governorateId } }
      );
    } else {
      await User.updateOne(
        { _id: userId, 'addresses.governorateId': null },
        { $set: { 'addresses.$[a].governorateId': governorateId } },
        { arrayFilters: [{ 'a.governorateId': null }] }
      );
    }
  } catch (e) { /* مش مانع للحجز */ }
};

// طلب ممرض بعينه: لازم الممرض يكون في محافظة المريض
const assertNurseInGovernorate = (nurse, governorateId) => {
  if (!governorateId) return;
  if (!sameId(nurse.governorateId, governorateId)) {
    throw new BadRequestError('هذا الممرض غير متاح في محافظتك');
  }
};

const countsByGovernorate = async () => {
  const [nurses, patients] = await Promise.all([
    Nurse.aggregate([{ $group: { _id: '$governorateId', c: { $sum: 1 } } }]),
    User.aggregate([{ $match: { role: { $in: ['Patient', 'patient', 'PATIENT'] } } }, { $group: { _id: '$governorateId', c: { $sum: 1 } } }]),
  ]);
  const toMap = (rows) => new Map(rows.map((r) => [String(r._id || 'none'), r.c]));
  return { nurses: toMap(nurses), patients: toMap(patients) };
};

module.exports = {
  ensureDefaultGovernorates, getGovernorateOrThrow, resolvePatientScope, assertNurseInGovernorate, countsByGovernorate, sameId, isValidId, tagUntaggedAddresses,
};
