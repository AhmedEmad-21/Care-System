// ما نعرضش بيانات الممرض للمريض إلا بعد ما ممرض يقبل (أو لو المريض اختاره بالاسم ولسه ما اتحولش).
const sanitizeNursingForPatient = (b) => {
  if (!b) return b;
  const accepted = b.acceptanceStatus === 'accepted' || Boolean(b.acceptedAt)
    || ['confirmed', 'completed'].includes(b.status);
  const requestedStillHis = Boolean(b.requestedByPatient) && !(Number(b.reassignCount || 0) > 0);
  const show = accepted || requestedStillHis;
  const out = { ...b, reassigned: Number(b.reassignCount || 0) > 0 };
  if (b.packageId) out.serviceId = { _id: b.packageId, name: b.packageName, description: (b.packageServices || []).join('، '), basePrice: b.packagePrice };
  if (!show) {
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
