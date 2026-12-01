const { signQuote, readQuote, lockPrice, updateActualDistance } = require('../utils/lockedNursingPrice');
const mongoose = require('mongoose');
const { resolvePatientScope, tagUntaggedAddresses } = require('./governorateService');
const Nurse = require('../models/nurseModel');
const NursingBooking = require('../models/nursingBookingModel');
const NursingService = require('../models/nursingServiceModel');
const User = require('../models/userModel');
const NursingPackage = require('../models/nursingPackageModel');
const { computePackageTotals } = require('../utils/nursingPackagePricing');
const config = require('../config/appConfig');
const { BadRequestError, NotFoundError } = require('../errors/appErrors');
const { BOOKING_STATUSES } = require('../config/constants');
const { normalizeGeoPoint } = require('../utils/geoPoint');
const { sendNotificationToUser } = require('./notificationService');
const { getTodayDateString } = require('../utils/dateUtils');
const { computeFinalPrice } = require('../utils/nursingServicePricing');
const { getPricing, computeDistanceFee, getNursingSettings } = require('./appSettingsService');
const { startAcceptanceWindow } = require('./nursingAcceptanceService');
const { hasWeeklySchedule, getDayWindow, windowContains } = require('../utils/nurseSchedule');

// سعر الحجز لممرض معيّن: الخدمة + رسوم الكيلومترات الزيادة (+ بونص قديم لو متفعّل)
const computeAssignmentPricing = (service, distanceMeters, pricing) => {
  const meters = Math.round(Number(distanceMeters || 0));
  const distanceFee = computeDistanceFee(meters, pricing);
  const beyondLimit = meters > (Number(pricing.maxNurseDistanceKm || 0) * 1000);
  const nurseBonus = beyondLimit ? Number(pricing.defaultNurseBonus || 0) : 0;
  return { distanceMeters: meters, distanceFee, nurseBonus, totalCost: computeFinalPrice(service) + distanceFee };
};

const primaryAddressOf = (user) => {
  const list = Array.isArray(user.addresses) ? user.addresses : [];
  const primary = list.find((a) => a.isPrimary) || list[0];
  if (primary && primary.location && Array.isArray(primary.location.coordinates)) {
    return { text: primary.text, location: primary.location, governorateId: primary.governorateId || null };
  }
  if (user.location && Array.isArray(user.location.coordinates)) {
    return { text: user.address, location: user.location, governorateId: user.governorateId || null };
  }
  return null;
};

// هل الممرض بيشتغل في الفترة المطلوبة؟ (لو مفيش فترات معرّفة بنعتبره متاح)
const PERIOD_ALIASES = {
  morning: ['صباحي', 'صباح', 'morning'],
  evening: ['مسائي', 'مساء', 'evening'],
  night: ['ليلي', 'ليل', 'night'],
};
const slotMatchesPeriod = (nurse, period) => {
  if (!period) return true;
  const slots = Array.isArray(nurse.workSlots) ? nurse.workSlots : [];
  if (!slots.length) return true;
  const wanted = PERIOD_ALIASES[String(period).toLowerCase()] || [String(period)];
  return slots.some((s) => {
    const label = String((s && s.label) || '').trim();
    if (wanted.includes(label)) return true;
    const start = String((s && s.start) || '');
    const end = String((s && s.end) || '');
    return wanted.some((w) => start.includes(w) || end.includes(w));
  });
};

const isNurseWorkingOn = (nurse, dateStr, day, hhmm = null) => {
  if (!nurse.isAvailable) return false;
  const dayWindow = getDayWindow(nurse, day);
  if (!dayWindow) return false;
  if (hhmm && !windowContains(dayWindow, hhmm)) return false;
  if (Array.isArray(nurse.unavailableDates) && nurse.unavailableDates.includes(dateStr)) return false;
  return true;
};

const withinWorkingHours = (nurse, now = new Date()) => {
  const hhmm = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: config.appConfig.timezone });
  if (hasWeeklySchedule(nurse)) {
    const dayName = now.toLocaleDateString('en-US', { weekday: 'short', timeZone: config.appConfig.timezone });
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(dayName);
    return windowContains(getDayWindow(nurse, day), hhmm);
  }
  const wh = nurse.workingHours || {};
  if (!wh.start || !wh.end) return true;
  return hhmm >= wh.start && hhmm <= wh.end;
};

