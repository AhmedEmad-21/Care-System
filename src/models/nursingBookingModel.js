const mongoose = require('mongoose');
const { getNextSharedBookingNumber } = require('../utils/bookingNumberUtils');

const bookingStatuses = ['pending', 'confirmed', 'cancelled', 'completed', 'rejected'];

const geoPointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator(value) {
          return Array.isArray(value) && value.length === 2;
        },
        message: 'coordinates must contain [longitude, latitude]',
      },
    },
  },
  { _id: false }
);

const nursingBookingSchema = new mongoose.Schema(
  {
    // رقم حجز تسلسلي تصاعدي مشترك (1000, 1001, ...)
    bookingNumber: {
      type: Number,
      unique: true,
      sparse: true,
      index: true,
    },
    patientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    // يبقى null لطلبات "يوم آخر" لحين تعيين ممرض من لوحة التحكم
    nurseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Nurse',
      default: null,
      index: true,
    },
    // رسوم الانتقال حسب المسافة (من إعدادات اللوحة) والمسافة الفعلية
    excessKm: { type: Number, default: 0 },
    assignmentHistory: [{ nurseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Nurse' }, assignedAt: Date, respondedAt: Date, distanceMeters: Number, excessKm: Number, distanceFee: Number, status: { type: String, enum: ['pending','accepted','declined','expired'], default: 'pending' } }],
    priceLocked: { type: Boolean, default: false },
    servicePriceSnapshot: { type: Number, default: null },
    patientDistanceFee: { type: Number, default: null },
    kmCommissionPctSnapshot: { type: Number, default: null },
    platformDistanceSubsidy: { type: Number, default: 0 },
    distanceFee: { type: Number, default: 0, min: 0 },
    distanceMeters: { type: Number, default: null },
    nurseBonus: { type: Number, default: 0, min: 0 },
    // الفترة المطلوبة للزيارة (صباحي/مسائي/ليلي) — اختياري
    period: { type: String, default: null, trim: true },
    requestedByPatient: { type: Boolean, default: false }, // حجز ممرض بعينه من البحث
    needsAdmin: { type: Boolean, default: false },
    requestedTime: { type: String, default: null }, // HH:mm لطلبات day (خانة ساعة/نص ساعة)
    // now = طلب فوري بتعيين تلقائي لأقرب ممرض، day = طلب ليوم آخر بتعيين لاحق
    mode: { type: String, enum: ['now', 'day'], default: 'day' },
    requestedDate: { type: String, default: null }, // YYYY-MM-DD لطلبات day
    addressText: { type: String, default: null, trim: true },
    // محافظة الطلب وقت الإنشاء (ثابتة ولا تتغير لو المريض غيّر اختياره بعد كده)
    governorateId: { type: mongoose.Schema.Types.ObjectId, ref: 'Governorate', default: null, index: true },
    autoAssigned: { type: Boolean, default: false },
    assignedAt: { type: Date, default: null },
    rejectedNurseIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Nurse' }],
    // مؤقت قبول الممرض: الطلب بيتحول لممرض تاني لو الوقت خلص أو رفض
    acceptanceStatus: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'expired', null],
      default: null,
      index: true,
    },
    acceptanceDeadline: { type: Date, default: null, index: true },
    acceptedAt: { type: Date, default: null },
    declinedAt: { type: Date, default: null },
    declineReason: { type: String, default: null, trim: true },
    reassignCount: { type: Number, default: 0, min: 0 },
    // إثبات إتمام الزيارة (صور + ملاحظة + تأكيد المريض)
    completionProofUrls: { type: [String], default: [] },
    // إثبات الإتمام بالموقع: إحداثيات الممرض وقت الإغلاق والمسافة من عنوان المريض
    completionLocation: {
      type: { type: String, enum: ['Point'], default: undefined },
      coordinates: { type: [Number], default: undefined },
    },
    completionDistanceMeters: { type: Number, default: null },
    completionNote: { type: String, default: null, trim: true },
    completedAt: { type: Date, default: null },
    patientConfirmedAt: { type: Date, default: null },
    completionVerified: { type: Boolean, default: false },
    packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'NursingPackage', default: null },
    packageName: { type: String, default: null },
    packageServices: { type: [String], default: [] },
    packagePrice: { type: Number, default: null },
    serviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'NursingService',
      required: function () { return !this.packageId; },
    },
    requestLocation: {
      type: geoPointSchema,
      required: true,
    },
    appointmentTime: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: bookingStatuses,
      default: 'pending',
      index: true,
    },
    isReviewed: {
      type: Boolean,
      default: false,
      index: true,
    },
    totalCost: {
      type: Number,
      default: 0,
      min: 0,
    },
    // الحقول المالية والتسوية الأسبوعية
    isSettled: {
      type: Boolean,
      default: false,
      index: true,
    },
    settledAt: {
      type: Date,
      default: null,
    },
    staffNote: {
      type: String,
      default: null,
      trim: true,
    },
  },
  { timestamps: true }
);

// توليد رقم حجز تسلسلي تلقائياً لحجوزات التمريض مشترك مع الأطباء
nursingBookingSchema.pre('validate', async function () {
  if (!this.bookingNumber) {
    this.bookingNumber = await getNextSharedBookingNumber();
  }
});

nursingBookingSchema.index({ requestLocation: '2dsphere' });

nursingBookingSchema.index({ patientId: 1, createdAt: -1 });
module.exports = mongoose.model('NursingBooking', nursingBookingSchema);