const mongoose = require('mongoose');

const STATUSES = ['new', 'contacted', 'accepted', 'rejected'];

const nurseApplicationSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 80 },
    governorate: { type: String, required: true, trim: true, maxlength: 40, index: true },
    phone: { type: String, required: true, unique: true, trim: true }, // 01xxxxxxxxx بعد التوحيد
    qualification: { type: String, required: true, enum: ['diploma', 'technical_institute', 'bachelor', 'postgraduate', 'other'] },
    college: { type: String, required: true, trim: true, maxlength: 100 },
    graduationYear: { type: Number, required: true },
    experienceYears: { type: Number, required: true, min: 0, max: 50 },
    syndicateNumber: { type: String, default: null, trim: true, maxlength: 30 },
    notes: { type: String, default: null, trim: true, maxlength: 500 },
    consent: { type: Boolean, required: true },
    status: { type: String, enum: STATUSES, default: 'new', index: true },
    staffNote: { type: String, default: null, trim: true, maxlength: 1000 },
    statusUpdatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

nurseApplicationSchema.index({ createdAt: -1 });

module.exports = mongoose.model('NurseApplication', nurseApplicationSchema);
module.exports.STATUSES = STATUSES;
