const mongoose = require('mongoose');
const NursingBooking = require('../models/nursingBookingModel');
const { BadRequestError, NotFoundError, ForbiddenError } = require('../errors/appErrors');
const { BOOKING_STATUSES } = require('../config/constants');
const { getNursingSettings } = require('./appSettingsService');
const { sendNotificationToUser } = require('./notificationService');
const { getTodayDateString } = require('../utils/dateUtils');

const notifyPatient = async (booking, title, body) => {
  try {
    await sendNotificationToUser({
      userId: booking.patientId,
      title,
      body,
      type: 'booking',
      data: { bookingId: String(booking._id), type: 'nursing' },
    });
  } catch (e) {
    console.error('Failed to notify patient:', e.message);
  }
};

const notifyNurseUser = async (nurse, booking, title, body) => {
  try {
    if (!nurse || !nurse.userId) return;
    await sendNotificationToUser({
      userId: nurse.userId,
      title,
      body,
      type: 'booking',
      data: { bookingId: String(booking._id), type: 'nursing' },
    });
  } catch (e) {
    console.error('Failed to notify nurse:', e.message);
  }
};

const deadlineFromNow = (minutes) => new Date(Date.now() + Math.max(1, Number(minutes) || 5) * 60 * 1000);

// فتح نافذة قبول لممرض معيّن (بتتنادى بعد التعيين التلقائي أو تعيين اللوحة)
const startAcceptanceWindow = async (booking, minutes) => {
  let timeout = minutes;
  if (!timeout) {
    const settings = await getNursingSettings();
    timeout = settings.acceptTimeoutMinutes;
  }
  booking.acceptanceStatus = 'pending';
  booking.acceptanceDeadline = deadlineFromNow(timeout);
  booking.acceptedAt = null;
  booking.declinedAt = null;
  booking.declineReason = null;
  await booking.save();
  return booking;
};

const ensureNursingBooking = async (bookingId) => {
  if (!mongoose.Types.ObjectId.isValid(String(bookingId))) {
    throw new BadRequestError('رقم الحجز غير صحيح');
  }
  const booking = await NursingBooking.findById(bookingId);
  if (!booking) throw new NotFoundError('الحجز غير موجود');
  return booking;
};

const isWindowExpired = (booking) =>
  booking.acceptanceStatus === 'expired' ||
  (booking.acceptanceStatus === 'pending' &&
    booking.acceptanceDeadline &&
    new Date(booking.acceptanceDeadline).getTime() <= Date.now());

// قبول الممرض للطلب
const acceptBooking = async ({ nurseId, bookingId }) => {
  const booking = await ensureNursingBooking(bookingId);
  if (!booking.nurseId || String(booking.nurseId) !== String(nurseId)) {
    throw new ForbiddenError('هذا الحجز غير معيّن لك');
  }
  if (booking.acceptanceStatus === 'accepted') return booking;
  if (booking.acceptanceStatus === 'declined') {
    throw new BadRequestError('تم رفض هذا الحجز بالفعل');
  }
  if (isWindowExpired(booking)) {
    throw new BadRequestError('انتهت مدة القبول وتحوّل الطلب لممرض آخر');
  }
  if (booking.status !== BOOKING_STATUSES.PENDING) {
    throw new BadRequestError('لا يمكن قبول حجز غير معلق');
  }

  booking.acceptanceStatus = 'accepted';
  booking.acceptedAt = new Date();
  booking.acceptanceDeadline = null;
  booking.status = BOOKING_STATUSES.CONFIRMED;
  await booking.save();

  await notifyPatient(
    booking,
    'تم قبول طلبك',
    `الممرض قبل طلبك #${booking.bookingNumber || ''}.`
  );
  return booking;
};

