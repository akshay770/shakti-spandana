function overlaps(booking, start, durationMinutes) {
  const otherStart = new Date(`${booking.starts_at}:00`).getTime();
  const otherEnd = otherStart + booking.duration_minutes * 60 * 1000;
  const end = start + durationMinutes * 60 * 1000;
  return start < otherEnd && end > otherStart;
}

function isHealerSlotAvailable({ date, time, durationMinutes, healerId, bookings }) {
  const start = new Date(`${date}T${time}:00`).getTime();
  if (!Number.isFinite(start)) return false;
  return !bookings.some((booking) =>
    (booking.healer_id === null || Number(booking.healer_id) === Number(healerId)) &&
    overlaps(booking, start, durationMinutes)
  );
}

// Single sessions start at these times, Monday to Saturday.
const SESSION_TIMES = ["12:00", "14:00", "15:00", "16:00", "17:00"];
// Packages run every day, Sunday included, at the same time for all their days.
const PACKAGE_TIMES = ["07:00", "08:00", "09:00", "19:00", "20:00"];
const ALL_TIMES = [...SESSION_TIMES, ...PACKAGE_TIMES].sort();

function isWorkingDay(date) {
  const day = new Date(`${date}T12:00:00`).getDay();
  return Number.isFinite(day) && day !== 0;
}

// healerTimes lists the times the healer has marked themselves available; empty means every time.
function availableSlots({ date, durationMinutes, healerId, bookings, now = Date.now(), isPackage = false, healerTimes = [] }) {
  if (!isPackage && !isWorkingDay(date)) return [];
  return (isPackage ? PACKAGE_TIMES : SESSION_TIMES).filter((time) =>
    (!healerTimes.length || healerTimes.includes(time)) &&
    new Date(`${date}T${time}:00`).getTime() > now &&
    isHealerSlotAvailable({ date, time, durationMinutes, healerId, bookings }));
}

function addDays(date, count) {
  const day = new Date(`${date}T12:00:00`);
  day.setDate(day.getDate() + count);
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
}

module.exports = { ALL_TIMES, PACKAGE_TIMES, SESSION_TIMES, addDays, availableSlots, isHealerSlotAvailable, isWorkingDay, overlaps };
