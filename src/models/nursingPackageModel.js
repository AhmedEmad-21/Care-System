const mongoose = require('mongoose');

// باقة تمريضية = مجموعة خدمات بسعر مجمّع، والخصم بتاعها بيتحكم فيه من لوحة التحكم.
const nursingPackageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    description: { type: String, default: null, trim: true },
    icon: { type: String, default: null, trim: true },
    serviceIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'NursingService' }],
    // خصم إضافي على إجمالي الباقة (فوق خصومات الخدمات نفسها)
    discountType: { type: String, enum: ['percent', 'amount', null], default: null },
    discountValue: { type: Number, default: 0, min: 0 },
    sortOrder: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('NursingPackage', nursingPackageSchema);
