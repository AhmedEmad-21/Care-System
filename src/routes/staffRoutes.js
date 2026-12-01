const express = require('express');
const authMW = require('../middlewares/authMW');
const checkRoleMW = require('../middlewares/checkRoleMW');
const validateAjvMW = require('../middlewares/validateAjvMW');
const doctorCreateSchema = require('../utils/staffDoctorCreateValidate');
const doctorUpdateSchema = require('../utils/staffDoctorUpdateValidate');
const nurseUpdateSchema = require('../utils/staffNurseUpdateValidate');
const nursingServiceSchema = require('../utils/staffNursingServiceValidate');
const nursingPackageSchema = require('../utils/staffNursingPackageValidate');
const staffAccountSchema = require('../utils/staffAccountCreateValidate');
const staffController = require('../controllers/staffController');

const router = express.Router();


// إحصائيات الحجوزات والإيراد لكل محافظة ويوم (قراءة فقط). اليوم بتوقيت القاهرة.
{
  const asyncS = require('../utils/asyncHandler');
  const mongooseS = require('mongoose');
  const { BadRequestError: BadReq } = require('../errors/appErrors');
  const cfg = require('../config/appConfig');
  const dayRe = /^\d{4}-\d{2}-\d{2}$/;
  router.get('/stats/governorate-daily', authMW, checkRoleMW('STAFF', 'ADMIN'), asyncS(async (req, res) => {
    const NursingBookingS = require('../models/nursingBookingModel');
    const tzName = (cfg.appConfig && cfg.appConfig.timezone) || 'Africa/Cairo';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: tzName, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const from = req.query.from || new Date(Date.now() - 29 * 86400000).toLocaleDateString('en-CA', { timeZone: tzName });
    const to = req.query.to || today;
    if (!dayRe.test(from) || !dayRe.test(to) || from > to) throw new BadReq('نطاق التاريخ غير صحيح');
    if ((new Date(to) - new Date(from)) / 86400000 > 92) throw new BadReq('أقصى نطاق 92 يوم');
    const match = {};
    if (req.query.governorateId) {
      if (!mongooseS.isValidObjectId(req.query.governorateId)) throw new BadReq('محافظة غير صحيحة');
      match.governorateId = new mongooseS.Types.ObjectId(req.query.governorateId);
    }
    // حساب في الكود بنفس دالة التسويات (splitBooking) عشان الأرقام تطابق صفحة التسويات
    const { splitBooking } = require('../utils/bookingFinance');
    const { getPricing } = require('../services/appSettingsService');
    const { cairoDateString } = require('../services/sameDayRule');
    const kmPct = (await getPricing()).kmCommissionPct;
    const list = await NursingBookingS.find(match)
      .select('status totalCost requestedDate appointmentTime createdAt governorateId nurseId priceLocked servicePriceSnapshot distanceFee patientDistanceFee kmCommissionPctSnapshot')
      .populate('nurseId', 'commissionRate').populate('governorateId', 'name').lean();
    const map = new Map();
    for (const b of list) {
      const day = b.requestedDate || cairoDateString(b.appointmentTime || b.createdAt);
      if (day < from || day > to) continue;
      const gid = b.governorateId ? String(b.governorateId._id || b.governorateId) : null;
      const k = day + '|' + gid;
      const r = map.get(k) || { day, governorateId: gid, governorate: b.governorateId && b.governorateId.name ? b.governorateId.name : null, bookings: 0, completed: 0, cancelled: 0, revenue: 0, platformNet: 0 };
      r.bookings += 1;
      if (b.status === 'completed') {
        r.completed += 1;
        r.revenue += Number(b.totalCost || 0);
        const rate = b.nurseId && b.nurseId.commissionRate != null ? b.nurseId.commissionRate : 10;
        r.platformNet += splitBooking(b, rate, kmPct).platformCommission;
      } else if (b.status === 'cancelled' || b.status === 'rejected') r.cancelled += 1;
      map.set(k, r);
    }
    const rows = [...map.values()].map((r) => ({ ...r, platformNet: Math.round(r.platformNet * 100) / 100 }))
      .sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : String(x.governorate).localeCompare(String(y.governorate))));
    const totals = rows.reduce((t, r) => ({ bookings: t.bookings + r.bookings, completed: t.completed + r.completed, cancelled: t.cancelled + r.cancelled, revenue: t.revenue + r.revenue, platformNet: Math.round((t.platformNet + r.platformNet) * 100) / 100 }), { bookings: 0, completed: 0, cancelled: 0, revenue: 0, platformNet: 0 });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { from, to, totals, rows } });
  }));
}

