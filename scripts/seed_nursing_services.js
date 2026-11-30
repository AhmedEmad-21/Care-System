// يضيف/يحدّث خدمات التمريض المنزلي (idempotent: upsert بالاسم). لا يمس أي بيانات أخرى.
// الأسعار مؤقتة: الأعلى من لقطات شاشة أحمد (2026-11-30). تُستبدل بالأسعار الحقيقية من لوحة التحكم.
// الاستخدام: node scripts/seed_nursing_services.js
require('dotenv').config();
const mongoose = require('mongoose');
const NursingService = require('../src/models/nursingServiceModel');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/care-system';

const SERVICES = [
  ['حقن عضل', 'إعطاء حقنة عضلية بالمنزل', 80],
  ['غيار جرح', 'تنظيف وتغيير الضمادات', 150],
  ['حقن وريد', 'إعطاء حقنة وريدية', 100],
  ['تركيب كانيولا', 'تركيب كانيولا وريدية', 150],
  ['كانيولا + تعليق محاليل', 'تركيب وتعليق المحلول الوريدي', 200],
  ['سحب عينة دم', 'سحب عينات وتحاليل بالمنزل', 150],
  ['قياس الضغط', 'قياس ومتابعة ضغط الدم', 100],
  ['قياس السكر', 'قياس السكر بالمنزل', 100],
  ['رسم قلب', 'رسم قلب بالمنزل', 300],
  ['اختبار حساسية', 'اختبار حساسية للأدوية', 100],
  ['تركيب رايل (أنبوبة تغذية)', 'تركيب أنبوبة تغذية', 200],
  ['تركيب قسطرة بولية', 'تركيب قسطرة بولية', 300],
  ['ممرض 12 ساعة', 'رعاية تمريضية 12 ساعة', 300],
  ['جليس 12 ساعة', 'مرافق ورعاية 12 ساعة', 200],
  ['خدمة تمريضية 24 ساعة', 'رعاية تمريضية 24 ساعة', 1000],
  ['علاج طبيعي', 'جلسة علاج طبيعي بالمنزل', 300],
];

(async () => {
  await mongoose.connect(MONGO_URI);
  let i = 0;
  for (const [name, description, basePrice] of SERVICES) {
    await NursingService.updateOne(
      { name },
      { $set: { description, basePrice, isActive: true, sortOrder: ++i }, $setOnInsert: { imageUrl: null } },
      { upsert: true }
    );
  }
  console.log(`Seeded/updated ${SERVICES.length} nursing services.`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