// أقرب الممرضين المتاحين لموقع معين (مرتبين بالمسافة ثم التقييم)
const findNearbyAvailableNurses = async ({ location, dateStr, excludeIds = [], limit = 20, checkHours = false, period = null, maxDistanceMeters = null, timeStr = null, governorateId = null }) => {
  const day = new Date(dateStr).getDay();
  const rows = await Nurse.aggregate([
    {
      $geoNear: {
        near: location,
        distanceField: 'distanceMeters',
        maxDistance: maxDistanceMeters || config.securityConfig.geoSearchRadiusMeters,
        spherical: true,
        query: { isAvailable: true, ...(governorateId ? { governorateId: new mongoose.Types.ObjectId(String(governorateId)) } : {}), _id: { $nin: excludeIds.map((i) => new mongoose.Types.ObjectId(String(i))) } },
      },
    },
    { $limit: 100 },
  ]);
  const eligible = rows.filter((n) => isNurseWorkingOn(n, dateStr, day, timeStr) && (!checkHours || withinWorkingHours(n)));
  // كسر التعادل الثالث: أقل عدد طلبات معلقة/مؤكدة لنفس اليوم
  const load = new Map();
  if (eligible.length > 1) {
    const counts = await NursingBooking.aggregate([
      { $match: { nurseId: { $in: eligible.map((n) => n._id) }, requestedDate: dateStr, status: { $in: [BOOKING_STATUSES.PENDING, BOOKING_STATUSES.CONFIRMED] } } },
      { $group: { _id: '$nurseId', c: { $sum: 1 } } },
    ]);
    counts.forEach((r) => load.set(String(r._id), r.c));
  }
  return eligible
    .map((n) => ({ ...n, todayLoad: load.get(String(n._id)) || 0 }))
    .sort((a, b) => Math.round(a.distanceMeters / 500) - Math.round(b.distanceMeters / 500)
      || (b.rating || 0) - (a.rating || 0) || a.todayLoad - b.todayLoad)
    .slice(0, limit);
};

const notifyNurse = async (nurse, booking, title, body) => {
  try {
    let userId = nurse.userId;
    if (!userId && nurse.phoneNumber) {
      const u = await User.findOne({ phoneNumber: nurse.phoneNumber }).select('_id').lean();
      userId = u && u._id;
    }
    if (!userId) return;
    await sendNotificationToUser({
      userId, title, body, type: 'booking',
      data: { bookingId: String(booking._id), bookingNumber: String(booking.bookingNumber || ''), type: 'nursing' },
    });
  } catch (e) {
    console.error('Failed to notify nurse:', e.message);
  }
};

// طلب خدمة تمريض بدون اختيار ممرض.
// when = 'now': تعيين تلقائي لأقرب ممرض متاح. when = 'day': يُسجل بدون ممرض ويُعيَّن لاحقاً.
const { assertNoIncompleteSameDay, cairoDateString } = require('./sameDayRule');

