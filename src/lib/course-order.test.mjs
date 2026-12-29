import assert from "node:assert/strict";
import test from "node:test";
import { automaticUnlockAt, buildCourseOrderPreview, getOrderBoundary } from "./course-order.ts";

const camp = {
  id: "camp-1", startsAt: "2026-03-26T04:00:00Z", timezone: "Europe/Rome",
  courseUnlockSchedule: "weekdays",
};
const courses = [
  { id: "intro", dayNumber: 0, italianTitle: "Benvenuti", chineseTitle: "", status: "published",
    unlockMode: "auto", unlockAt: "2026-03-20T04:00:00Z", unlockOverrideAt: null, updatedAt: "2026-03-20T04:00:00Z" },
  ...[1, 2, 4, 5].map((day) => ({
    id: `c${day}`, dayNumber: day, italianTitle: `Course ${day}`, chineseTitle: "", status: "published",
    unlockMode: "auto", unlockAt: automaticUnlockAt(camp, day), unlockOverrideAt: null,
    updatedAt: "2026-03-20T04:00:00Z",
  })),
];
const now = new Date("2026-03-28T12:00:00Z").getTime();

test("weekday preview preserves local hour across DST and leaves vacant Giorno untouched", () => {
  assert.equal(automaticUnlockAt(camp, 3), "2026-03-30T03:00:00.000Z");
  assert.equal(getOrderBoundary(courses, now), 2);
  const entries = [{ id: null, key: "new", title: "Una nuova lezione" }, { id: "c4" }, { id: "c5" }];
  const result = buildCourseOrderPreview(courses, entries, camp, true, now, ["2026-03-30"]);
  assert.equal(result.error, null);
  assert.deepEqual(result.rows.map((row) => row.newDay), [4, 5, 6]);
  assert.equal(result.rows[0].newUnlockAt, "2026-03-31T03:00:00.000Z");
  assert.equal(result.rows[1].newUnlockAt, "2026-04-01T03:00:00.000Z");
});

test("moving courses without date sync keeps their effective times via manual overrides", () => {
  const result = buildCourseOrderPreview(courses, [{ id: "c5" }, { id: "c4" }], camp, false, now, []);
  assert.equal(result.error, null);
  assert.deepEqual(result.rows.map((row) => row.newDay), [4, 5]);
  assert.deepEqual(result.rows.map((row) => row.newUnlockMode), ["manual", "manual"]);
  assert.equal(result.rows[0].newUnlockAt, courses[4].unlockAt);
  assert.equal(result.rows[1].newUnlockAt, courses[3].unlockAt);
});

test("manual unlock dates remain fixed when automatic dates are synchronized", () => {
  const manual = courses.map((course) => course.id === "c5" ? {
    ...course, unlockMode: "manual", unlockAt: "2026-04-04T03:00:00Z",
    unlockOverrideAt: "2026-04-04T03:00:00Z",
  } : course);
  const result = buildCourseOrderPreview(manual, [{ id: "c5" }, { id: "c4" }], camp, true, now, []);
  assert.equal(result.error, null);
  assert.equal(result.rows[0].newUnlockMode, "manual");
  assert.equal(result.rows[0].newUnlockAt, "2026-04-04T03:00:00Z");
  assert.equal(result.rows[1].newUnlockMode, "auto");
});

test("daily camps keep their local unlock hour after the DST change", () => {
  const daily = { ...camp, courseUnlockSchedule: "daily" };
  assert.equal(automaticUnlockAt(daily, 4), "2026-03-29T03:00:00.000Z");
});

test("preview blocks newly scheduled courses on fixed live dates", () => {
  const result = buildCourseOrderPreview(courses,
    [{ id: null, key: "new", title: "Nuova" }, { id: "c4" }, { id: "c5" }],
    camp, true, now, ["2026-03-31"]);
  assert.match(result.error, /固定直播/);
});

test("Giorno 0 and already unlocked courses cannot enter the reorder payload", () => {
  const result = buildCourseOrderPreview(courses, [{ id: "c1" }, { id: "c4" }, { id: "c5" }],
    camp, true, now, []);
  assert.match(result.error, /课程顺序已变化/);
});
