import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { countSubmissionCommentsByTarget } from "./circle-submission";
import { STUDENT_PHOTO_BUCKET, STUDENT_PHOTO_SIGNED_URL_SECONDS } from "./student-photo";
import { createSupabaseServerClient } from "./supabase/server";
import { getVisibleIdentityLabels } from "./identity-label-data";

type PhotoRow = {
  id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  position: number;
  is_active?: boolean;
};

type PhotoSubmissionRow = {
  id: string;
  camp_id: string;
  course_id: string;
  user_id: string;
  student_display_name: string;
  version: number;
  created_at: string;
  courses: { day_number: number; italian_title: string } | null;
  student_submission_photos: PhotoRow[];
};

type UnifiedAssignmentRow = {
  id: string;
  camp_id: string;
  course_id: string;
  user_id: string;
  student_display_name: string;
  version: number;
  visibility: "public" | "teacher_only";
  has_recording: boolean;
  text_content: string;
  edited_at: string | null;
  created_at: string;
  courses: { day_number: number; italian_title: string } | null;
  student_photo_submissions:
    | { student_submission_photos: PhotoRow[] }
    | Array<{ student_submission_photos: PhotoRow[] }>
    | null;
  student_submissions: Array<{ id: string; duration_seconds: number; position: number; is_active: boolean }> | null;
};

export type CloudPhotoSubmission = {
  id: string;
  campId: string;
  courseId: string;
  userId: string;
  studentName: string;
  identityLabel?: "student" | "teacher" | "helper";
  dayNumber: number;
  courseTitle: string;
  version: number;
  createdAt: string;
  isOwn: boolean;
  photos: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    position: number;
    signedUrl: string;
    downloadUrl: string;
  }>;
};

export type CloudUnifiedAssignment = CloudPhotoSubmission & {
  assignmentId: string;
  hasRecording: boolean;
  visibility: "public" | "teacher_only";
  commentCount: number;
  encouragementCount: number;
  hasEncouraged: boolean;
  text: string;
  editedAt: string | null;
  recordings: Array<{ id: string; durationSeconds: number; position: number }>;
};

const selection = "id, camp_id, course_id, user_id, student_display_name, version, created_at, courses(day_number, italian_title), student_submission_photos(id, storage_path, file_name, mime_type, size_bytes, position)";

function addDownloadName(signedUrl: string, fileName: string) {
  const url = new URL(signedUrl);
  url.searchParams.set("download", fileName);
  return url.toString();
}

async function createPhotoSignedUrls(
  supabase: SupabaseClient,
  rows: Array<Pick<PhotoSubmissionRow, "student_submission_photos">>,
) {
  const paths = [...new Set(rows.flatMap((row) => row.student_submission_photos.filter((photo) => photo.is_active !== false).map((photo) => photo.storage_path)))];
  if (paths.length === 0) return new Map<string, string>();

  const { data, error } = await supabase.storage
    .from(STUDENT_PHOTO_BUCKET)
    .createSignedUrls(paths, STUDENT_PHOTO_SIGNED_URL_SECONDS);
  if (error) return new Map<string, string>();

  return new Map((data ?? []).flatMap((item) => (
    item.path && item.signedUrl ? [[item.path, item.signedUrl] as const] : []
  )));
}

function mapSubmission(row: PhotoSubmissionRow, signedUrls: Map<string, string>, currentUserId?: string, identityLabels = new Map()) {
  const photos = [...row.student_submission_photos]
    .filter((photo) => photo.is_active !== false)
    .sort((left, right) => left.position - right.position)
    .flatMap((photo) => {
      const signedUrl = signedUrls.get(photo.storage_path);
      return signedUrl ? [{
        id: photo.id,
        fileName: photo.file_name,
        mimeType: photo.mime_type,
        sizeBytes: photo.size_bytes,
        position: photo.position,
        signedUrl,
        downloadUrl: addDownloadName(signedUrl, photo.file_name),
      }] : [];
    });
  return {
    id: row.id,
    campId: row.camp_id,
    courseId: row.course_id,
    userId: row.user_id,
    studentName: row.student_display_name,
    identityLabel: identityLabels.get(row.user_id),
    dayNumber: row.courses?.day_number ?? 0,
    courseTitle: row.courses?.italian_title ?? "课程",
    version: row.version,
    createdAt: row.created_at,
    isOwn: row.user_id === currentUserId,
    photos,
  } satisfies CloudPhotoSubmission;
}

