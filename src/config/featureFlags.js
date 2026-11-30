// أعلام الميزات. الافتراضي: كل شيء مفعّل (متوافق مع النسخة الحالية من التطبيق).
// لتشغيل نسخة "تمريض فقط" اضبط في متغيرات البيئة: FEATURE_DOCTORS_ENABLED=false و FEATURE_AI_ENABLED=false
const flag = (name, def = true) => {
  const v = process.env[name];
  if (v == null || v === '') return def;
  return !['false', '0', 'off', 'no'].includes(String(v).toLowerCase());
};

module.exports = {
  doctorsEnabled: flag('FEATURE_DOCTORS_ENABLED', true),
  aiEnabled: flag('FEATURE_AI_ENABLED', true),
  nursingEnabled: flag('FEATURE_NURSING_ENABLED', true),
};