const createNursingRequest = async ({ patientId, serviceId, packageId, when, date, addressId, period = null, time = null, quoteOnly = false, quoteToken = null }) => {
  const user = await User.findById(patientId).lean();
  if (!user) throw new NotFoundError('User not found');
  if (user.accountStatus === 'suspended') throw new BadRequestError('الحساب موقوف');

  let service;
  let packageFields = {};
  if (packageId) {
    const pkg = await NursingPackage.findById(packageId).populate('serviceIds').lean();
    if (!pkg || !pkg.isActive || !pkg.serviceIds.length || pkg.serviceIds.some(s => !s.isActive)) {
      throw new NotFoundError('الباقة غير متاحة');
    }
    const total = computePackageTotals(pkg, pkg.serviceIds).finalPrice;
    service = { basePrice: total };
    packageFields = { packageId: pkg._id, packageName: pkg.name, packageServices: pkg.serviceIds.map(s => s.name), packagePrice: total };
  } else {
    service = await NursingService.findById(serviceId).lean();
    if (!service || !service.isActive) throw new NotFoundError('الخدمة غير متاحة');
  }

  let addr = null;
  if (addressId) {
    const a = (user.addresses || []).find((x) => String(x._id) === String(addressId));
    if (a && a.location) addr = { text: a.text, location: a.location, governorateId: a.governorateId || null };
  }
  addr = addr || primaryAddressOf(user);
  if (!addr) throw new BadRequestError('يرجى إضافة عنوان وتحديده على الخريطة أولاً');

  // عنوان قديم من غير محافظة (اتسجل قبل اختيار المحافظة): نثبّت عليه محافظة المريض بدل ما نوقف الحجز
  if (!addr.governorateId && user.governorateId) {
    await tagUntaggedAddresses({ userId: user._id, governorateId: user.governorateId, addressId });
    addr = { ...addr, governorateId: user.governorateId };
  }

  // نطاق المحافظة (لو المريض اختار محافظة): الخدمة مفعّلة + عنوان الحجز في نفس المحافظة
  const govScope = await resolvePatientScope({ user, address: addr });
  const governorateId = govScope ? govScope._id : null;
  const requestLocation = normalizeGeoPoint(addr.location, 'requestLocation');
  const todayStr = cairoDateString(new Date());

  // قاعدة اليوم الواحد: خدمة غير مكتملة في نفس اليوم (بتوقيت القاهرة) بتمنع طلب تاني
  await assertNoIncompleteSameDay({
    patientId,
    dateStr: when === 'now' ? todayStr : (/^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : null),
  });

  const scope = { patientId: String(patientId), serviceId: serviceId || null, packageId: packageId || null, when, date: date || null, time: time || null, address: requestLocation.coordinates };
  const lockedQuote = quoteToken ? readQuote(quoteToken, scope) : null;
  if (when === 'now') {
    const pricing = await getPricing();
    const maxMeters = Number(pricing.maxNurseDistanceKm || 0) * 1000;
    let [nurse] = await findNearbyAvailableNurses({
      location: requestLocation, dateStr: todayStr, checkHours: true, limit: 1,
      period, maxDistanceMeters: maxMeters > 0 ? maxMeters : null, governorateId,
    });
    if (!nurse && Number(pricing.autoExpandDistanceKm || 0) > Number(pricing.maxNurseDistanceKm || 0)) {
      [nurse] = await findNearbyAvailableNurses({
        location: requestLocation, dateStr: todayStr, checkHours: true, limit: 1,
        period, maxDistanceMeters: Number(pricing.autoExpandDistanceKm) * 1000, governorateId,
      });
    }
    if (!nurse) throw new BadRequestError('لا يوجد ممرض متاح الآن. يمكنك طلب الخدمة ليوم آخر');
    const distanceFee = computeDistanceFee(nurse.distanceMeters, pricing);
    const beyondLimit = Number(nurse.distanceMeters || 0) > (Number(pricing.maxNurseDistanceKm || 0) * 1000);
    const nurseBonus = beyondLimit ? Number(pricing.defaultNurseBonus || 0) : 0;
    if (quoteOnly) {
      const price = computeFinalPrice(service);
      return { servicePrice: price, distanceFee: pricing.patientVisitFee, totalCost: price + pricing.patientVisitFee, quoteToken: signQuote({ ...scope, servicePrice: price, distanceFee: pricing.patientVisitFee, kmPct: pricing.kmCommissionPct }) };
    }
    const priceFields = {};
    lockPrice(priceFields, lockedQuote ? lockedQuote.servicePrice : computeFinalPrice(service), lockedQuote ? lockedQuote.distanceFee : pricing.patientVisitFee, lockedQuote ? lockedQuote.kmPct : pricing.kmCommissionPct);
    priceFields.platformDistanceSubsidy = Math.max(0, distanceFee - priceFields.patientDistanceFee);
    const booking = await NursingBooking.create({
      patientId, nurseId: nurse._id, serviceId, ...packageFields, requestLocation, addressText: addr.text, governorateId,
      mode: 'now', requestedDate: todayStr, autoAssigned: true, assignedAt: new Date(),
      distanceFee, distanceMeters: Math.round(Number(nurse.distanceMeters || 0)), nurseBonus,
      totalCost: computeFinalPrice(service) + distanceFee,
      status: BOOKING_STATUSES.PENDING, ...priceFields,
    });
    const nursingSettings = await getNursingSettings();
    await startAcceptanceWindow(booking, nursingSettings.acceptTimeoutMinutes);
    await notifyNurse(
      nurse,
      booking,
      'طلب خدمة تمريضية فوري',
      `طلب جديد رقم #${booking.bookingNumber} قريب منك. عندك ${nursingSettings.acceptTimeoutMinutes} دقايق للقبول قبل ما يتحول لممرض تاني.`
    );
    return booking;
  }

  let dayEstimatedFee = 0;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestError('يرجى تحديد يوم الطلب');
  if (date < todayStr) throw new BadRequestError('لا يمكنك الحجز بتاريخ قديم');
  if (time) {
    if (!/^([01]\d|2[0-3]):(00|30)$/.test(time)) throw new BadRequestError('الوقت لازم يكون ساعة أو نص ساعة');
    if (date === todayStr) {
      const nowHHmm = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: config.appConfig.timezone });
      if (time <= nowHHmm) throw new BadRequestError('اختار وقت قادم');
    }
    // لازم يكون في ممرض شغال في اليوم ده والوقت ده (من مواعيد عمله) جوه نطاق الخدمة
    const pricing = await getPricing();
    const maxM = Number(pricing.autoExpandDistanceKm || pricing.maxNurseDistanceKm || 0) * 1000;
    const avail = await findNearbyAvailableNurses({
      location: requestLocation, dateStr: date, timeStr: time, limit: 1,
      maxDistanceMeters: maxM > 0 ? maxM : null, governorateId,
    });
    if (!avail.length) throw new BadRequestError('مفيش ممرض متاح في الوقت ده، اختار وقت تاني');
    dayEstimatedFee = computeDistanceFee(avail[0].distanceMeters, pricing);
  }
  const dayPricing = await getPricing();
  const dayFields = {};
  lockPrice(dayFields, lockedQuote ? lockedQuote.servicePrice : computeFinalPrice(service), lockedQuote ? lockedQuote.distanceFee : dayPricing.patientVisitFee, lockedQuote ? lockedQuote.kmPct : dayPricing.kmCommissionPct);
  if (quoteOnly) return { servicePrice: dayFields.servicePriceSnapshot, distanceFee: dayFields.patientDistanceFee, totalCost: dayFields.totalCost, quoteToken: signQuote({ ...scope, servicePrice: dayFields.servicePriceSnapshot, distanceFee: dayFields.patientDistanceFee, kmPct: dayFields.kmCommissionPctSnapshot }) };
  return NursingBooking.create({
    patientId, nurseId: null, serviceId, ...packageFields, requestLocation, addressText: addr.text, governorateId,
    mode: 'day', requestedDate: date, requestedTime: time || null, period: period || null,
    totalCost: computeFinalPrice(service), status: BOOKING_STATUSES.PENDING, ...dayFields,
  });
};