function mapUnifiedAssignment(
  row: UnifiedAssignmentRow,
  signedUrls: Map<string, string>,
  currentUserId?: string,
  commentCounts = new Map<string, number>(),
  identityLabels = new Map(),
) {
  const photoSubmission = Array.isArray(row.student_photo_submissions)
    ? row.student_photo_submissions[0]
    : row.student_photo_submissions;
  const mapped = mapSubmission({
    id: row.id,
    camp_id: row.camp_id,
    course_id: row.course_id,
    user_id: row.user_id,
    student_display_name: row.student_display_name,
    version: row.version,
    created_at: row.created_at,
    courses: row.courses,
    student_submission_photos: photoSubmission?.student_submission_photos ?? [],
  }, signedUrls, currentUserId, identityLabels);
  return {
    ...mapped,
    assignmentId: row.id,
    hasRecording: row.has_recording,
    visibility: row.visibility,
    commentCount: commentCounts.get(row.id) ?? 0,
    encouragementCount: 0,
    hasEncouraged: false,
    text: row.text_content,
    editedAt: row.edited_at,
    recordings: (row.student_submissions ?? []).filter((item) => item.is_active)
      .sort((a, b) => a.position - b.position)
      .map((item) => ({ id: item.id, durationSeconds: Number(item.duration_seconds), position: item.position })),
  } satisfies CloudUnifiedAssignment;
}

export async function getOwnPhotoSubmissions(userId: string, campId: string, courseId?: string) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("student_photo_submissions")
    .select(selection)
    .eq("user_id", userId)
    .eq("camp_id", campId)
    .is("assignment_submission_id", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (courseId) query = query.eq("course_id", courseId);
  const { data, error } = await query;
  if (error) return { submissions: [] as CloudPhotoSubmission[], error: true };
  const rows = (data ?? []) as unknown as PhotoSubmissionRow[];
  const identityLabels = await getVisibleIdentityLabels(rows.map((row) => row.user_id));
  const signedUrls = await createPhotoSignedUrls(supabase, rows);
  return {
    submissions: rows.map((row) => mapSubmission(row, signedUrls, userId, identityLabels)),
    error: false,
  };
}

export async function getAdminPhotoSubmissions(filters?: { userId?: string; campId?: string }) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("student_photo_submissions")
    .select(selection)
    .is("assignment_submission_id", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (filters?.userId) query = query.eq("user_id", filters.userId);
  if (filters?.campId) query = query.eq("camp_id", filters.campId);
  const { data, error } = await query;
  if (error) return { submissions: [] as CloudPhotoSubmission[], error: true };
  const rows = (data ?? []) as unknown as PhotoSubmissionRow[];
  const identityLabels = await getVisibleIdentityLabels(rows.map((row) => row.user_id));
  const signedUrls = await createPhotoSignedUrls(supabase, rows);
  return {
    submissions: rows.map((row) => mapSubmission(row, signedUrls, undefined, identityLabels)),
    error: false,
  };
}


const unifiedSelection = "id, camp_id, course_id, user_id, student_display_name, version, visibility, has_recording, text_content, edited_at, created_at, courses(day_number, italian_title), student_submissions(id, duration_seconds, position, is_active), student_photo_submissions(student_submission_photos(id, storage_path, file_name, mime_type, size_bytes, position, is_active))";
const COMMENT_QUERY_BATCH_SIZE = 50;

export async function getCampUnifiedAssignments(campId: string, currentUserId: string, ids: string[]) {
  const supabase = await createSupabaseServerClient();
  if (ids.length === 0) return { assignments: [] as CloudUnifiedAssignment[], error: false };
  let query = supabase
    .from("student_assignment_submissions")
    .select(unifiedSelection)
    .eq("camp_id", campId)
    .is("deleted_at", null)
    .or(`visibility.eq.public,user_id.eq.${currentUserId}`)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  query = query.in("id", ids);
  const { data, error } = await query;
  if (error) return { assignments: [] as CloudUnifiedAssignment[], error: true };
  const rows = (data ?? []) as unknown as UnifiedAssignmentRow[];
  const identityLabels = await getVisibleIdentityLabels(rows.map((row) => row.user_id));
  const assignmentIds = rows.map((row) => row.id);
  const commentResults = await Promise.all(Array.from(
    { length: Math.ceil(assignmentIds.length / COMMENT_QUERY_BATCH_SIZE) },
    (_, index) => assignmentIds.slice(
      index * COMMENT_QUERY_BATCH_SIZE,
      (index + 1) * COMMENT_QUERY_BATCH_SIZE,
    ),
  ).map((ids) => supabase
      .from("submission_comments")
      .select("submission_id, assignment_submission_id")
      .or(`submission_id.in.(${ids.join(",")}),assignment_submission_id.in.(${ids.join(",")})`)));
  if (commentResults.some((result) => result.error)) {
    return { assignments: [] as CloudUnifiedAssignment[], error: true };
  }
  const commentCounts = countSubmissionCommentsByTarget(
    commentResults.flatMap((result) => result.data ?? []),
  );
  const encouragementResults = await Promise.all(Array.from(
    { length: Math.ceil(assignmentIds.length / COMMENT_QUERY_BATCH_SIZE) },
    (_, index) => assignmentIds.slice(index * COMMENT_QUERY_BATCH_SIZE, (index + 1) * COMMENT_QUERY_BATCH_SIZE),
  ).map((ids) => supabase.from("submission_encouragements")
    .select("submission_id, assignment_submission_id, user_id")
    .or(`submission_id.in.(${ids.join(",")}),assignment_submission_id.in.(${ids.join(",")})`)));
  if (encouragementResults.some((result) => result.error)) return { assignments: [] as CloudUnifiedAssignment[], error: true };
  const encouragements = encouragementResults.flatMap((result) => result.data ?? []);
  const encouragementsById = new Map(assignmentIds.map((id) => [id, encouragements.filter((item) => (item.assignment_submission_id ?? item.submission_id) === id)]));
  const photoRows = rows.map((row) => {
    const photoSubmission = Array.isArray(row.student_photo_submissions)
      ? row.student_photo_submissions[0]
      : row.student_photo_submissions;
    return { student_submission_photos: photoSubmission?.student_submission_photos ?? [] };
  });
  const signedUrls = await createPhotoSignedUrls(supabase, photoRows);
  return {
    assignments: rows.map((row) => {
      const encouragementRows = encouragementsById.get(row.id) ?? [];
      return { ...mapUnifiedAssignment(row, signedUrls, currentUserId, commentCounts, identityLabels),
        encouragementCount: encouragementRows.length,
        hasEncouraged: encouragementRows.some((item) => item.user_id === currentUserId) };
    }),
    error: false,
  };
}

