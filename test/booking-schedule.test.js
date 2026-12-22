const test = require("node:test");
const assert = require("node:assert/strict");
const { PACKAGE_TIMES, SESSION_TIMES, availableSlots, isHealerSlotAvailable } = require("../lib/booking-schedule");

const futureDate = "2099-01-05"; // a Monday
const futureMorning = new Date(`${futureDate}T06:00:00`).getTime();
const slots = (options) => availableSlots({ date: futureDate, durationMinutes: 60, healerId: 1, bookings: [], now: futureMorning, ...options });

test("single sessions use five daytime times, Monday to Saturday", () => {
  assert.deepEqual(SESSION_TIMES, ["12:00", "14:00", "15:00", "16:00", "17:00"]);
  for (const durationMinutes of [30, 60, 75]) assert.deepEqual(slots({ durationMinutes }), SESSION_TIMES);
  assert.deepEqual(slots({ date: "2099-01-04" }), [], "2099-01-04 is a Sunday");
});

test("packages use the morning and evening times, Sunday included", () => {
  assert.deepEqual(PACKAGE_TIMES, ["07:00", "08:00", "09:00", "19:00", "20:00"]);
  assert.deepEqual(slots({ isPackage: true }), PACKAGE_TIMES);
  assert.deepEqual(slots({ isPackage: true, date: "2099-01-04", now: 0 }), PACKAGE_TIMES);
});

test("only the times a healer marked are offered", () => {
  assert.deepEqual(slots({ healerTimes: ["12:00", "16:00", "07:00"] }), ["12:00", "16:00"]);
  assert.deepEqual(slots({ healerTimes: ["12:00", "16:00", "07:00"], isPackage: true }), ["07:00"]);
});

test("a booked time is removed for that healer only, and other times stay open", () => {
  const bookings = [{ healer_id: 1, starts_at: `${futureDate}T12:00`, duration_minutes: 60 }];
  assert.deepEqual(slots({ bookings }), ["14:00", "15:00", "16:00", "17:00"]);
  assert.equal(slots({ bookings, healerId: 2 }).length, 5);
  assert.equal(isHealerSlotAvailable({ date: futureDate, time: "12:00", durationMinutes: 60, healerId: 2, bookings }), true);
});

test("times already passed today are not offered", () => {
  const afternoon = new Date(`${futureDate}T14:30:00`).getTime();
  assert.deepEqual(slots({ now: afternoon }), ["15:00", "16:00", "17:00"]);
});