// إعادة تعيين الطلب لممرض تاني (أو تسييبه للفريق لو مفيش حد متاح)
const reassignBooking = async (booking) => {
  const settings = await getNursingSettings();
  const dateStr = booking.requestedDate || getTodayDateString(new Date());
  const excludeIds = [
    ...(Array.isArray(booking.rejectedNurseIds) ? booking.rejectedNurseIds : []),
    ...(booking.nurseId ? [booking.nurseId] : []),
  ];

  if (!settings.autoReassign) {
    booking.nurseId = null;
    booking.acceptanceStatus = null;
    booking.acceptanceDeadline = null;
    await booking.save();
    await notifyPatient(
      booking,
      'طلبك قيد التعيين',
      `طلبك #${booking.bookingNumber || ''} محتاج تعيين ممرض من فريقنا، وهنبلغك فورًا.`
    );
    return booking;
  }

  let candidates = [];
  if (booking.requestLocation) {
    // require متأخر لتفادي الاعتماد الدائري مع خدمة التوزيع
    const { findNearbyAvailableNurses } = require('./nursingDispatchService');
    candidates = await findNearbyAvailableNurses({
      location: booking.requestLocation,
      dateStr,
      excludeIds,
      limit: 5,
      checkHours: booking.mode === 'now',
      period: booking.period || null,
      timeStr: booking.requestedTime || null,
    });
  }

  const nextNurse = candidates[0];
  if (!nextNurse) {
    booking.nurseId = null;
    booking.acceptanceStatus = null;
    booking.acceptanceDeadline = null;
    await booking.save();
    await notifyPatient(
      booking,
      'طلبك قيد التعيين',
      `مفيش ممرض متاح دلوقتي لطلبك #${booking.bookingNumber || ''}، فريقنا هيعيّن ممرض وهنبلغك.`
    );
    return booking;
  }

  booking.nurseId = nextNurse._id;
  booking.assignedAt = new Date();
  booking.autoAssigned = true;
  booking.reassignCount = (booking.reassignCount || 0) + 1;
  booking.acceptanceStatus = 'pending';
  booking.acceptanceDeadline = deadlineFromNow(settings.acceptTimeoutMinutes);
  booking.acceptedAt = null;
  booking.declinedAt = null;
  booking.declineReason = null;
  await booking.save();

  await notifyNurseUser(
    nextNurse,
    booking,
    'طلب خدمة تمريضية جديد',
    `طلب #${booking.bookingNumber || ''} اتحوّل لك. عندك ${settings.acceptTimeoutMinutes} دقايق للقبول.`
  );
  return booking;
};

// رفض الممرض للطلب
const declineBooking = async ({ nurseId, bookingId, reason }) => {
  const booking = await ensureNursingBooking(bookingId);
  if (!booking.nurseId || String(booking.nurseId) !== String(nurseId)) {
    throw new ForbiddenError('هذا الحجز غير معيّن لك');
  }
  if (booking.acceptanceStatus === 'declined') return booking;

  const rejected = Array.isArray(booking.rejectedNurseIds) ? booking.rejectedNurseIds : [];
  if (!rejected.some((id) => String(id) === String(nurseId))) {
    rejected.push(booking.nurseId);
  }
  booking.rejectedNurseIds = rejected;
  booking.acceptanceStatus = 'declined';
  booking.declinedAt = new Date();
  booking.declineReason = (reason || '').toString().trim().slice(0, 300) || null;
  booking.acceptanceDeadline = null;
  await booking.save();

  await notifyPatient(
    booking,
    'جاري تعيين ممرض آخر',
    `الممرض المعيّن اعتذر عن طلبك #${booking.bookingNumber || ''}، بنعيّن ممرض تاني حالًا.`
  );

  return reassignBooking(booking);
};

// تحويل الطلبات اللي انتهت مدة قبولها (بتتنادى من الطلبات الحية ومن مؤقت الخلفية)
const expireOverdueAssignments = async ({ limit = 20 } = {}) => {
  const now = new Date();
  const overdue = await NursingBooking.find({
    acceptanceStatus: 'pending',
    acceptanceDeadline: { $ne: null, $lte: now },
  })
    .limit(limit)
    .sort({ acceptanceDeadline: 1 });

  const results = [];
  for (const booking of overdue) {
    try {
      const rejected = Array.isArray(booking.rejectedNurseIds) ? booking.rejectedNurseIds : [];
      if (booking.nurseId && !rejected.some((id) => String(id) === String(booking.nurseId))) {
        rejected.push(booking.nurseId);
      }
      booking.rejectedNurseIds = rejected;
      booking.acceptanceStatus = 'expired';
      booking.acceptanceDeadline = null;
      await booking.save();
      results.push(await reassignBooking(booking));
    } catch (e) {
      console.error('Failed to expire nursing assignment:', e.message);
    }
  }
  return results;
};

module.exports = {
  startAcceptanceWindow,
  acceptBooking,
  declineBooking,
  expireOverdueAssignments,
  reassignBooking,
};