// تعيين ممرض لطلب "يوم آخر" من لوحة التحكم
const assignNurseToBooking = async ({ bookingId, nurseId }) => {
  const booking = await NursingBooking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');
  if (booking.status !== BOOKING_STATUSES.PENDING) throw new BadRequestError('لا يمكن تعيين ممرض لحجز غير معلق');
  const nurse = await Nurse.findById(nurseId).lean();
  if (!nurse) throw new NotFoundError('Nurse not found');
  // طلب مقيّد بمحافظة: التعيين اليدوي لازم يكون لممرض نفس المحافظة
  if (booking.governorateId && String(nurse.governorateId || '') !== String(booking.governorateId)) {
    throw new BadRequestError('الممرض ده مش في نفس محافظة الطلب');
  }
  const dateStr = booking.requestedDate || getTodayDateString(new Date());
  if (!isNurseWorkingOn(nurse, dateStr, new Date(dateStr).getDay(), booking.requestedTime || null)) {
    throw new BadRequestError(booking.requestedTime ? 'الممرض غير متاح في اليوم والوقت ده' : 'الممرض غير متاح في هذا اليوم');
  }
  if (booking.requestLocation && nurse.location) {
    const { distanceBetweenMeters } = require('../utils/nursingDistance');
    const pricing = await getPricing();
    const oldFee = booking.distanceFee;
    if (!booking.priceLocked) lockPrice(booking, Number(booking.totalCost || 0) - Number(oldFee || 0), oldFee || 0, pricing.kmCommissionPct);
    booking.distanceMeters = distanceBetweenMeters(booking.requestLocation, nurse.location);
    updateActualDistance(booking, pricing);
  }
  booking.nurseId = nurse._id;
  booking.assignedAt = new Date();
  await booking.save();
  const nursingSettings = await getNursingSettings();
  await startAcceptanceWindow(booking, nursingSettings.acceptTimeoutMinutes);
  await notifyNurse(
    nurse,
    booking,
    'تم تعيين طلب لك',
    `طلب #${booking.bookingNumber} بتاريخ ${dateStr}. عندك ${nursingSettings.acceptTimeoutMinutes} دقايق للقبول.`
  );
  try {
    await sendNotificationToUser({
      userId: booking.patientId, title: 'جاري تأكيد ممرض لطلبك', body: `تم ترشيح ممرض لطلبك #${booking.bookingNumber} وبننتظر تأكيده، وهنبلغك أول ما يقبل.`,
      type: 'booking', data: { bookingId: String(booking._id), type: 'nursing' },
    });
  } catch (e) { console.error('Failed to notify patient:', e.message); }
  return booking;
};

module.exports = { computeAssignmentPricing, createNursingRequest, assignNurseToBooking, findNearbyAvailableNurses, primaryAddressOf, slotMatchesPeriod };