export async function getOwnUnifiedAssignments(userId: string, campId: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("student_assignment_submissions")
    .select(unifiedSelection)
    .eq("camp_id", campId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) return { assignments: [] as CloudUnifiedAssignment[], error: true };
  const rows = (data ?? []) as unknown as UnifiedAssignmentRow[];
  const identityLabels = await getVisibleIdentityLabels(rows.map((row) => row.user_id));
  const assignmentIds = rows.map((row) => row.id);
  const { data: commentRows, error: commentError } = assignmentIds.length
    ? await supabase
      .from("submission_comments")
      .select("submission_id, assignment_submission_id")
      .or(`submission_id.in.(${assignmentIds.join(",")}),assignment_submission_id.in.(${assignmentIds.join(",")})`)
    : { data: [], error: null };
  if (commentError) return { assignments: [] as CloudUnifiedAssignment[], error: true };
  const commentCounts = countSubmissionCommentsByTarget(commentRows ?? []);
  const { data: encouragementRows, error: encouragementError } = assignmentIds.length
    ? await supabase.from("submission_encouragements")
      .select("submission_id, assignment_submission_id, user_id")
      .or(`submission_id.in.(${assignmentIds.join(",")}),assignment_submission_id.in.(${assignmentIds.join(",")})`)
    : { data: [], error: null };
  if (encouragementError) return { assignments: [] as CloudUnifiedAssignment[], error: true };
  const photoRows = rows.map((row) => {
    const photoSubmission = Array.isArray(row.student_photo_submissions)
      ? row.student_photo_submissions[0]
      : row.student_photo_submissions;
    return { student_submission_photos: photoSubmission?.student_submission_photos ?? [] };
  });
  const signedUrls = await createPhotoSignedUrls(supabase, photoRows);
  return {
    assignments: rows.map((row) => {
      const items = (encouragementRows ?? []).filter((item) => (item.assignment_submission_id ?? item.submission_id) === row.id);
      return { ...mapUnifiedAssignment(row, signedUrls, userId, commentCounts, identityLabels),
        encouragementCount: items.length, hasEncouraged: items.some((item) => item.user_id === userId) };
    }),
    error: false,
  };
}

export async function getAdminUnifiedAssignments(filters?: { userId?: string; campId?: string }) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("student_assignment_submissions")
    .select(unifiedSelection)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (filters?.userId) query = query.eq("user_id", filters.userId);
  if (filters?.campId) query = query.eq("camp_id", filters.campId);
  const { data, error } = await query;
  if (error) return { assignments: [] as CloudUnifiedAssignment[], error: true };
  const rows = (data ?? []) as unknown as UnifiedAssignmentRow[];
  const identityLabels = await getVisibleIdentityLabels(rows.map((row) => row.user_id));
  const photoRows = rows.map((row) => {
    const photoSubmission = Array.isArray(row.student_photo_submissions)
      ? row.student_photo_submissions[0]
      : row.student_photo_submissions;
    return { student_submission_photos: photoSubmission?.student_submission_photos ?? [] };
  });
  const signedUrls = await createPhotoSignedUrls(supabase, photoRows);
  return {
    assignments: rows.map((row) => mapUnifiedAssignment(row, signedUrls, undefined, new Map(), identityLabels)),
    error: false,
  };
}
