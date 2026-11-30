const mongoose = require('mongoose');

// محافظة الخدمة. التفعيل/الإيقاف بيتحكم في الطلبات الجديدة بس (الطلبات القديمة بتكمل).
const governorateSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Governorate', governorateSchema);
