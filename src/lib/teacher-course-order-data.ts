import "server-only";

import type { OrderCamp, OrderCourse } from "./course-order";
import { createSupabaseServerClient } from "./supabase/server";

export type OrderMeeting = { id: string; scheduledAt: string };

export async function getAdminCourseOrderData(campId: string) {
  const now = Date.now();
  const supabase = await createSupabaseServerClient();
  const [campResult, coursesResult, scheduleResult, meetingsResult] = await Promise.all([
    supabase.from("camps").select("id, starts_at, timezone, course_unlock_schedule")
      .eq("id", campId).maybeSingle(),
    supabase.from("courses")
      .select("id, camp_id, day_number, italian_title, chinese_title, status, unlock_mode, unlock_at, updated_at")
      .eq("camp_id", campId).order("day_number", { ascending: true }),
    supabase.rpc("get_course_schedule", { target_camp_id: campId }),
    supabase.from("weekly_meetings").select("id, scheduled_at")
      .eq("camp_id", campId),
  ]);
  if (campResult.error || coursesResult.error || scheduleResult.error || meetingsResult.error || !campResult.data) {
    return { error: true, camp: null, courses: [] as OrderCourse[], meetings: [] as OrderMeeting[], now };
  }
  const camp = {
    id: campResult.data.id,
    startsAt: campResult.data.starts_at,
    timezone: campResult.data.timezone,
    courseUnlockSchedule: campResult.data.course_unlock_schedule === "weekdays" ? "weekdays" : "daily",
  } satisfies OrderCamp;
  const schedule = new Map(((scheduleResult.data ?? []) as Array<{ id: string; effective_unlock_at: string | null }>)
    .map((row) => [row.id, row.effective_unlock_at]));
  const courses = ((coursesResult.data ?? []) as Array<{
    id: string; day_number: number; italian_title: string; chinese_title: string | null;
    status: OrderCourse["status"]; unlock_mode: OrderCourse["unlockMode"];
    unlock_at: string | null; updated_at: string;
  }>).map((row) => ({
    id: row.id,
    dayNumber: row.day_number,
    italianTitle: row.italian_title,
    chineseTitle: row.chinese_title ?? "",
    status: row.status,
    unlockMode: row.unlock_mode,
    unlockAt: schedule.get(row.id) ?? null,
    unlockOverrideAt: row.unlock_at,
    updatedAt: row.updated_at,
  } satisfies OrderCourse));
  if (schedule.size !== courses.length || courses.some((course) => !schedule.has(course.id))) {
    return { error: true, camp: null, courses: [] as OrderCourse[], meetings: [] as OrderMeeting[], now };
  }
  const meetings = ((meetingsResult.data ?? []) as Array<{ id: string; scheduled_at: string }>)
    .map((row) => ({ id: row.id, scheduledAt: row.scheduled_at }));
  return { error: false, camp, courses, meetings, now };
}
