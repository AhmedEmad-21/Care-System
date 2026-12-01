const config = require('../config/appConfig');
const NursingBooking = require('../models/nursingBookingModel');
const Booking = require('../models/bookingModel');

// حالات الحجز اللي لسه ما اكتملتش: بتمنع طلب خدمة تانية في نفس اليوم.
// المكتمل والملغي والمرفوض بيفكوا الحظر.
const INCOMPLETE_STATUSES = ['pending', 'confirmed'];
const SAME_DAY_MESSAGE = 'عندك خدمة في نفس اليوم لسه ما اكتملتش. اطلب الخدمة دي في يوم تاني، أو اطلبها بعد ما الخدمة الحالية تكتمل أو تتلغي.';

const tz = () => (config.appConfig && config.appConfig.timezone) || 'Africa/Cairo';

// تاريخ اليوم بتوقيت القاهرة (YYYY-MM-DD) من أي وقت
const cairoDateString = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));

// بداية ونهاية اليوم بتوقيت القاهرة كـ Date
const cairoDayBounds = (dateStr) => {
  const probe = new Date(`${dateStr}T12:00:00Z`);
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz(), timeZoneName: 'longOffset' })
    .formatToParts(probe).find((p) => p.type === 'timeZoneName').value; // GMT+02:00
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(part);
  const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 120;
  const probeMidnight = new Date(`${dateStr}T00:00:00Z`).getTime() - off * 60000;
  // الإزاحة وقت منتصف الليل ممكن تختلف عن الظهر يوم تغيير التوقيت الصيفي
  const start = new Date(probeMidnight);
  return { start, end: new Date(start.getTime() + 24 * 3600 * 1000) };
};

const assertNoIncompleteSameDay = async ({ patientId, dateStr }) => {
  if (!patientId || !dateStr) return;
  const { start, end } = cairoDayBounds(dateStr);
  const nursing = await NursingBooking.findOne({
    patientId,
    status: { $in: INCOMPLETE_STATUSES },
    $or: [{ requestedDate: dateStr }, { appointmentTime: { $gte: start, $lt: end } }],
  }).select('_id').lean();
  const other = nursing ? null : await Booking.findOne({
    patientId,
    status: { $in: INCOMPLETE_STATUSES },
    appointmentTime: { $gte: start, $lt: end },
  }).select('_id').lean();
  if (nursing || other) {
    const { BadRequestError } = require('../errors/appErrors');
    throw new BadRequestError(SAME_DAY_MESSAGE);
  }
};

module.exports = { assertNoIncompleteSameDay, cairoDateString, cairoDayBounds, INCOMPLETE_STATUSES, SAME_DAY_MESSAGE };
