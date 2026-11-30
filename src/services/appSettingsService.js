const AppSetting = require('../models/appSettingModel');
const envFlags = require('../config/featureFlags');

const FEATURES_KEY = 'featureFlags';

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

module.exports = { DEFAULT_FEATURES, getFeatureFlags, setFeatureFlags };
