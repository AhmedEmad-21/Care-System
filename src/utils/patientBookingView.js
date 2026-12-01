// ما نعرضش بيانات الممرض للمريض إلا بعد ما ممرض يقبل (أو لو المريض اختاره بالاسم ولسه ما اتحولش).
// استثناء: اسم الممرض اللي الطلب مستني قبوله دلوقتي بيتعرض للمريض (pendingNurseName) من غير باقي بياناته.
const sanitizeNursingForPatient = (b) => {
  if (!b) return b;
  const accepted = b.acceptanceStatus === 'accepted' || Boolean(b.acceptedAt)
    || ['confirmed', 'completed'].includes(b.status);
  const requestedStillHis = Boolean(b.requestedByPatient) && !(Number(b.reassignCount || 0) > 0);
  const show = accepted || requestedStillHis;
  const out = { ...b, reassigned: Number(b.reassignCount || 0) > 0 };
  if (b.packageId) out.serviceId = { _id: b.packageId, name: b.packageName, description: (b.packageServices || []).join('، '), basePrice: b.packagePrice };
  if (!show) {
    // عرض نشط: الطلب قيد الانتظار عند ممرض بعينه ولسه ماقبلش/مارفضش
    const hasPendingOffer = b.status === 'pending'
      && b.acceptanceStatus === 'pending'
      && b.nurseId && typeof b.nurseId === 'object'
      && typeof b.nurseId.name === 'string' && b.nurseId.name.trim().length > 0;
    if (hasPendingOffer) out.pendingNurseName = b.nurseId.name.trim();
    out.nurseId = null;
    out.searchingForNurse = b.status === 'pending';
  } else {
    out.searchingForNurse = false;
  }
  delete out.assignmentHistory;
  delete out.rejectedNurseIds;
  return out;
};

module.exports = { sanitizeNursingForPatient };
