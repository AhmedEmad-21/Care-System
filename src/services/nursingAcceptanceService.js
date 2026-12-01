const { recordAssignment, finishAssignment } = require('../utils/nursingAssignmentLedger');
const mongoose = require('mongoose');
const NursingBooking = require('../models/nursingBookingModel');
const { BadRequestError, NotFoundError, ForbiddenError } = require('../errors/appErrors');
const { BOOKING_STATUSES } = require('../config/constants');
const { getNursingSettings, getPricing } = require('./appSettingsService');
const NursingService = require('../models/nursingServiceModel');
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

// تنبيه واضح للاستاف/الأدمن إن طلب محتاج تدخل يدوي (بيظهر في إشعارات اللوحة)
const notifyStaffQueue = async (booking) => {
  try {
    const User = require('../models/userModel');
    const staff = await User.find({ role: { $in: ['Staff', 'Admin'] }, accountStatus: 'active' }).select('_id').lean();
    for (const member of staff) {
      await sendNotificationToUser({
        userId: member._id,
        title: 'طلب تمريض يحتاج تعيين يدوي',
        body: `طلب #${booking.bookingNumber || ''} محتاج تعيين ممرض من اللوحة${booking.requestedDate ? ` بتاريخ ${booking.requestedDate}` : ''}${booking.requestedTime ? ` الساعة ${booking.requestedTime}` : ''}.`,
        type: 'booking',
        data: { bookingId: String(booking._id), type: 'nursing', needsAdmin: true },
      });
    }
  } catch (e) {
    console.error('Failed to notify staff queue:', e.message);
  }
};

// إرسال الطلب لطابور الاستاف بتنبيه واضح للطرفين (بيستخدمه سقف الرفض وحد المعاد وسقف المحاولات)
const escalateToStaff = async (booking) => {
  booking.nurseId = null;
  booking.acceptanceStatus = null;
  booking.acceptanceDeadline = null;
  booking.needsAdmin = true;
  await booking.save();
  await notifyPatient(
    booking,
    'طلبك عند فريق الإدارة',
    `طلبك #${booking.bookingNumber || ''} بقى عند فريقنا وهيتم تعيين ممرض يدويًا في أسرع وقت، وهنبلغك.`
  );
  await notifyStaffQueue(booking);
  return booking;
};

// حدود وقف التحويل التلقائي (زمنية فقط): حجوزات اليوم المحدد بتتحسب من وقت المعاد
// بتوقيت القاهرة (cascadeCutoffMinutes)، والفورية بتحسب من لحظة الطلب
// (unassignedStaleMinutes) لأن معادها لحظة الطلب نفسها.
const cascadeCutoffHit = (booking, settings) => {
  if (booking.mode === 'day') {
    const cutoffMs = Math.max(1, Number(settings.cascadeCutoffMinutes) || 30) * 60 * 1000;
    const appointmentMs = cairoWallToUtcMs(booking.requestedDate || getTodayDateString(new Date()), booking.requestedTime);
    return appointmentMs !== null && appointmentMs - cutoffMs <= Date.now();
  }
  const staleMs = Math.max(1, Number(settings.unassignedStaleMinutes) || 25) * 60 * 1000;
  const createdMs = booking.createdAt ? new Date(booking.createdAt).getTime() : Date.now();
  return createdMs + staleMs <= Date.now();
};

// تحويل تاريخ + وقت بتوقيت القاهرة لـ timestamp (المعاد بيتخزن كنصوص Cairo)
const cairoTz = () => {
  try { return require('../config/appConfig').appConfig.timezone || 'Africa/Cairo'; } catch (e) { return 'Africa/Cairo'; }
};
const cairoOffsetMs = (utcMs) => {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: cairoTz(), hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - utcMs;
};
const cairoWallToUtcMs = (dateStr, timeStr) => {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const [hh, mm] = String(timeStr || '00:00').split(':').map(Number);
  if (!y || !m || !d) return null;
  let guess = Date.UTC(y, m - 1, d, hh || 0, mm || 0);
  for (let i = 0; i < 2; i++) guess = Date.UTC(y, m - 1, d, hh || 0, mm || 0) - cairoOffsetMs(guess);
  return guess;
};

// فتح نافذة قبول لممرض معيّن (بتتنادى بعد التعيين التلقائي أو تعيين اللوحة)
const startAcceptanceWindow = async (booking, minutes) => {
  let timeout = minutes;
  if (!timeout) {
    const settings = await getNursingSettings();
    timeout = settings.acceptTimeoutMinutes;
  }
  await recordAssignment(booking);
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

  finishAssignment(booking, 'accepted');
  booking.acceptanceStatus = 'accepted';
  booking.acceptedAt = new Date();
  booking.acceptanceDeadline = null;
  booking.status = BOOKING_STATUSES.CONFIRMED;
  await booking.save();

  let nurseName = '';
  try {
    const Nurse = require('../models/nurseModel');
    const n = await Nurse.findById(booking.nurseId).select('name').lean();
    nurseName = n?.name || '';
  } catch (e) { /* الاسم اختياري */ }
  const moved = (booking.reassignCount || 0) > 0;
  await notifyPatient(
    booking,
    moved ? 'تم تحويل طلبك لممرض آخر' : 'تم قبول طلبك',
    moved
      ? `الممرض ${nurseName} قبل طلبك #${booking.bookingNumber || ''}.`
      : `الممرض ${nurseName} قبل طلبك #${booking.bookingNumber || ''}.`
  );
  return booking;
};

