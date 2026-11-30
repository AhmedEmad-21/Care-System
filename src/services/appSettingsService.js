const AppSetting = require('../models/appSettingModel');
const envFlags = require('../config/featureFlags');

const FEATURES_KEY = 'featureFlags';
const PRICING_KEY = 'pricingSettings';
const NURSING_KEY = 'nursingSettings';

const DEFAULT_FEATURES = {
  doctorsEnabled: Boolean(envFlags.doctorsEnabled),
  aiEnabled: Boolean(envFlags.aiEnabled),
  nursingEnabled: Boolean(envFlags.nursingEnabled),
};

// أعلام الميزات = الافتراضي من البيئة، متجاوز باللي محفوظ في الداتابيز من اللوحة.
const getFeatureFlags = async () => {
  const doc = await AppSetting.findOne({ key: FEATURES_KEY }).lean();
  const stored = (doc && doc.value) || {};
  const merged = { ...DEFAULT_FEATURES };
  Object.keys(DEFAULT_FEATURES).forEach((k) => {
    if (typeof stored[k] === 'boolean') merged[k] = stored[k];
  });
  return merged;
};

const setFeatureFlags = async (patch) => {
  const current = await getFeatureFlags();
  const next = { ...current };
  Object.keys(DEFAULT_FEATURES).forEach((k) => {
    if (typeof (patch || {})[k] === 'boolean') next[k] = patch[k];
  });
  await AppSetting.findOneAndUpdate(
    { key: FEATURES_KEY },
    { key: FEATURES_KEY, value: next },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return next;
};

const DEFAULT_PRICING = {
  patientVisitFee: 30,
  distanceFeePerKm: 5,
  // أول كام كم مجاناً: ساوينا بحد 5 كم بتاع الممرض، فالرسوم بتبدأ بعد الحد
  freeKm: 5,
  maxNurseDistanceKm: 5,
  autoExpandDistanceKm: 10,
  defaultNurseBonus: 0,
  // نسبة عمولة المنصة من رسوم الكيلومترات الزيادة (الباقي للممرض)
  kmCommissionPct: 10,
};

const DEFAULT_NURSING = {
  // مدة قبول الممرض للطلب بالدقايق قبل ما يتحول تلقائيًا لغيره
  acceptTimeoutMinutes: 5,
  // هل يعاد تعيين الطلب تلقائيًا لممرض تاني لو رفض/انتهى الوقت
  autoReassign: true,
  // نصف قطر إثبات الإتمام بالمتر (الممرض لازم يكون جوه المسافة دي من عنوان المريض)
  completionRadiusMeters: 150,
  // أقصى عدد ممرضين نجرب عليهم الطلب (أول تعيين + تحويلات) قبل ما يروح للأدمن
  maxAttempts: 3,
};

const getNursingSettings = async () => {
  const doc = await AppSetting.findOne({ key: NURSING_KEY }).lean();
  const stored = (doc && doc.value) || {};
  const merged = { ...DEFAULT_NURSING };
  if (typeof stored.acceptTimeoutMinutes === 'number' && stored.acceptTimeoutMinutes > 0) {
    merged.acceptTimeoutMinutes = stored.acceptTimeoutMinutes;
  }
  if (typeof stored.autoReassign === 'boolean') merged.autoReassign = stored.autoReassign;
  if (typeof stored.completionRadiusMeters === 'number' && stored.completionRadiusMeters > 0) {
    merged.completionRadiusMeters = stored.completionRadiusMeters;
  }
  if (typeof stored.maxAttempts === 'number' && stored.maxAttempts >= 1) merged.maxAttempts = Math.floor(stored.maxAttempts);
  return merged;
};

const setNursingSettings = async (patch) => {
  const current = await getNursingSettings();
  const next = { ...current };
  if (typeof (patch || {}).acceptTimeoutMinutes === 'number' && patch.acceptTimeoutMinutes > 0) {
    next.acceptTimeoutMinutes = Math.min(Math.max(patch.acceptTimeoutMinutes, 1), 120);
  }
  if (typeof (patch || {}).autoReassign === 'boolean') next.autoReassign = patch.autoReassign;
  if (typeof (patch || {}).completionRadiusMeters === 'number' && patch.completionRadiusMeters > 0) {
    next.completionRadiusMeters = Math.min(Math.max(patch.completionRadiusMeters, 20), 5000);
  }
  if (typeof (patch || {}).maxAttempts === 'number' && patch.maxAttempts >= 1) {
    next.maxAttempts = Math.min(Math.floor(patch.maxAttempts), 20);
  }
  await AppSetting.findOneAndUpdate(
    { key: NURSING_KEY },
    { key: NURSING_KEY, value: next },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return next;
};

const getPricing = async () => {
  const doc = await AppSetting.findOne({ key: PRICING_KEY }).lean();
  const stored = (doc && doc.value) || {};
  const merged = { ...DEFAULT_PRICING };
  Object.keys(DEFAULT_PRICING).forEach((k) => {
    if (typeof stored[k] === 'number' && stored[k] >= 0) merged[k] = stored[k];
  });
  return merged;
};

const setPricing = async (patch) => {
  const current = await getPricing();
  const next = { ...current };
  Object.keys(DEFAULT_PRICING).forEach((k) => {
    if (typeof (patch || {})[k] === 'number' && patch[k] >= 0) next[k] = patch[k];
  });
  next.kmCommissionPct = Math.min(next.kmCommissionPct, 100);
  await AppSetting.findOneAndUpdate(
    { key: PRICING_KEY },
    { key: PRICING_KEY, value: next },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return next;
};

const computeDistanceFee = (distanceMeters, pricing) => {
  const p = pricing || DEFAULT_PRICING;
  const km = Math.max(0, Number(distanceMeters || 0) / 1000);
  const chargeable = Math.max(0, km - Number(p.freeKm || 0));
  return Math.max(0, Math.round(chargeable * Number(p.distanceFeePerKm || 0)));
};

module.exports = {
  DEFAULT_FEATURES, getFeatureFlags, setFeatureFlags,
  DEFAULT_PRICING, getPricing, setPricing, computeDistanceFee,
  DEFAULT_NURSING, getNursingSettings, setNursingSettings,
};
