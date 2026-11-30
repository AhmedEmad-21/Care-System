// حساب سعر الخدمة التمريضية بعد الخصم.
// discountType: 'percent' أو 'amount' أو null، وdiscountValue رقم موجب.
const computeFinalPrice = (service) => {
  const base = Number((service && service.basePrice) || 0);
  const value = Number((service && service.discountValue) || 0);
  const type = service && service.discountType;
  if (!type || !(value > 0)) return Math.max(0, Math.round(base));
  const discounted = type === 'percent' ? base - (base * value) / 100 : base - value;
  return Math.max(0, Math.round(discounted));
};

const hasDiscount = (service) => {
  const value = Number((service && service.discountValue) || 0);
  return Boolean(service && service.discountType && value > 0);
};

// الشكل اللي بيرجع في الـ API: السعر الأصلي + الخصم + السعر النهائي
const withPriceFields = (service) => {
  if (!service) return service;
  const plain = typeof service.toObject === 'function' ? service.toObject() : { ...service };
  return {
    ...plain,
    basePrice: Number(plain.basePrice || 0),
    discountType: plain.discountType || null,
    discountValue: Number(plain.discountValue || 0),
    hasDiscount: hasDiscount(plain),
    finalPrice: computeFinalPrice(plain),
  };
};

module.exports = { computeFinalPrice, hasDiscount, withPriceFields };
