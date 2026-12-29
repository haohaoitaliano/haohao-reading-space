"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import type { OrderCamp, OrderCourse, OrderEntry, OrderPreviewRow } from "@/lib/course-order";
import type { OrderMeeting } from "@/lib/teacher-course-order-data";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function saveCourseOrder(input: {
  camp: OrderCamp;
  courses: OrderCourse[];
  meetings: OrderMeeting[];
  entries: OrderEntry[];
  preview: OrderPreviewRow[];
  syncUnlockDates: boolean;
}) {
  await requireAdmin();
  if (!input.camp?.id || !Array.isArray(input.courses) || !Array.isArray(input.meetings)
    || !Array.isArray(input.entries) || !Array.isArray(input.preview)
    || input.entries.length !== input.preview.length || input.entries.length > 500) {
    return { success: false, message: "课程顺序数据不完整，请刷新后重试。" };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("reorder_courses_admin", {
    target_camp_id: input.camp.id,
    expected_camp: input.camp,
    expected_courses: input.courses,
    expected_meetings: input.meetings,
    ordered_entries: input.entries,
    expected_preview: input.preview.map((row) => ({
      id: row.entry.id, key: row.entry.id === null ? row.entry.key : null,
      oldUnlockAt: row.oldUnlockAt, newDay: row.newDay,
      newUnlockAt: row.newUnlockAt, newUnlockMode: row.newUnlockMode,
    })),
    sync_unlock_dates: input.syncUnlockDates,
  });
  if (error) return { success: false, message: "保存失败：课程或排期可能已变化，请刷新后重新预览。" };
  const saved = (data ?? []) as Array<{ dayNumber: number }>;
  revalidatePath("/teacher/courses");
  revalidatePath("/teacher/courses/order");
  revalidatePath("/courses");
  revalidatePath("/home");
  revalidatePath("/progress");
  revalidatePath("/my-work");
  for (const day of new Set([...input.courses.map((course) => course.dayNumber), ...saved.map((row) => row.dayNumber)])) {
    revalidatePath(`/courses/giorno-${day}`);
  }
  return { success: true, message: "课程顺序已保存。" };
}
