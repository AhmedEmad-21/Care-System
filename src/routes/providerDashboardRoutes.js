const express = require('express');
const authMW = require('../middlewares/authMW');
const checkRoleMW = require('../middlewares/checkRoleMW');
const controller = require('../controllers/providerDashboardController');

const router = express.Router();

// الحماية والصلاحيات لكل المسارات
router.use(authMW, checkRoleMW('Doctor', 'Nurse'));

// عرض الحجوزات مع إمكانية الفلترة (status أو date)
router.get('/bookings', controller.listBookings);

// جدولة الحجز وتحديد موعد بمعرفة المزود
router.patch('/bookings/:id/schedule', controller.setBookingSchedule);
router.put('/bookings/:id/schedule', controller.setBookingSchedule);

// تغيير حالة الحجز (completed, cancelled, etc.)
router.patch('/bookings/:id/status', controller.changeBookingStatus);

// قبول/رفض الممرض للطلب المعيّن له قبل انتهاء مؤقت القبول
router.post('/bookings/:id/accept', controller.acceptBookingHandler);
router.post('/bookings/:id/decline', controller.declineBookingHandler);

// عرض الحجوزات المكتملة والمسوية مالياً مع إمكانية الفلترة بالتاريخ (startDate, endDate)
router.get('/settlements', controller.listSettlements);

// تعديل أيام الإجازة الأسبوعية (offDays)
router.patch('/off-days', controller.updateOffDays);

// مواعيد العمل الأسبوعية يوم بيوم (ممرض)
router.patch('/schedule', controller.updateWeeklySchedule);

// حالة استقبال الحجوزات لليوم الحالي (زرار الداش بورد)
router.get('/today-availability', controller.getTodayAvailability);
router.patch('/today-availability', controller.updateTodayAvailability);

// تحديث الوصف التعريفي لمزود الخدمة (طبيب / ممرض)
router.patch('/description', controller.updateDescription);

// جلب بيانات بروفايل المزود في الداش بورد
router.get('/profile', controller.getProfile);
router.patch('/profile', controller.updateProfile);

module.exports = router;