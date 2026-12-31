import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { getCurrentLearningSpace } from "@/lib/learning-space";
import { STUDENT_PHOTO_BUCKET, STUDENT_PHOTO_SIGNED_URL_SECONDS } from "@/lib/student-photo";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type RouteProps = { params: Promise<{ id: string }> };
type Recording = { id: string; duration_seconds: number; position: number; is_active: boolean };
type Photo = { id: string; storage_path: string; position: number; is_active: boolean };
type Assignment = {
  id: string;
  camp_id: string;
  course_id: string;
  text_content: string;
  student_submissions: Recording[] | Recording | null;
  student_photo_submissions: Array<{ student_submission_photos: Photo[] }> | { student_submission_photos: Photo[] } | null;
};

async function getOwnAssignment(id: string) {
  const auth = await getAuthContext();
  if (!auth || auth.profile.role !== "student" || auth.profile.status !== "active") return null;
  const camp = await getCurrentLearningSpace(auth.profile.id);
  if (camp.state !== "ok") return null;
  const supabase = await createSupabaseServerClient();
  const { data: assignment, error } = await supabase.from("student_assignment_submissions")
    .select("id, camp_id, course_id, text_content, student_submissions(id, duration_seconds, position, is_active), student_photo_submissions(student_submission_photos(id, storage_path, position, is_active))")
    .eq("id", id).eq("user_id", auth.profile.id).eq("camp_id", camp.camp.id)
    .is("deleted_at", null).maybeSingle<Assignment>();
  if (error || !assignment) return null;
  return { assignment, supabase, camp };
}

export async function GET(_: NextRequest, { params }: RouteProps) {
  const { id } = await params;
  const result = await getOwnAssignment(id);
  if (!result) return NextResponse.json({ success: false, message: "原作业不存在或无权编辑。" }, { status: 404 });
  const { assignment, supabase } = result;
  const recordings = (Array.isArray(assignment.student_submissions)
    ? assignment.student_submissions : assignment.student_submissions ? [assignment.student_submissions] : [])
    .filter((recording) => recording.is_active).sort((a, b) => a.position - b.position);
  const photoParents = Array.isArray(assignment.student_photo_submissions)
    ? assignment.student_photo_submissions : assignment.student_photo_submissions ? [assignment.student_photo_submissions] : [];
  const photos = photoParents.flatMap((parent) => parent.student_submission_photos)
    .filter((photo) => photo.is_active).sort((a, b) => a.position - b.position);
  const photoUrls = photos.length ? await supabase.storage.from(STUDENT_PHOTO_BUCKET)
    .createSignedUrls(photos.map((photo) => photo.storage_path), STUDENT_PHOTO_SIGNED_URL_SECONDS) : null;
  if (photoUrls?.error || (photoUrls?.data ?? []).some((item) => !item.signedUrl)) {
    return NextResponse.json({ success: false, message: "原作业照片暂时无法读取，请稍后重试。" }, { status: 503 });
  }
  return NextResponse.json({
    success: true,
    courseId: assignment.course_id,
    text: assignment.text_content,
    recordings: recordings.map((recording) => ({ id: recording.id, durationSeconds: Number(recording.duration_seconds) })),
    photos: photos.map((photo, index) => ({ id: photo.id, url: photoUrls?.data?.[index]?.signedUrl ?? "" })),
  });
}

export async function DELETE(_: NextRequest, { params }: RouteProps) {
  const { id } = await params;
  const result = await getOwnAssignment(id);
  if (!result) return NextResponse.json({ success: false, message: "此次作业不存在或无权管理。" }, { status: 404 });
  const { data: removed, error } = await result.supabase.rpc("remove_student_assignment", {
    target_assignment_id: id,
    target_camp_id: result.camp.camp.id,
  });
  if (error || !removed) return NextResponse.json({ success: false, message: "作业删除失败，请稍后重试。" }, { status: 500 });
  for (const path of ["/circle", "/home", "/my-work", "/progress", "/profile", "/teacher/submissions", "/teacher/progress"]) revalidatePath(path);
  return NextResponse.json({ success: true, message: "作业已删除，可以重新提交。" });
}
