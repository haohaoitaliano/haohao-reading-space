import "server-only";

import { getStudentCourseList } from "./cloud-course-data";
import { buildStudentCampStats } from "./learning-progress";
import { getRomeDayBounds } from "./student-applause";
import { createSupabaseServerClient } from "./supabase/server";

async function getStudentApplauseStats(userId: string, campId: string) {
  const supabase = await createSupabaseServerClient();
  const { start, end } = getRomeDayBounds();
  const selection = "id, student_submissions!inner(id)";
  const baseQuery = () => supabase
    .from("submission_encouragements")
    .select(selection, { count: "exact", head: true })
    .eq("student_submissions.user_id", userId)
    .eq("student_submissions.camp_id", campId)
    .is("student_submissions.assignment_submission_id", null);
  const [totalResult, todayResult, assignmentsResult] = await Promise.all([
    baseQuery(),
    baseQuery().gte("created_at", start).lt("created_at", end),
    supabase.from("student_assignment_submissions").select("id")
      .eq("user_id", userId).eq("camp_id", campId).is("deleted_at", null),
  ]);
  const ids = (assignmentsResult.data ?? []).map((row) => row.id);
  const batches = Array.from({ length: Math.ceil(ids.length / 50) }, (_, index) => ids.slice(index * 50, (index + 1) * 50));
  const assignmentCounts = await Promise.all(batches.map(async (batch) => {
    const filter = `submission_id.in.(${batch.join(",")}),assignment_submission_id.in.(${batch.join(",")})`;
    const query = () => supabase.from("submission_encouragements")
      .select("id", { count: "exact", head: true }).or(filter);
    const [total, today] = await Promise.all([query(), query().gte("created_at", start).lt("created_at", end)]);
    return { total: total.count ?? 0, today: today.count ?? 0, error: Boolean(total.error || today.error) };
  }));

  return {
    total: (totalResult.count ?? 0) + assignmentCounts.reduce((sum, item) => sum + item.total, 0),
    today: (todayResult.count ?? 0) + assignmentCounts.reduce((sum, item) => sum + item.today, 0),
    error: Boolean(totalResult.error || todayResult.error || assignmentsResult.error || assignmentCounts.some((item) => item.error)),
  };
}

async function getOwnPhotoSubmissionSummaries(userId: string, campId: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("student_photo_submissions")
    .select("course_id, version")
    .eq("user_id", userId)
    .eq("camp_id", campId)
    .is("assignment_submission_id", null)
    .is("deleted_at", null);
  return {
    submissions: (data ?? []).map((row) => ({ courseId: row.course_id, version: row.version })),
    error: Boolean(error),
  };
}

async function getOwnRecordingSubmissionSummaries(userId: string, campId: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("student_submissions")
    .select("id, course_id, version")
    .eq("user_id", userId)
    .eq("camp_id", campId)
    .is("assignment_submission_id", null)
    .is("deleted_at", null);
  return {
    submissions: (data ?? []).map((row) => ({
      id: row.id,
      courseId: row.course_id,
      version: row.version,
    })),
    error: Boolean(error),
  };
}

async function getOwnUnifiedAssignmentSummaries(userId: string, campId: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("student_assignment_submissions")
    .select("id, course_id, version, has_recording, photo_count, text_content")
    .eq("user_id", userId)
    .eq("camp_id", campId)
    .is("deleted_at", null);
  return {
    assignments: (data ?? []).map((row) => ({
      assignmentId: row.id,
      courseId: row.course_id,
      version: row.version,
      hasRecording: row.has_recording,
      photoCount: row.photo_count,
      hasText: Boolean(row.text_content?.trim()),
    })),
    error: Boolean(error),
  };
}

export async function getStudentCampProgress(userId: string) {
  const courseResult = await getStudentCourseList(userId);
  const [submissionResult, photoSubmissionResult, unifiedResult, applauseResult] = courseResult.camp
    ? await Promise.all([
      getOwnRecordingSubmissionSummaries(userId, courseResult.camp.id),
      getOwnPhotoSubmissionSummaries(userId, courseResult.camp.id),
      getOwnUnifiedAssignmentSummaries(userId, courseResult.camp.id),
      getStudentApplauseStats(userId, courseResult.camp.id),
    ])
    : [
      { submissions: [], error: courseResult.state === "database_error" },
      { submissions: [], error: courseResult.state === "database_error" },
      { assignments: [], error: courseResult.state === "database_error" },
      { total: 0, today: 0, error: courseResult.state === "database_error" },
    ];
  const stats = buildStudentCampStats({
    courses: courseResult.courses,
    recordingSubmissions: submissionResult.submissions,
    photoSubmissions: photoSubmissionResult.submissions,
    unifiedAssignments: unifiedResult.assignments.map((assignment) => ({
      courseId: assignment.courseId,
      version: assignment.version,
      hasRecording: assignment.hasRecording,
      photoCount: assignment.photoCount,
      hasText: assignment.hasText,
    })),
  });

  return {
    courseResult,
    submissionResult,
    photoSubmissionResult,
    unifiedResult,
    applauseResult,
    submissionError: submissionResult.error || photoSubmissionResult.error || unifiedResult.error,
    stats,
  };
}
