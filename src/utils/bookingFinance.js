// تقسيم مالي لحجز التمريض: عمولة المنصة على سعر الخدمة بنسبة الممرض،
// وعلى رسوم الكيلومترات الزيادة بنسبة kmCommissionPct (الباقي كله للممرض).
const splitBooking = (booking, commissionRate, kmCommissionPct = 10) => {
  const total = Number(booking.totalCost || 0);
  const kmFee = Math.min(Math.max(Number(booking.distanceFee || 0), 0), total);
  const base = total - kmFee;
  const rate = Number.isFinite(Number(commissionRate)) ? Number(commissionRate) : 10;
  const platformBase = (base * rate) / 100;
  const platformKm = (kmFee * Number(kmCommissionPct)) / 100;
  const platform = platformBase + platformKm;
  return {
    total,
    kmFee,
    platformCommission: platform,
    platformKmCommission: platformKm,
    nurseEarnings: total - platform,
    nurseKmEarnings: kmFee - platformKm,
  };
};

module.exports = { splitBooking };
