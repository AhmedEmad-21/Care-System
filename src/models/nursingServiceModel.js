const mongoose = require('mongoose');

const nursingServiceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    description: { type: String, default: null, trim: true },
    basePrice: { type: Number, default: 0, min: 0 },
    // صورة الخدمة (رابط) وترتيب العرض في الشبكة
    imageUrl: { type: String, default: null, trim: true },
    sortOrder: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('NursingService', nursingServiceSchema);
