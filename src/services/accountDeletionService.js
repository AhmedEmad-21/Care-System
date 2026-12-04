const crypto = require('crypto');
const User = require('../models/userModel');
const Booking = require('../models/bookingModel');
const NursingBooking = require('../models/nursingBookingModel');
const UserDeviceToken = require('../models/userDeviceTokenModel');
const Nurse = require('../models/nurseModel');
const Doctor = require('../models/doctorModel');
const { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } = require('../errors/appErrors');
const { BOOKING_STATUSES } = require('../config/constants');
const { updateBookingStatus } = require('./bookingService');
const { logAuditEvent } = require('./auditLogService');

const ACTIVE_BOOKING_STATUSES = [BOOKING_STATUSES.PENDING, BOOKING_STATUSES.CONFIRMED];
const PROTECTED_ADMIN_EMAIL = 'admin@caresystem.com';

// حذف حساب المستخدم بطلب منه (متطلب Google Play): بنشيل بياناته الشخصية
// وبنوقف الحساب، مع الاحتفاظ بسجلات الحجوزات والدفع للمحاسبة والالتزام القانوني.
const deleteMyAccount = async ({ userId, password }) => {
  const user = await User.findById(userId);
  if (!user) throw new NotFoundError('المستخدم غير موجود');

  if (!password) throw new BadRequestError('كلمة المرور مطلوبة لتأكيد حذف الحساب');
  const passwordMatches = await user.comparePassword(String(password));
  if (!passwordMatches) throw new UnauthorizedError('كلمة المرور غير صحيحة');

  if (user.accountStatus === 'deleted') throw new BadRequestError('هذا الحساب محذوف بالفعل');
  if (user.isSeed) throw new ForbiddenError('هذا حساب تجريبي ولا يمكن حذفه');
  if (user.role === 'Admin' || String(user.email || '').toLowerCase() === PROTECTED_ADMIN_EMAIL) {
    throw new ForbiddenError('حسابات الإدارة لا يمكن حذفها من التطبيق');
  }

  // إلغاء الحجوزات الجارية (مع إشعار الطرف الآخر بنفس مسار الإلغاء المعتاد)
  const [nursingActive, doctorActive] = await Promise.all([
    NursingBooking.find({ patientId: user._id, status: { $in: ACTIVE_BOOKING_STATUSES } }).select('_id').lean(),
    Booking.find({ patientId: user._id, status: { $in: ACTIVE_BOOKING_STATUSES } }).select('_id').lean(),
  ]);
  const activeBookingIds = [...nursingActive, ...doctorActive].map((b) => b._id);
  for (const bookingId of activeBookingIds) {
    try {
      await updateBookingStatus({
        bookingId,
        status: BOOKING_STATUSES.CANCELLED,
        staffNote: 'تم إلغاء الحجز لأن صاحب الحساب طلب حذف حسابه',
      });
    } catch (err) {
      console.error('Failed cancelling booking on account deletion:', String(err.message || err));
    }
  }

  const before = user.toObject();
  const deletedMarker = String(user._id);
  const randomPassword = crypto.randomBytes(32).toString('hex');

  user.name = 'مستخدم محذوف';
  user.email = `deleted+${deletedMarker}@deleted.sanad.local`;
  user.phoneNumber = `deleted-${deletedMarker}`;
  user.passwordHash = randomPassword;
  user.address = 'محذوف';
  user.addresses = [];
  user.location = null;
  user.profileImage = null;
  user.governorateId = null;
  user.accountStatus = 'deleted';
  user.deletedAt = new Date();
  user.resetPasswordTokenHash = null;
  user.resetPasswordExpiresAt = null;
  user.resetPasswordAttempts = 0;
  user.lastOtpSentAt = null;
  user.resetPasswordVerifiedAt = null;
  await user.save();

  // مفيش إشعارات على جهاز المستخدم بعد كده
  await UserDeviceToken.deleteMany({ userId: user._id }).catch(() => {});

  // لو الحساب لممرض/طبيب: بنوقفه عن الاستقبال (السجلات السريرية بتتحفظ)
  if (user.role === 'Nurse') {
    await Nurse.updateMany({ userId: user._id }, { $set: { isAvailable: false } }).catch(() => {});
  }
  if (user.role === 'Doctor') {
    await Doctor.updateMany({ userId: user._id }, { $set: { isAvailable: false } }).catch(() => {});
  }

  await logAuditEvent({
    actorId: user._id,
    actorRole: user.role,
    action: 'account_deleted',
    entityType: 'User',
    entityId: user._id,
    before: { name: before.name, email: before.email, phoneNumber: before.phoneNumber, accountStatus: before.accountStatus },
    after: { accountStatus: 'deleted', deletedAt: user.deletedAt },
    meta: { cancelledBookings: activeBookingIds.length, requestedBy: 'user' },
  }).catch(() => {});

  return { deleted: true, cancelledBookings: activeBookingIds.length };
};

module.exports = { deleteMyAccount };