// إعادة تعيين الطلب لممرض تاني (أو تسييبه للفريق لو مفيش حد متاح)
const reassignBooking = async (booking) => {
  finishAssignment(booking, booking.acceptanceStatus === 'declined' ? 'declined' : 'expired');
  await booking.save();
  const settings = await getNursingSettings();
  const dateStr = booking.requestedDate || getTodayDateString(new Date());
  const excludeIds = [
    ...(Array.isArray(booking.rejectedNurseIds) ? booking.rejectedNurseIds : []),
    ...(booking.nurseId ? [booking.nurseId] : []),
  ];

  // الفلو الموحد لحجوزات "يوم محدد":
  // - حجز بممرض مختار من المريض (requestedByPatient): لو الممرض رفض أو ما ردش،
  //   الطلب يرجع لطابور اللوحة من غير تحويل تلقائي، والاستاف بيتدخل يدوي.
  // - حجز من غير ممرض مختار: بيتحول تلقائيًا زي طلبات "دلوقتي"، بس التوزيع
  //   نفسه ما بيبدأش غير قرب المعاد (dispatchDueDayBookings تحت).
  if (!settings.autoReassign || (booking.mode === 'day' && booking.requestedByPatient)) {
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

  // حد زمني لوقف التحويل التلقائي (بيتطبق على "دلوقتي" و"يوم محدد" من غير ممرض
  // مختار): حجز فوري فات عليه unassignedStaleMinutes من غير ممرض متأكد، أو معاد
  // يوم محدد فاضل عليه أقل من cascadeCutoffMinutes — الطلب يروح للاستاف يتدخلوا.
  if (cascadeCutoffHit(booking, settings)) {
    return escalateToStaff(booking);
  }

  // سقف المحاولات: بعد maxAttempts ممرضين الطلب يروح للأدمن
  const attemptsUsed = (booking.reassignCount || 0) + 1;
  if (attemptsUsed >= (settings.maxAttempts || 3)) {
    return escalateToStaff(booking);
  }

  const pricing = await getPricing();
  let candidates = [];
  if (booking.requestLocation) {
    // require متأخر لتفادي الاعتماد الدائري مع خدمة التوزيع
    const { findNearbyAvailableNurses } = require('./nursingDispatchService');
    candidates = await findNearbyAvailableNurses({
      location: booking.requestLocation,
      dateStr,
      excludeIds,
      limit: 5,
      maxDistanceMeters: Number(pricing.autoExpandDistanceKm || 10) * 1000,
      checkHours: booking.mode === 'now',
      period: booking.period || null,
      timeStr: booking.requestedTime || null,
      governorateId: booking.governorateId || null,
    });
  }

  const nextNurse = candidates[0];
  if (!nextNurse) {
    // مفيش مرشحين أصلا: طلبات "دلوقتي" مينفعش تستنى (معادها دلوقتي) فبتروح
    // للاستاف فورًا. حجوزات اليوم المحدد تفضل قيد الانتظار والمسحة الدورية
    // بتعيد المحاولة، ولما يقرب المعاد للحد (cascadeCutoffMinutes) بتروح للاستاف.
    if (booking.mode !== 'day' || cascadeCutoffHit(booking, settings)) {
      return escalateToStaff(booking);
    }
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

  // إعادة حساب المسافة والرسوم والبونص للممرض الجديد
  try {
    const { computeAssignmentPricing } = require('./nursingDispatchService');
    const { lockPrice, updateActualDistance } = require('../utils/lockedNursingPrice');
    if (!booking.priceLocked) lockPrice(booking, Number(booking.totalCost || 0) - Number(booking.distanceFee || 0), Number(booking.distanceFee || 0), pricing.kmCommissionPct);
    booking.distanceMeters = Math.round(Number(nextNurse.distanceMeters || 0));
    updateActualDistance(booking, pricing);

  } catch (e) {
    console.error('Failed to reprice reassigned booking:', e.message);
  }
  booking.nurseId = nextNurse._id;
  booking.assignedAt = new Date();
  booking.autoAssigned = true;
  await recordAssignment(booking);
  booking.reassignCount = (booking.reassignCount || 0) + 1;
  booking.acceptanceStatus = 'pending';
  booking.acceptanceDeadline = deadlineFromNow(settings.acceptTimeoutMinutes);
  booking.acceptedAt = null;
  booking.declinedAt = null;
  booking.declineReason = null;
  await booking.save();

  await notifyPatient(
    booking,
    booking.requestedByPatient ? 'تم تحويل طلبك لممرض آخر' : 'جاري تعيين ممرض آخر',
    `بنرشّح ممرض تاني لطلبك #${booking.bookingNumber || ''}، وهنبلغك باسمه أول ما يقبل.`
  );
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

// التوزيع التلقائي لحجوزات "يوم محدد" من غير ممرض مختار:
// الطلب بيفضل قيد الانتظار من غير ممرض، وقبل المعاد بعدد autoAssignBeforeHours
// ساعة السيستم يبدأ يعيّن أقرب ممرض متاح زي طلبات "دلوقتي" بالظبط، وأي رفض/انتهاء
// وقت بعدها بيكمّل التحويل التلقائي عبر reassignBooking. لو مفيش أي ممرض متاح
// والمعاد عدى، الطلب يروح لطابور الاستاف بتنبيه واضح. لو لسه في وقت، بيتحاول
// تاني في المسحة الجاية.
const dispatchDueDayBookings = async ({ limit = 20, now = new Date() } = {}) => {
  const settings = await getNursingSettings();
  const beforeMs = Math.max(1, Number(settings.autoAssignBeforeHours) || 4) * 3600 * 1000;
  const pending = await NursingBooking.find({
    mode: 'day',
    status: BOOKING_STATUSES.PENDING,
    nurseId: null,
    needsAdmin: { $ne: true },
    requestedByPatient: { $ne: true },
    requestedDate: { $ne: null },
  })
    .limit(200)
    .sort({ requestedDate: 1 });

  const pricing = await getPricing();
  const results = [];
  let dispatched = 0;
  for (const booking of pending) {
    if (dispatched >= limit) break;
    const appointmentMs = cairoWallToUtcMs(booking.requestedDate, booking.requestedTime);
    if (appointmentMs === null) continue;
    if (appointmentMs - beforeMs > now.getTime()) continue; // لسه بدري على التوزيع

    // فاضل أقل من cascadeCutoffMinutes على المعاد من غير ممرض: وقف التوزيع
    // التلقائي وابعت الطلب للاستاف فورًا عشان يتدخلوا قبل المعاد
    const cutoffMs = Math.max(1, Number(settings.cascadeCutoffMinutes) || 30) * 60 * 1000;
    if (appointmentMs - cutoffMs <= now.getTime()) {
      await escalateToStaff(booking);
      results.push(booking);
      dispatched += 1;
      continue;
    }

    let candidates = [];
    if (booking.requestLocation) {
      const { findNearbyAvailableNurses } = require('./nursingDispatchService');
      candidates = await findNearbyAvailableNurses({
        location: booking.requestLocation,
        dateStr: booking.requestedDate,
        excludeIds: Array.isArray(booking.rejectedNurseIds) ? booking.rejectedNurseIds : [],
        limit: 1,
        maxDistanceMeters: Number(pricing.autoExpandDistanceKm || 10) * 1000,
        checkHours: false,
        period: booking.period || null,
        timeStr: booking.requestedTime || null,
        governorateId: booking.governorateId || null,
      });
    }

    const nextNurse = candidates[0];
    if (!nextNurse) {
      // مفيش ممرض متاح حاليًا: نسيب الطلب قيد الانتظار والمسحة الجاية تحاول
      // تاني، ولما يقرب المعاد للحد الزمني الفحص اللي فوق بيبعته للاستاف.
      continue;
    }

    try {
      const { lockPrice, updateActualDistance } = require('../utils/lockedNursingPrice');
      if (!booking.priceLocked) lockPrice(booking, Number(booking.totalCost || 0) - Number(booking.distanceFee || 0), Number(booking.distanceFee || 0), pricing.kmCommissionPct);
      booking.distanceMeters = Math.round(Number(nextNurse.distanceMeters || 0));
      updateActualDistance(booking, pricing);
    } catch (e) {
      console.error('Failed to price auto-dispatched booking:', e.message);
    }
    booking.nurseId = nextNurse._id;
    booking.assignedAt = new Date();
    booking.autoAssigned = true;
    await startAcceptanceWindow(booking, settings.acceptTimeoutMinutes);

    await notifyPatient(
      booking,
      'جاري تعيين ممرض لطلبك',
      `بدأنا تعيين ممرض لطلبك #${booking.bookingNumber || ''} قبل ميعادك، وهنبلغك باسمه أول ما يقبل.`
    );
    await notifyNurseUser(
      nextNurse,
      booking,
      'طلب خدمة تمريضية جديد',
      `طلب #${booking.bookingNumber || ''} اتحوّل لك. عندك ${settings.acceptTimeoutMinutes} دقايق للقبول.`
    );
    results.push(booking);
    dispatched += 1;
  }
  return results;
};

module.exports = {
  startAcceptanceWindow,
  acceptBooking,
  declineBooking,
  expireOverdueAssignments,
  reassignBooking,
  dispatchDueDayBookings,
};
