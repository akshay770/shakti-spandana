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

function availableSlots({ date, durationMinutes, healerId, bookings, now = Date.now() }) {
  const time = "07:00";
  const start = new Date(`${date}T${time}:00`).getTime();
  return start > now && isHealerSlotAvailable({ date, time, durationMinutes, healerId, bookings })
    ? [time]
    : [];
}

module.exports = { availableSlots, isHealerSlotAvailable, overlaps };
