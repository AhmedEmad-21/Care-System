# Nursing v2: current rules (source of truth is the code)

Scope: nursing is enabled. Doctors and AI stay behind feature flags (`src/config/featureFlags.js`).

## Pricing (locked at booking)
- Patient pays: service or package price + fixed visit fee (default 30 EGP, editable from the dashboard via app settings, exposed at `GET /api/app-config/pricing`) + nothing else.
- The quoted price is locked when the booking is created and is not recalculated when a nurse is reassigned.
- Nurse distance bonus: 5 EGP per km beyond the first 5 km (settings: `distanceFeePerKm`, `freeKm`). It is split 90% nurse / 10% platform (`kmCommissionPct`). It does not change what the patient pays.
- Helpers: `src/utils/lockedNursingPrice.js`, `src/utils/nursingAssignmentLedger.js`, `src/utils/bookingFinance.js`.

## Assignment
- "Now" requests auto-assign the nearest available nurse (distance bucket, then rating). Radius settings: `maxNurseDistanceKm`, `autoExpandDistanceKm`.
- "Another day": the patient picks day and time, and the admin assigns according to the nurse's working hours.
- A nurse has a 5 minute acceptance window. Decline or timeout reassigns to the next nurse without double assignment.
- For auto-assigned requests the patient does not see the nurse name until the nurse accepts (also hidden after a decline or reassign). When the patient requests a specific nurse, that nurse is shown as "requested nurse".
- Services: `src/services/nursingDispatchService.js`, `nursingAcceptanceService.js`, `matchingService.js`.

## Not implemented yet
- Governorate scoping (nurse governorate, patient governorate selection, per-governorate filtering). Pending scope approval.

## المحافظات (Governorates)
- الفيوم هي المحافظة الافتراضية (seed تلقائي). الأدمن يضيف محافظات ويفتح/يقفل أي واحدة من `/api/staff/governorates`.
- القفل يمنع الطلبات الجديدة فقط، والحجوزات القديمة تكمل.
- كل ممرض له محافظة خدمة واحدة. المريض يختار محافظته ويقدر يغيرها (`PUT /api/governorates/me`).
- التوزيع (تلقائي، إعادة تعيين بعد الرفض، تعيين الأدمن، ممرض محدد) بيفضل داخل محافظة الطلب.
- لو عنوان الحجز في محافظة غير المختارة: الحجز يتمنع برسالة، من غير تحويل تلقائي.
- الأسعار والخدمات والباقات موحدة. رسوم الزيارة 30 وبونص الكيلو 5 جنيه/كم بعد 5 كم من غير تغيير.
- توافق مع النسخ القديمة: لو المريض ما اختارش محافظة، السلوك القديم كما هو.
- البيانات القديمة ما بتتنقل تلقائي: `GET /api/staff/governorates/review` يعرض غير المربوط، و`POST /api/staff/governorates/assign` يربطه بقرار الأدمن.
