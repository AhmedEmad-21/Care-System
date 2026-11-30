const jwt = require('jsonwebtoken');
const config = require('../config/appConfig');
const { BadRequestError } = require('../errors/appErrors');
const key = config.securityConfig.jwtSecret;
const signQuote = (data) => jwt.sign({ ...data, purpose: 'nursing-price', tokenType: 'quote' }, key, { expiresIn: '10m', audience: 'nursing-price' });
const readQuote = (token, expected) => {
  let q;
  try { q = jwt.verify(token, key, { audience: 'nursing-price' }); } catch (_) { throw new BadRequestError('انتهت صلاحية السعر. حدّث السعر وحاول تاني'); }
  if (q.purpose !== 'nursing-price' || Object.entries(expected).some(([k,v]) => JSON.stringify(q[k] ?? null) !== JSON.stringify(v ?? null))) {
    throw new BadRequestError('بيانات الحجز اتغيرت. حدّث السعر قبل التأكيد');
  }
  return q;
};
const lockPrice = (booking, servicePrice, fee, kmPct = 10) => {
  booking.priceLocked = true;
  booking.servicePriceSnapshot = Number(servicePrice);
  booking.patientDistanceFee = Number(fee);
  booking.totalCost = Number(servicePrice) + Number(fee);
  booking.kmCommissionPctSnapshot = Number(kmPct);
  booking.platformDistanceSubsidy = Math.max(0, Number(booking.distanceFee || 0) - Number(fee));
};
const updateActualDistance = (booking, pricing) => {
  const { computeDistanceFee } = require('../services/appSettingsService');
  booking.distanceFee = computeDistanceFee(booking.distanceMeters, pricing);
  if (!booking.priceLocked) {
    // Existing bookings become locked at their last agreed total, never rewrite history.
    const oldFee = Math.min(Number(booking.previousDistanceFee ?? booking.distanceFee ?? 0), Number(booking.totalCost || 0));
    lockPrice(booking, Number(booking.totalCost || 0) - oldFee, oldFee, pricing.kmCommissionPct);
  }
  booking.platformDistanceSubsidy = Math.max(0, Number(booking.distanceFee) - Number(booking.patientDistanceFee));
};
module.exports = { signQuote, readQuote, lockPrice, updateActualDistance };
