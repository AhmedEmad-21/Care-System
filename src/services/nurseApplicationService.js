const NurseApplication = require('../models/nurseApplicationModel');
const { BadRequestError, NotFoundError } = require('../errors/appErrors');
const mongoose = require('mongoose');
const { logAuditEvent } = require('./auditLogService');

const GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'القليوبية', 'الشرقية', 'الدقهلية', 'البحيرة', 'المنوفية', 'الغربية',
  'كفر الشيخ', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس', 'شمال سيناء', 'جنوب سيناء', 'الفيوم', 'بني سويف',
  'المنيا', 'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر', 'الوادي الجديد', 'مطروح',
];
const QUALIFICATIONS = ['diploma', 'technical_institute', 'bachelor', 'postgraduate', 'other'];
const ALLOWED_KEYS = new Set(['fullName', 'governorate', 'phone', 'qualification', 'college', 'graduationYear',
  'experienceYears', 'syndicateNumber', 'notes', 'consent', 'website', 'elapsedMs']);
const MIN_FILL_MS = 2000;

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toLatinDigits = (s) => String(s).replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
// يشيل الحروف الخفية والتحكم ويوحّد المسافات
const clean = (s) => String(s).replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

const normalizePhone = (raw) => {
  let p = toLatinDigits(clean(raw)).replace(/[\s\-()]/g, '');
  if (p.startsWith('+20')) p = '0' + p.slice(3);
  else if (p.startsWith('0020')) p = '0' + p.slice(4);
  else if (/^20\d{10}$/.test(p)) p = '0' + p.slice(2);
  return /^01[0125]\d{8}$/.test(p) ? p : null;
};

const str = (v, name, min, max, { optional = false } = {}) => {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw new BadRequestError(`${name} مطلوب`);
  }
  if (typeof v !== 'string') throw new BadRequestError(`${name} غير صحيح`);
  const c = clean(v);
  if (/[<>{}$\\]/.test(c)) throw new BadRequestError(`${name} يحتوي على رموز غير مسموحة`);
  if (c.length < min || c.length > max) throw new BadRequestError(`${name} لازم يكون من ${min} إلى ${max} حرف`);
  return c;
};

const int = (v, name, min, max) => {
  const n = typeof v === 'string' && /^\d{1,4}$/.test(toLatinDigits(v.trim())) ? Number(toLatinDigits(v.trim())) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestError(`${name} غير صحيح`);
  return n;
};

// يرجع null لو الطلب سبام نتجاهله بصمت (نفس رد النجاح)
const validate = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestError('بيانات غير صحيحة');
  for (const k of Object.keys(body)) if (!ALLOWED_KEYS.has(k)) throw new BadRequestError('بيانات غير صحيحة');
  if (body.website) return null; // honeypot
  if (Number(body.elapsedMs) < MIN_FILL_MS) return null; // أسرع من إنسان
  const nowYear = new Date().getFullYear();
  const fullName = str(body.fullName, 'الاسم', 6, 80);
  if (fullName.split(' ').length < 3) throw new BadRequestError('اكتب الاسم ثلاثي');
  const governorate = str(body.governorate, 'المحافظة', 2, 40);
  if (!GOVERNORATES.includes(governorate)) throw new BadRequestError('المحافظة غير صحيحة');
  const phone = typeof body.phone === 'string' ? normalizePhone(body.phone) : null;
  if (!phone) throw new BadRequestError('رقم التليفون غير صحيح (مثال: 01012345678)');
  if (!QUALIFICATIONS.includes(body.qualification)) throw new BadRequestError('المؤهل غير صحيح');
  const college = str(body.college, 'الكلية أو المعهد', 2, 100);
  const graduationYear = int(body.graduationYear, 'سنة التخرج', 1980, nowYear + 1);
  const experienceYears = int(body.experienceYears, 'سنين الخبرة', 0, 50);
  const syndicateNumber = str(body.syndicateNumber, 'رقم النقابة', 1, 30, { optional: true });
  const notes = str(body.notes, 'الملاحظات', 1, 500, { optional: true });
  if (body.consent !== true) throw new BadRequestError('لازم توافق على استخدام بياناتك للتواصل');
  return { fullName, governorate, phone, qualification: body.qualification, college, graduationYear, experienceYears, syndicateNumber, notes, consent: true };
};

// رد ثابت دايمًا: مفيش كشف لوجود رقم أو بيانات حد
const submit = async (body) => {
  const data = validate(body);
  if (!data) return;
  try {
    await NurseApplication.create(data);
  } catch (e) {
    if (e && e.code === 11000) return; // رقم متقدم قبل كده: نفس الرد
    throw e;
  }
};

const maskPhone = (p) => (p && p.length === 11 ? `${p.slice(0, 4)}***${p.slice(7)}` : '***');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const list = async ({ status, governorate, q, page = 1, limit = 25, fullPhone }) => {
  const filter = {};
  if (status) {
    if (!NurseApplication.STATUSES.includes(status)) throw new BadRequestError('حالة غير صحيحة');
    filter.status = status;
  }
  if (governorate) filter.governorate = String(governorate).slice(0, 40);
  if (q) {
    const rx = new RegExp(escapeRe(String(q).slice(0, 60)), 'i');
    filter.$or = [{ fullName: rx }, { college: rx }, ...(fullPhone ? [{ phone: rx }] : [])];
  }
  const lim = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 100);
  const pg = Math.max(parseInt(page, 10) || 1, 1);
  const [rows, total] = await Promise.all([
    NurseApplication.find(filter).sort({ createdAt: -1 }).skip((pg - 1) * lim).limit(lim).lean(),
    NurseApplication.countDocuments(filter),
  ]);
  return {
    total, page: pg, limit: lim,
    items: rows.map((r) => ({ ...r, phone: fullPhone ? r.phone : maskPhone(r.phone) })),
  };
};

const updateStatus = async ({ id, status, staffNote, actor }) => {
  if (!NurseApplication.STATUSES.includes(status)) throw new BadRequestError('حالة غير صحيحة');
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('الطلب غير موجود');
  const doc = await NurseApplication.findById(id);
  if (!doc) throw new NotFoundError('الطلب غير موجود');
  const before = doc.status;
  doc.status = status;
  if (staffNote !== undefined) doc.staffNote = staffNote === null ? null : String(staffNote).slice(0, 1000);
  doc.statusUpdatedAt = new Date();
  await doc.save();
  await logAuditEvent({ actorId: actor.id || actor._id, actorRole: actor.role, action: 'nurse_application.status', entityType: 'NurseApplication', entityId: doc._id, before: { status: before }, after: { status } });
  return doc.toObject();
};

const remove = async ({ id, actor }) => {
  if (!mongoose.isValidObjectId(id)) throw new NotFoundError('الطلب غير موجود');
  const doc = await NurseApplication.findByIdAndDelete(id);
  if (!doc) throw new NotFoundError('الطلب غير موجود');
  await logAuditEvent({ actorId: actor.id || actor._id, actorRole: actor.role, action: 'nurse_application.delete', entityType: 'NurseApplication', entityId: doc._id });
};

module.exports = { submit, list, updateStatus, remove, normalizePhone, validate, GOVERNORATES };
