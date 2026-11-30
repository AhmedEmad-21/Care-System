const mongoose = require('mongoose');

// مخزن إعدادات عام (key/value) — بيستخدم لأعلام الميزات وإعدادات التسعير اللي بتتحكم من اللوحة.
const appSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    value: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('AppSetting', appSettingSchema);
