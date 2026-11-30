const asyncHandler = require('../utils/asyncHandler');
const doctorController = require('./doctorController');
const nurseController = require('./nurseController');
const { getProviderDetails } = require('../services/providerDashboardService');
const {
  acceptBooking,
  declineBooking,
  expireOverdueAssignments
} = require('../services/nursingAcceptanceService');
const {
  getProviderBookings,
  scheduleBooking,
  updateBookingStatusService,
  getProviderSettlements,
  updateOffDaysService,
  updateWeeklyScheduleService,
  getTodayAvailabilityService,
  toggleTodayAvailabilityService,
  updateDescriptionService,
  getProviderProfileService
} = require('../services/providerDashboardService');

// جلب الحجوزات مع الفلترة
const listBookings = asyncHandler(async (req, res) => {
  const { status, date } = req.query;
  // تحويل الطلبات اللي انتهت مدة قبولها قبل ما نعرض القائمة
  try {
    await expireOverdueAssignments({ limit: 10 });
  } catch (e) {
    console.error('expireOverdueAssignments failed:', e.message);
  }
  const bookings = await getProviderBookings({
    userId: req.user.id || req.user._id,
    status,
    date
  });

  return res.json({
    success: true,
    count: bookings.length,
    data: bookings
  });
});

// تعيين موعد محدد للحجز وتأكيده
const setBookingSchedule = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { appointmentTime, status } = req.body;

  if (appointmentTime && new Date(appointmentTime) < new Date()) {
    return res.status(400).json({
      success: false,
      message: "تاريخ/وقت الموعد لا يمكن أن يكون في الماضي"
    });
  }

  const updatedBooking = await scheduleBooking({
    userId: req.user.id || req.user._id,
    bookingId: id,
    appointmentTime,
    status
  });

  return res.json({
    success: true,
    message: 'تم تحديث موعد الحجز بنجاح',
    data: updatedBooking
  });
});

// تغيير حالة الحجز
const changeBookingStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  const updatedBooking = await updateBookingStatusService({
    userId: req.user.id || req.user._id,
    bookingId: id,
    status,
    proofUrls: req.body && (req.body.proofUrls || req.body.completionProofUrls),
    completionNote: req.body && req.body.completionNote,
    proofLocation: req.body && (req.body.proofLocation || req.body.location)
  });

  return res.json({
    success: true,
    message: 'تم تحديث حالة الحجز بنجاح',
    data: updatedBooking
  });
});

// عرض التسويات المالية (الحجوزات المسوية والمستحقة) مع الفلترة بالتاريخ وحالة التسوية
const listSettlements = asyncHandler(async (req, res) => {
  const { startDate, endDate, isSettled } = req.query;

  const result = await getProviderSettlements({
    userId: req.user.id || req.user._id,
    startDate,
    endDate,
    isSettled
  });

  return res.json({
    success: true,
    count: result.data.length,
    summary: result.summary,
    data: result.data
  });
});

// تحديث أيام الإجازة
const updateOffDays = asyncHandler(async (req, res) => {
  const { offDays } = req.body;

  const provider = await updateOffDaysService({
    userId: req.user.id || req.user._id,
    offDays
  });

  return res.json({
    success: true,
    message: 'تم تحديث أيام الإجازة بنجاح',
    data: provider
  });
});

const updateWeeklySchedule = asyncHandler(async (req, res) => {
  const provider = await updateWeeklyScheduleService({
    userId: req.user.id || req.user._id,
    weeklySchedule: req.body.weeklySchedule,
  });
  return res.json({ success: true, message: 'تم تحديث مواعيد العمل بنجاح', data: provider });
});

// جلب حالة استقبال الحجوزات اليوم (معرفة هل الزرار On أو Off)
const getTodayAvailability = asyncHandler(async (req, res) => {
  const data = await getTodayAvailabilityService({
    userId: req.user.id || req.user._id
  });

  return res.json({
    success: true,
    data
  });
});

// تحديث / تبديل حالة استقبال الحجوزات اليومية
const updateTodayAvailability = asyncHandler(async (req, res) => {
  const { isAvailableToday } = req.body;

  const data = await toggleTodayAvailabilityService({
    userId: req.user.id || req.user._id,
    isAvailableToday
  });

  return res.json({
    success: true,
    message: data.isAvailableToday 
      ? 'تم تفعيل استقبال الحجوزات لليوم بنجاح' 
      : 'تم إيقاف استقبال الحجوزات لليوم بنجاح، ولن تظهر في قائمة الحجوزات المتاحة لهذا اليوم',
    data
  });
});

// تحديث الوصف التعريفي لمزود الخدمة
const updateDescription = asyncHandler(async (req, res) => {
  const { description } = req.body;

  const data = await updateDescriptionService({
    userId: req.user.id || req.user._id,
    description
  });

  return res.json({
    success: true,
    message: 'تم تحديث الوصف بنجاح',
    data
  });
});

// جلب بيانات البروفايل لمزود الخدمة في الداش بورد
const getProfile = asyncHandler(async (req, res) => {
  const data = await getProviderProfileService({
    userId: req.user.id || req.user._id
  });

  return res.json({
    success: true,
    data
  });
});

// تحديث الملف الشخصي لمزود الخدمة (طبيب / ممرض)
const updateProfile = asyncHandler(async (req, res, next) => {
  const role = String(req.user.role || '').toUpperCase();
  req.params.id = 'profile';

  if (role === 'DOCTOR') {
    return doctorController.updateDoctorProfile(req, res, next);
  }
  if (role === 'NURSE') {
    return nurseController.updateNurseProfile(req, res, next);
  }

  return res.status(403).json({
    success: false,
    message: 'نوع الحساب غير مدعوم لهذه العملية'
  });
});

// قبول الممرض للطلب قبل انتهاء المؤقت
const acceptBookingHandler = asyncHandler(async (req, res) => {
  const details = await getProviderDetails(req.user.id || req.user._id, true);
  if (!details || details.type !== 'nurse') {
    return res.status(403).json({ success: false, message: 'هذا الإجراء للممرضين فقط' });
  }
  const booking = await acceptBooking({ nurseId: details.providerDoc._id, bookingId: req.params.id });
  return res.json({ success: true, message: 'تم قبول الطلب', data: booking });
});

// رفض الممرض للطلب (بيتحول تلقائيًا لممرض تاني)
const declineBookingHandler = asyncHandler(async (req, res) => {
  const details = await getProviderDetails(req.user.id || req.user._id, true);
  if (!details || details.type !== 'nurse') {
    return res.status(403).json({ success: false, message: 'هذا الإجراء للممرضين فقط' });
  }
  const booking = await declineBooking({
    nurseId: details.providerDoc._id,
    bookingId: req.params.id,
    reason: req.body && req.body.reason
  });
  return res.json({ success: true, message: 'تم رفض الطلب وتحويله', data: booking });
});

module.exports = {
  listBookings,
  setBookingSchedule,
  changeBookingStatus,
  listSettlements,
  updateOffDays,
  updateWeeklySchedule,
  getTodayAvailability,
  updateTodayAvailability,
  updateDescription,
  getProfile,
  updateProfile,
  acceptBookingHandler,
  declineBookingHandler
};