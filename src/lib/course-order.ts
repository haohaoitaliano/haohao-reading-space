import { formatDateTimeLocalInZone } from "./course-schedule.ts";

export type OrderCourse = {
  id: string;
  dayNumber: number;
  italianTitle: string;
  chineseTitle: string;
  status: "draft" | "published" | "archived";
  unlockMode: "auto" | "manual";
  unlockAt: string | null;
  unlockOverrideAt: string | null;
  updatedAt: string;
};

export type OrderEntry = { id: string; title?: never } | { id: null; key: string; title: string };

export type OrderCamp = {
  id: string;
  startsAt: string | null;
  timezone: string;
  courseUnlockSchedule: "daily" | "weekdays";
};

export type OrderPreviewRow = {
  entry: OrderEntry;
  oldDay: number | null;
  newDay: number;
  oldUnlockAt: string | null;
  newUnlockAt: string | null;
  newUnlockMode: "auto" | "manual";
};

function addCalendarDays(local: string, days: number) {
  const date = new Date(`${local.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.toISOString().slice(0, 10)}${local.slice(10)}`;
}

function localToInstant(local: string, timeZone: string) {
  const assumed = new Date(`${local}Z`).getTime();
  if (!Number.isFinite(assumed)) return null;
  let instant = assumed;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const observedIso = new Date(instant).toISOString();
    const observed = `${formatDateTimeLocalInZone(observedIso, timeZone)}${observedIso.slice(16, 23)}`;
    const difference = assumed - new Date(`${observed}Z`).getTime();
    if (!difference) return new Date(instant).toISOString();
    instant += difference;
  }
  const resolvedIso = new Date(instant).toISOString();
  return `${formatDateTimeLocalInZone(resolvedIso, timeZone)}${resolvedIso.slice(16, 23)}` === local
    ? new Date(instant).toISOString() : null;
}

export function automaticUnlockAt(camp: OrderCamp, dayNumber: number) {
  if (dayNumber === 0 || !camp.startsAt) return null;
  const localStart = `${formatDateTimeLocalInZone(camp.startsAt, camp.timezone)}${new Date(camp.startsAt).toISOString().slice(16, 23)}`;
  if (!localStart) return null;
  let dayOffset = dayNumber - 1;
  let first = localStart;
  if (camp.courseUnlockSchedule === "weekdays") {
    const startWeekday = new Date(`${localStart.slice(0, 10)}T00:00:00Z`).getUTCDay() || 7;
    first = addCalendarDays(localStart, startWeekday === 6 ? 2 : startWeekday === 7 ? 1 : 0);
    const firstWeekday = new Date(`${first.slice(0, 10)}T00:00:00Z`).getUTCDay() || 7;
    dayOffset += 2 * Math.floor((firstWeekday - 1 + dayOffset) / 5);
  }
  return localToInstant(addCalendarDays(first, dayOffset), camp.timezone);
}

export function getOrderBoundary(courses: OrderCourse[], now: number) {
  return Math.max(0, ...courses.filter((course) =>
    course.dayNumber === 0 || (course.unlockAt && new Date(course.unlockAt).getTime() <= now),
  ).map((course) => course.dayNumber));
}

export function buildCourseOrderPreview(
  courses: OrderCourse[], entries: OrderEntry[], camp: OrderCamp,
  syncUnlockDates: boolean, now: number, meetingDates: string[],
) {
  const byId = new Map(courses.map((course) => [course.id, course]));
  const boundary = getOrderBoundary(courses, now);
  const movable = courses.filter((course) => course.dayNumber > boundary && course.dayNumber > 0);
  const reserved = new Set<number>();
  const occupied = new Set(courses.map((course) => course.dayNumber));
  const maxDay = Math.max(0, ...occupied);
  for (let day = 1; day <= maxDay; day += 1) if (!occupied.has(day)) reserved.add(day);
  const expected = new Set(movable.map((course) => course.id));
  const seen = new Set<string>();
  if (entries.length < movable.length) return { error: "课程列表已变化，请刷新后重试。", rows: [] as OrderPreviewRow[] };
  for (const entry of entries) {
    if (entry.id === null) {
      if (!entry.title.trim()) return { error: "请填写新课程的意大利语标题。", rows: [] as OrderPreviewRow[] };
      if (seen.has(entry.key)) return { error: "新课程重复。", rows: [] as OrderPreviewRow[] };
      seen.add(entry.key);
    } else {
      if (!expected.has(entry.id) || seen.has(entry.id)) return { error: "课程顺序已变化，请刷新后重试。", rows: [] as OrderPreviewRow[] };
      seen.add(entry.id);
    }
  }
  if (movable.some((course) => !seen.has(course.id))) return { error: "课程列表已变化，请刷新后重试。", rows: [] as OrderPreviewRow[] };

  let day = movable.length ? Math.min(...movable.map((course) => course.dayNumber)) : Math.max(1, boundary + 1);
  const rows: OrderPreviewRow[] = [];
  const liveDates = new Set(meetingDates);
  for (const entry of entries) {
    while (reserved.has(day)) day += 1;
    const course = entry.id === null ? null : byId.get(entry.id)!;
    const oldUnlockAt = course?.unlockAt ?? null;
    const newUnlockMode = course?.unlockMode === "manual"
      || (!syncUnlockDates && oldUnlockAt && course?.dayNumber !== day)
      ? "manual" : "auto";
    const newUnlockAt = newUnlockMode === "manual"
      ? oldUnlockAt : automaticUnlockAt(camp, day);
    const newDate = newUnlockAt && formatDateTimeLocalInZone(newUnlockAt, camp.timezone).slice(0, 10);
    const oldDate = oldUnlockAt && formatDateTimeLocalInZone(oldUnlockAt, camp.timezone).slice(0, 10);
    if (newDate && liveDates.has(newDate) && newDate !== oldDate) {
      return { error: `Giorno ${day} 的解锁日期与固定直播（${newDate}）冲突，请调整顺序或解锁设置。`, rows: [] as OrderPreviewRow[] };
    }
    if (course && oldUnlockAt && newUnlockAt
      && new Date(oldUnlockAt).getTime() > now && new Date(newUnlockAt).getTime() <= now) {
      return { error: `Giorno ${day} 会立即解锁，请调整顺序或关闭日期顺延。`, rows: [] as OrderPreviewRow[] };
    }
    if (!course && newUnlockAt && new Date(newUnlockAt).getTime() <= now) {
      return { error: `新课程 Giorno ${day} 会立即解锁，请选择未来的插入位置。`, rows: [] as OrderPreviewRow[] };
    }
    rows.push({ entry, oldDay: course?.dayNumber ?? null, newDay: day,
      oldUnlockAt, newUnlockAt, newUnlockMode });
    day += 1;
  }
  return { error: null, rows };
}
