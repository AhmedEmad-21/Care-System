const mongoose = require('mongoose');

// إعلان منبثق (Pop-up Banner) بيتحكم فيه من لوحة التحكم.
const popupBannerSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    message: { type: String, default: null, trim: true },
    imageUrl: { type: String, default: null, trim: true },
    buttonLabel: { type: String, default: null, trim: true },
    // المسار اللي الزرار يفتحه في التطبيق (مثال: nursingServices أو package)
    buttonRoute: { type: String, default: null, trim: true },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    // كام مرة يظهر للمستخدم في اليوم (0 = كل مرة يفتح التطبيق)
    showPerDay: { type: Number, default: 1, min: 0 },
    sortOrder: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PopupBanner', popupBannerSchema);
