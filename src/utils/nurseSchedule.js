// مواعيد عمل الممرض: نافذة العمل لليوم (من/إلى) + هل الممرض شغال في وقت معين.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const hasWeeklySchedule = (nurse) => Array.isArray(nurse && nurse.weeklySchedule) && nurse.weeklySchedule.length > 0;

// نافذة العمل لليوم (0-6). null = إجازة. لو مفيش جدول أسبوعي بنستخدم offDays + workingHours.
const getDayWindow = (nurse, day) => {
  if (!nurse) return null;
  if (hasWeeklySchedule(nurse)) {
    const entry = nurse.weeklySchedule.find((e) => Number(e.day) === Number(day));
    return entry ? { start: entry.start, end: entry.end } : null;
  }
  if (Array.isArray(nurse.offDays) && nurse.offDays.includes(day)) return null;
  const wh = nurse.workingHours || {};
  return { start: wh.start || '00:00', end: wh.end || '23:59' };
};

// نافذة اليوم تشمل الوقت hhmm ("HH:mm")؟
const windowContains = (window, hhmm) => {
  if (!window) return false;
  if (!hhmm) return true;
  return hhmm >= window.start && hhmm <= window.end;
};

const validateWeeklySchedule = (input) => {
  if (!Array.isArray(input)) return { error: 'مواعيد العمل لازم تكون مصفوفة' };
  const seen = new Set();
  const out = [];
  for (const e of input) {
    const day = Number(e && e.day);
    if (!Number.isInteger(day) || day < 0 || day > 6) return { error: 'اليوم لازم يكون من 0 لـ 6' };
    if (seen.has(day)) return { error: 'يوم مكرر في المواعيد' };
    if (!HHMM.test(String(e.start)) || !HHMM.test(String(e.end))) return { error: 'الوقت لازم يكون بصيغة HH:mm' };
    if (String(e.start) >= String(e.end)) return { error: 'وقت البداية لازم يكون قبل النهاية' };
    seen.add(day);
    out.push({ day, start: String(e.start), end: String(e.end) });
  }
  out.sort((a, b) => a.day - b.day);
  return { value: out };
};

module.exports = { hasWeeklySchedule, getDayWindow, windowContains, validateWeeklySchedule };
