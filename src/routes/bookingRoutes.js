const express = require('express');
const authMW = require('../middlewares/authMW');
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
  required: ['serviceId', 'when'],
  properties: {
    serviceId: { type: 'string', minLength: 1 },
    when: { enum: ['now', 'day'] },
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    addressId: { type: 'string' },
    period: { type: 'string', maxLength: 30 },
  },
}), bookingController.createNursingRequestHandler);
router.get('/my-bookings', authMW, bookingController.myBookings);
router.get('/my', authMW, bookingController.myBookings);
router.get('/:id', authMW, bookingController.getBookingByIdHandler);

module.exports = router;