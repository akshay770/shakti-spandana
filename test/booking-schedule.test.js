const test = require("node:test");
const assert = require("node:assert/strict");
const { availableSlots, isHealerSlotAvailable } = require("../lib/booking-schedule");

const futureDate = "2099-01-05";
const futureMorning = new Date(`${futureDate}T06:00:00`).getTime();

test("offers the daily 7 AM start for every configured service duration", () => {
  assert.deepEqual(
    availableSlots({
      date: futureDate,
      durationMinutes: 60,
      healerId: 1,
      bookings: [],
      now: futureMorning,
    }),
    ["07:00"],
  );
  assert.deepEqual(availableSlots({
    date: futureDate,
    durationMinutes: 75,
    healerId: 1,
    bookings: [],
    now: futureMorning,
  }), ["07:00"]);
});

test("a booked healer slot stays available for another healer", () => {
  const bookings = [{
    healer_id: 1,
    starts_at: `${futureDate}T07:00`,
    duration_minutes: 60,
  }];
  assert.equal(isHealerSlotAvailable({
    date: futureDate,
    time: "07:00",
    durationMinutes: 60,
    healerId: 1,
    bookings,
  }), false);
  assert.equal(isHealerSlotAvailable({
    date: futureDate,
    time: "07:00",
    durationMinutes: 60,
    healerId: 2,
    bookings,
  }), true);
});
