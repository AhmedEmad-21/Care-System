const { withPriceFields, computeFinalPrice, hasDiscount } = require('./nursingServicePricing');

// سعر الباقة = مجموع أسعار الخدمات بعد خصم كل خدمة، وبعدين خصم الباقة الإضافي (لو موجود).
const computePackageTotals = (pkg, services) => {
  const items = Array.isArray(services) ? services : [];
  const baseTotal = items.reduce((sum, s) => sum + Number((s && s.basePrice) || 0), 0);
  const servicesTotal = items.reduce((sum, s) => sum + computeFinalPrice(s), 0);
  const value = Number((pkg && pkg.discountValue) || 0);
  const type = pkg && pkg.discountType;
  let finalPrice = servicesTotal;
  if (type && value > 0) {
    finalPrice = type === 'percent'
      ? servicesTotal - (servicesTotal * value) / 100
      : servicesTotal - value;
  }
  finalPrice = Math.max(0, Math.round(finalPrice));
  return {
    baseTotal: Math.max(0, Math.round(baseTotal)),
    servicesTotal: Math.max(0, Math.round(servicesTotal)),
    finalPrice,
    savings: Math.max(0, Math.round(baseTotal - finalPrice)),
    hasDiscount: finalPrice < baseTotal,
  };
};

// الشكل اللي بيرجع في الـ API للباقة
const withPackagePriceFields = (pkg, services) => {
  if (!pkg) return pkg;
  const plain = typeof pkg.toObject === 'function' ? pkg.toObject() : { ...pkg };
  const items = (Array.isArray(services) ? services : []).map(withPriceFields);
  return {
    ...plain,
    discountType: plain.discountType || null,
    discountValue: Number(plain.discountValue || 0),
    services: items,
    servicesCount: items.length,
    ...computePackageTotals(plain, items),
  };
};

module.exports = { computePackageTotals, withPackagePriceFields, hasDiscount };
