const express = require('express');
const authMW = require('../middlewares/authMW');
const asyncHandler = require('../utils/asyncHandler');
const validateAjvMW = require('../middlewares/validateAjvMW');
const bookingCreateSchema = require('../utils/BookingCreateValidate');
const bookingController = require('../controllers/bookingController');

const router = express.Router();

// تأكد من طباعة Controller للتأكد أنه ليس undefined
// console.log("Booking Controller:", bookingController); 

router.post('/doctor', authMW, validateAjvMW(bookingCreateSchema), bookingController.createDoctorBookingHandler);
router.post('/nursing', authMW, validateAjvMW(require('../utils/nursingBookingValidate')), bookingController.createNursingBookingHandler);
router.post('/nursing-request', authMW, validateAjvMW({
  type: 'object',
  additionalProperties: false,
  required: ['when'],
  oneOf: [{ required: ['serviceId'] }, { required: ['packageId'] }],
  properties: {
    serviceId: { type: 'string', minLength: 1 },
    packageId: { type: 'string', minLength: 1 },
    when: { enum: ['now', 'day'] },
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    addressId: { type: 'string' },
    period: { type: 'string', maxLength: 30 },
    time: { type: 'string', pattern: '^([01]\\d|2[0-3]):(00|30)$' },
  },
}), bookingController.createNursingRequestHandler);
router.get('/my-bookings', authMW, bookingController.myBookings);
router.get('/my', authMW, bookingController.myBookings);
router.get('/:id', authMW, bookingController.getBookingByIdHandler);

// تأكيد المريض لإتمام الزيارة التمريضية (إثبات الإتمام)
router.post('/nursing/:id/confirm-completion', authMW, asyncHandler(async (req, res) => {
  const { confirmNursingCompletion } = require('../services/providerDashboardService');
  const booking = await confirmNursingCompletion({
    patientId: req.user.id || req.user._id,
    bookingId: req.params.id,
  });
  return res.json({ success: true, message: 'تم تأكيد إتمام الزيارة', data: booking });
}));

module.exports = router;