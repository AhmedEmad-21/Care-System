// For locked nursing prices: patient total never changes. Actual km compensation
// is paid from the platform where it exceeds the patient distance charge.
const splitBooking = (booking, commissionRate, kmCommissionPct = 10) => {
  const total = Number(booking.totalCost || 0);
  const locked = booking.priceLocked && booking.servicePriceSnapshot != null;
  const kmFee = locked ? Math.max(0, Number(booking.distanceFee || 0)) : Math.min(Math.max(Number(booking.distanceFee || 0), 0), total);
  const patientFee = locked ? Number(booking.patientDistanceFee || 0) : kmFee;
  const base = locked ? Number(booking.servicePriceSnapshot) : total - kmFee;
  const rate = Number.isFinite(Number(commissionRate)) ? Number(commissionRate) : 10;
  const kmPct = locked && booking.kmCommissionPctSnapshot != null ? Number(booking.kmCommissionPctSnapshot) : Number(kmCommissionPct);
  const platformBase = base * rate / 100;
  const platformKm = kmFee * kmPct / 100;
  const gross = platformBase + platformKm;
  const adjustment = kmFee - patientFee;
  const subsidy = Math.max(0, adjustment);
  const platform = gross - adjustment;
  return { total, kmFee, patientDistanceFee: patientFee,
    grossPlatformCommission: gross, platformDistanceSubsidy: subsidy,
    platformDistanceAdjustment: adjustment,
    platformCommission: platform, platformKmCommission: platformKm,
    nurseEarnings: base - platformBase + kmFee - platformKm,
    nurseKmEarnings: kmFee - platformKm };
};
module.exports = { splitBooking };