// طلبات انضمام التمريض (من نموذج التطبيق العام): الاستاف والأدمن بس
{
  const asyncH = require('../utils/asyncHandler');
  const apps = require('../services/nurseApplicationService');
  const isAdmin = (req) => String(req.user.role || '').toUpperCase() === 'ADMIN';
  router.get('/nurse-applications', authMW, checkRoleMW('STAFF', 'ADMIN'), asyncH(async (req, res) => {
    const { status, governorate, q, page, limit } = req.query;
    const data = await apps.list({ status, governorate, q, page, limit, fullPhone: isAdmin(req) });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data });
  }));
  router.patch('/nurse-applications/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), asyncH(async (req, res) => {
    const doc = await apps.updateStatus({ id: req.params.id, status: req.body.status, staffNote: req.body.staffNote, actor: req.user });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { ...doc, phone: isAdmin(req) ? doc.phone : undefined } });
  }));
  router.delete('/nurse-applications/:id', authMW, checkRoleMW('ADMIN'), asyncH(async (req, res) => {
    await apps.remove({ id: req.params.id, actor: req.user });
    res.json({ success: true });
  }));
}

// مسار المتابعة الشامل للحجوزات (يدعم الفلترة بالحالة، الطبيب، والتاريخ)
router.get('/nursing-distance-ledger', authMW, checkRoleMW('STAFF', 'ADMIN'), require('../utils/asyncHandler')(async (req,res) => {
 const NursingBooking = require('../models/nursingBookingModel');
 const rows = await NursingBooking.aggregate([
  {$unwind:'$assignmentHistory'},
  {$group:{_id:'$assignmentHistory.nurseId',attempts:{$sum:1},totalExcessKm:{$sum:'$assignmentHistory.excessKm'},completedExcessKm:{$sum:{$cond:[{$and:[{$eq:['$status','completed']},{$eq:['$assignmentHistory.status','accepted']}]},'$assignmentHistory.excessKm',0]}},actualFeeOnCompleted:{$sum:{$cond:[{$and:[{$eq:['$status','completed']},{$eq:['$assignmentHistory.status','accepted']}]},'$assignmentHistory.distanceFee',0]}}}},
  {$lookup:{from:'nurses',localField:'_id',foreignField:'_id',as:'nurse'}},
  {$project:{attempts:1,totalExcessKm:1,completedExcessKm:1,actualFeeOnCompleted:1,name:{$arrayElemAt:['$nurse.name',0]}}}
 ]);
 res.json({success:true,data:rows});
}));
const govCtrl = require('../controllers/governorateStaffController');
const staffOnly = [authMW, checkRoleMW('STAFF', 'ADMIN')];
router.get('/governorates', ...staffOnly, govCtrl.list);
router.get('/governorates/review', ...staffOnly, govCtrl.review);
router.post('/governorates/assign', ...staffOnly, validateAjvMW({ type: 'object', additionalProperties: false, required: ['governorateId'], properties: { governorateId: { type: 'string', minLength: 1 }, nurseIds: { type: 'array', items: { type: 'string' }, maxItems: 500 }, patientIds: { type: 'array', items: { type: 'string' }, maxItems: 500 } } }), govCtrl.assign);
router.post('/governorates', ...staffOnly, validateAjvMW({ type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string', minLength: 2, maxLength: 60 }, code: { type: 'string', pattern: '^[a-z0-9-]{2,40}$' }, isActive: { type: 'boolean' } } }), govCtrl.create);
router.patch('/governorates/:id', ...staffOnly, validateAjvMW({ type: 'object', additionalProperties: false, minProperties: 1, properties: { name: { type: 'string', minLength: 2, maxLength: 60 }, isActive: { type: 'boolean' } } }), govCtrl.update);
router.get('/bookings', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listAllBookings);

// إلغاء الحجز بالطريقة العادية
router.patch('/bookings/:id/cancel', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.cancelBookingHandler);
router.post('/bookings/:id/cancel', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.cancelBookingHandler);

// إلغاء الحجز برقم الحجز التسلسلي للدعم الفني (إلغاء سريع)
router.patch('/bookings/cancel-by-number/:bookingNumber', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.cancelBookingByNumberHandler);
router.post('/bookings/cancel-by-number/:bookingNumber', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.cancelBookingByNumberHandler);
router.patch('/bookings/cancel-by-number', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.cancelBookingByNumberHandler);
router.post('/bookings/cancel-by-number', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.cancelBookingByNumberHandler);

// تعيين ممرض لطلب تمريض "يوم آخر"
router.patch('/bookings/:id/assign-nurse', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW({
  type: 'object', additionalProperties: false, required: ['nurseId'], properties: { nurseId: { type: 'string', minLength: 1 } },
}), staffController.assignNurseHandler);

// عرض تفاصيل حجز واحد بالكامل
router.get('/bookings/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getBookingDetails);

// تعديل بيانات حجز يدوياً بواسطة الأدمن
router.patch('/bookings/:id/edit', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.updateBookingByAdmin);

// مسارات الحسابات والتسوية الأسبوعية
router.get('/settlements', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getCompletedBookingsForSettlement);
router.patch('/settlements/pay', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.settleBookings);
router.patch('/settlements/settle', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.settleBookings);

// الملخص المالي لمزود الخدمة
router.get('/providers/:id/financial-summary', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getProviderFinancialSummary);

router.get('/users/search', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.searchUsersForStaff);

// مسارات إدارة وتحليلات وسجل حجوزات المرضى
router.get('/patients/analytics', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getPatientsAnalytics);
router.get('/patients/most-cancelled', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getMostCancelledPatients);
router.get('/patients', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listPatients);
router.get('/patients/:id/summary', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getPatientDetailsAndSummary);
router.get('/patients/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getPatientDetailsAndSummary);
router.patch('/patients/:id/status', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.togglePatientStatus);

router.get('/providers/availability', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.providerAvailability);
router.get('/doctors/status', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.doctorsStatus);
router.get('/nurses/status', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.nursesStatus);
router.get('/analytics', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.analytics);
router.patch('/providers/:type/:id/toggle-status', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.toggleProviderStatus);

// مسارات استرجاع وإنشاء وتعديل الأطباء والممرضين والخدمات
router.get('/doctors', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listDoctorsForStaff);
router.post('/doctors', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(doctorCreateSchema), staffController.createDoctor);
router.patch('/doctors/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(doctorUpdateSchema), staffController.updateDoctor);
router.get('/nurses', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listNursesForStaff);
router.get('/nurses/top-earners', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getTopEarningNurses);
router.get('/nurses/:id/stats', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.getNurseStats);
router.post('/nurses', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(require('../utils/staffNurseCreateValidate')), staffController.createNurse);
router.patch('/nurses/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW({ ...nurseUpdateSchema, properties: { ...nurseUpdateSchema.properties, governorateId: { type: 'string', minLength: 1 } } }), staffController.updateNurse);

router.get('/nursing-services', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listNursingServices);
router.post('/nursing-services', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(nursingServiceSchema), staffController.createNursingService);
router.patch('/nursing-services/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(nursingServiceSchema), staffController.updateNursingService);
router.get('/nursing-packages', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listNursingPackages);
router.post('/nursing-packages', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(nursingPackageSchema), staffController.createNursingPackage);
router.patch('/nursing-packages/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(nursingPackageSchema), staffController.updateNursingPackage);
router.delete('/nursing-packages/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.deleteNursingPackage);
router.get('/popups', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listPopups);
router.post('/popups', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.createPopup);
router.patch('/popups/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.updatePopup);
router.delete('/popups/:id', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.deletePopup);
router.get('/audit-logs', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listAuditLogsHandler);

// مسارات حسابات الإدارة والاستاف
router.get('/accounts', authMW, checkRoleMW('STAFF', 'ADMIN'), staffController.listStaffAccounts);
router.post('/accounts', authMW, checkRoleMW('STAFF', 'ADMIN'), validateAjvMW(staffAccountSchema), staffController.createStaffOrAdmin);

module.exports = router;
