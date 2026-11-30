// يضيف/يحدّث خدمات التمريض المنزلي (idempotent: upsert بالاسم). لا يمس أي بيانات أخرى.
// الأسعار مؤقتة: الأعلى من لقطات شاشة أحمد (2026-11-30). تُستبدل بالأسعار الحقيقية من لوحة التحكم.
// الصور: Pexels License (مجانية للاستخدام التجاري، بدون إلزام بالإسناد) — رقم الصورة هو رقم صفحة المصدر:
// https://www.pexels.com/photo/<id>/   والرابط المباشر: https://images.pexels.com/photos/<id>/pexels-photo-<id>.jpeg
// كل الخدمات بقى ليها صورة (Pexels License) — آخر دفعة: اختبار حساسية 5473184، رايل 6010882، قسطرة بولية 35569035، حقنة شرجية 36402310.
// الاستخدام: node scripts/seed_nursing_services.js
require('dotenv').config();
const mongoose = require('mongoose');
const NursingService = require('../src/models/nursingServiceModel');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/care-system';

const pexels = (id) => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=600`;

// [الاسم, الوصف, السعر الأصلي, رقم صورة Pexels أو null]
const SERVICES = [
  ['حقن عضل', 'إعطاء حقنة عضلية بالمنزل', 80, '8830485'],
  ['غيار جرح', 'تنظيف وتغيير الضمادات', 150, '6520179'],
  ['حقن وريد', 'إعطاء حقنة وريدية', 100, '6753457'],
  ['تركيب كانيولا', 'تركيب كانيولا وريدية', 150, '18197018'],
  ['كانيولا + تعليق محاليل', 'تركيب وتعليق المحلول الوريدي', 200, '7563010'],
  ['سحب عينة دم', 'سحب عينات وتحاليل بالمنزل', 150, '6629402'],
  ['قياس الضغط', 'قياس ومتابعة ضغط الدم', 100, '7659564'],
  ['قياس السكر', 'قياس السكر بالمنزل', 100, '7653134'],
  ['رسم قلب', 'رسم قلب بالمنزل', 300, '9408870'],
  ['اختبار حساسية', 'اختبار حساسية للأدوية', 100, '5473184'],
  ['تركيب رايل (أنبوبة تغذية)', 'تركيب أنبوبة تغذية', 200, '6010882'],
  ['تركيب قسطرة بولية', 'تركيب قسطرة بولية', 300, '35569035'],
  ['إعطاء حقنة شرجية علاجية', 'حقنة شرجية علاجية بالمنزل', 100, '36402310'],
  ['ممرض 12 ساعة', 'رعاية تمريضية 12 ساعة', 300, '3985292'],
  ['جليس 12 ساعة', 'مرافق ورعاية 12 ساعة', 200, '29372724'],
  ['خدمة تمريضية 24 ساعة', 'رعاية تمريضية 24 ساعة', 1000, '5875563'],
  ['علاج طبيعي', 'جلسة علاج طبيعي بالمنزل', 300, '20860594'],
];

(async () => {
  await mongoose.connect(MONGO_URI);
  let i = 0;
  for (const [name, description, basePrice, imageId] of SERVICES) {
    await NursingService.updateOne(
      { name },
      {
        $set: {
          description,
          basePrice,
          imageUrl: imageId ? pexels(imageId) : null,
          isActive: true,
          sortOrder: ++i,
        },
        // الخصم بيتظبط من لوحة التحكم — السيد مش بيمسح خصم موجود
        $setOnInsert: { discountType: null, discountValue: 0 },
      },
      { upsert: true }
    );
  }
  console.log(`Seeded/updated ${SERVICES.length} nursing services.`);
  await mongoose.disconnect();
})().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
