import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { getCurrentLearningSpace } from "@/lib/learning-space";
import {
  buildStudentPhotoPath,
  getStudentPhotoExtension,
  getStudentPhotoMimeType,
  hasStudentPhotoByteSignature,
  STUDENT_PHOTO_BUCKET,
  STUDENT_PHOTO_MAX_COUNT,
  type StudentPhotoMimeType,
  validateStudentPhotoFile,
} from "@/lib/student-photo";
import {
  buildStudentRecordingPath,
  getStudentRecordingExtension,
  normalizeStudentRecordingMimeType,
  STUDENT_RECORDING_BUCKET,
  STUDENT_RECORDING_MAX_SECONDS,
  validateManualStudentRecordingFile,
  validateStudentRecordingFile,
} from "@/lib/student-recording";
import { verifyStorageObject } from "@/lib/storage-object-verification";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { dispatchStudentRecordingTranscode } from "@/lib/student-transcode-dispatch";

type RouteProps = { params: Promise<{ id: string }> };
type UploadFileInfo = { fileName?: string; mimeType?: string; size?: number };
type RecordingInfo = UploadFileInfo & { source?: string; durationSeconds?: number };
type NewRecordingInfo = RecordingInfo & { id?: string };
type PhotoInfo = UploadFileInfo & { id?: string };
type RetainedInfo = { id?: string; position?: number };
type RequestBody = {
  action?: string;
  assignmentId?: string;
  editToken?: string;
  editing?: boolean;
  text?: string;
  recordings?: NewRecordingInfo[];
  retainedRecordings?: RetainedInfo[];
  photos?: PhotoInfo[];
  retainedPhotos?: RetainedInfo[];
};
type UploadTicket = { bucket: string; path: string; token: string; mimeType: string };
type AssignmentContext = {
  auth: NonNullable<Awaited<ReturnType<typeof getAuthContext>>>;
  course: { id: string; camp_id: string; day_number: number; max_duration_seconds?: number };
  requirements: { recording_assignment_required: boolean; photo_assignment_required: boolean; written_requirement: "photo" | "text" | "either" | "none" | null; no_checkin_required: boolean };
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
};
type UploadPlan = {
  assignmentId: string;
  editToken: string;
  editing: boolean;
  text: string;
  audioMetadata: Array<Record<string, string | number>>;
  retainedRecordings: Array<{ id: string; position: number }>;
  retainedPhotos: Array<{ id: string; position: number }>;
  photoMetadata: Array<Record<string, string | number>>;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function failure(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

function fileInfo(input: UploadFileInfo) {
  return { name: String(input.fileName ?? ""), type: String(input.mimeType ?? ""), size: Number(input.size) };
}

async function getAssignmentContext(courseId: string): Promise<AssignmentContext | NextResponse> {
  const auth = await getAuthContext();
  if (!auth || auth.profile.role !== "student" || auth.profile.status !== "active") {
    return failure("请先以学生身份登录。", 401);
  }
  const campResult = await getCurrentLearningSpace(auth.profile.id);
  if (campResult.state === "no_selected_camp") return failure("请先选择当前训练营。", 403);
  if (campResult.state === "no_membership") return failure("请先加入训练营。", 403);
  if (campResult.state !== "ok") return failure("训练营信息暂时无法读取，请稍后重试。", 503);

  const supabase = await createSupabaseServerClient();
  const { data: course } = await supabase
    .rpc("get_course_schedule", { target_camp_id: campResult.camp.id })
    .eq("id", courseId)
    .maybeSingle<{ id: string; camp_id: string; day_number: number; max_duration_seconds?: number }>();
  if (!course || course.camp_id !== campResult.camp.id) {
    return failure("课程不存在、尚未发布或还未解锁。", 403);
  }
  const { data: requirements } = await supabase
    .from("course_contents")
    .select("recording_assignment_required, photo_assignment_required, written_requirement, no_checkin_required")
    .eq("course_id", course.id)
    .maybeSingle<AssignmentContext["requirements"]>();
  if (!requirements) return failure("无法读取本课作业要求。", 503);
  return { auth, course, requirements, supabase };
}

async function findExistingAssignment(context: AssignmentContext, assignmentId: string) {
  return context.supabase
    .from("student_assignment_submissions")
    .select("id, camp_id, course_id, version, last_edit_token, deleted_at")
    .eq("id", assignmentId)
    .eq("user_id", context.auth.profile.id)
    .maybeSingle<{ id: string; camp_id: string; course_id: string; version: number; last_edit_token: string | null; deleted_at: string | null }>();
}

function validateRetained(items: RetainedInfo[], max: number) {
  if (items.length > max) return null;
  const ids = items.map((item) => String(item.id ?? ""));
  if (new Set(ids).size !== ids.length || ids.some((id) => !uuidPattern.test(id))) return null;
  return ids.map((id, index) => ({ id, position: index + 1 }));
}

function buildUploadPlan(context: AssignmentContext, body: RequestBody): UploadPlan | NextResponse {
  const assignmentId = String(body.assignmentId ?? "");
  if (!uuidPattern.test(assignmentId)) return failure("提交标识无效，请刷新页面后重试。", 400);
  const editToken = String(body.editToken ?? "");
  if (!uuidPattern.test(editToken)) return failure("编辑标识无效，请刷新页面后重试。", 400);
  const editing = body.editing === true;
  const text = String(body.text ?? "").trim();
  if (text.length > 10000) return failure("文字作业最多 10000 个字符。", 400);
  const recordings = Array.isArray(body.recordings) ? body.recordings : [];
  const retainedRecordings = validateRetained(Array.isArray(body.retainedRecordings) ? body.retainedRecordings : [], 3);
  const retainedPhotos = validateRetained(Array.isArray(body.retainedPhotos) ? body.retainedPhotos : [], 3);
  if (!retainedRecordings || !retainedPhotos) return failure("保留的作业材料无效。", 400);
  if (!editing && (retainedRecordings.length || retainedPhotos.length)) return failure("新作业不能引用已有材料。", 400);
  if (recordings.length + retainedRecordings.length > 3) return failure("最多录制3段，每段不超过5分钟。", 400);
  const photos = Array.isArray(body.photos) ? body.photos : [];
  if (photos.length + retainedPhotos.length > STUDENT_PHOTO_MAX_COUNT) return failure("每次最多选择 3 张照片。", 400);
  if (!context.requirements.no_checkin_required) {
    if (context.requirements.recording_assignment_required && recordings.length + retainedRecordings.length === 0) return failure("缺少必交录音，请先完成录音。", 400);
    const written = context.requirements.written_requirement ?? (context.requirements.photo_assignment_required ? "photo" : "none");
    if (written === "photo" && context.requirements.photo_assignment_required && photos.length + retainedPhotos.length === 0) return failure("缺少必交照片，请先选择 1 至 3 张照片。", 400);
    if (written === "text" && !text) return failure("缺少必交打字内容。", 400);
    if (written === "either" && context.requirements.photo_assignment_required && photos.length + retainedPhotos.length === 0 && !text) return failure("请拍照或打字完成书面输出。", 400);
  }
  if (recordings.length + retainedRecordings.length === 0 && photos.length + retainedPhotos.length === 0 && !text) return failure("请先准备录音、照片或文字。", 400);
  const photoIds = photos.map((photo) => String(photo.id ?? ""));
  if (new Set(photoIds).size !== photoIds.length || photoIds.some((id) => !uuidPattern.test(id))) {
    return failure("照片提交标识无效，请重新选择照片。", 400);
  }

  const audioIds = recordings.map((recording) => String(recording.id ?? ""));
  if (new Set(audioIds).size !== audioIds.length || audioIds.some((id) => !uuidPattern.test(id))) return failure("录音标识无效，请重新录制。", 400);
  const audioMetadata: Array<Record<string, string | number>> = [];
  for (const [index, recording] of recordings.entries()) {
    const audio = fileInfo(recording);
    const source = recording.source;
    if (source !== "browser_recording" && source !== "manual_upload") {
      return failure("无法确认录音来源，请重新录制或选择。", 400);
    }
    const validationError = source === "manual_upload"
      ? validateManualStudentRecordingFile(audio)
      : validateStudentRecordingFile(audio);
    if (validationError) return failure(validationError, 400);
    const duration = Number(recording.durationSeconds);
    if (!Number.isFinite(duration) || duration < 0 || duration > STUDENT_RECORDING_MAX_SECONDS) {
      return failure(`录音时长无效或超过 ${STUDENT_RECORDING_MAX_SECONDS} 秒。`, 400);
    }
    const extension = getStudentRecordingExtension(audio.name, audio.type);
    const mimeType = normalizeStudentRecordingMimeType(audio.type)
      || (extension === "mp3" ? "audio/mpeg" : "audio/mp4");
    const audioPath = buildStudentRecordingPath(
      context.course.camp_id,
      context.auth.profile.id,
      audioIds[index],
      extension,
    );
    audioMetadata.push({
      id: audioIds[index],
      storage_path: audioPath,
      file_name: audio.name.slice(0, 255),
      mime_type: mimeType,
      size_bytes: audio.size,
      duration_seconds: duration,
      position: retainedRecordings.length + index + 1,
    });
  }

  const photoMetadata: Array<Record<string, string | number>> = [];
  for (const [index, photoInput] of photos.entries()) {
    const photo = fileInfo(photoInput);
    const validationError = validateStudentPhotoFile(photo);
    if (validationError) return failure(validationError, 400);
    const mimeType = getStudentPhotoMimeType(photo);
    if (!mimeType) return failure(`${photo.name || "所选文件"}不是支持的照片。`, 400);
    photoMetadata.push({
      id: photoIds[index],
      storage_path: buildStudentPhotoPath({
        campId: context.course.camp_id,
        userId: context.auth.profile.id,
        courseId: context.course.id,
        submissionId: assignmentId,
        photoId: photoIds[index],
        extension: getStudentPhotoExtension(photo),
      }),
      file_name: photo.name.slice(0, 255),
      mime_type: mimeType,
      size_bytes: photo.size,
      position: retainedPhotos.length + index + 1,
    });
  }
  return { assignmentId, editToken, editing, text, audioMetadata, retainedRecordings, retainedPhotos, photoMetadata };
}

async function cleanupUploadPlan(context: AssignmentContext, plan: UploadPlan) {
  const audioPaths = plan.audioMetadata.map((audio) => String(audio.storage_path));
  const photoPaths = plan.photoMetadata.map((photo) => String(photo.storage_path));
  const results = await Promise.all([
    audioPaths.length
      ? context.supabase.storage.from(STUDENT_RECORDING_BUCKET).remove(audioPaths)
      : Promise.resolve({ error: null }),
    photoPaths.length
      ? context.supabase.storage.from(STUDENT_PHOTO_BUCKET).remove(photoPaths)
      : Promise.resolve({ error: null }),
  ]);
  return results.every((result) => !result.error);
}

async function createUploadTicket(
  context: AssignmentContext,
  bucket: string,
  path: string,
  mimeType: string,
): Promise<UploadTicket | null> {
  const { data, error } = await context.supabase.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data?.token) return null;
  return { bucket, path, token: data.token, mimeType };
}

async function verifyUploadedPlan(context: AssignmentContext, plan: UploadPlan) {
  for (const [index, audio] of plan.audioMetadata.entries()) {
    const verification = await verifyStorageObject(context.supabase, STUDENT_RECORDING_BUCKET, String(audio.storage_path), {
      size: Number(audio.size_bytes), mimeType: String(audio.mime_type),
    });
    if (!verification.object) return `第 ${index + 1} 段录音：${verification.error || "上传未完成，请直接重试。"}`;
  }
  for (const [index, photo] of plan.photoMetadata.entries()) {
    const mimeType = String(photo.mime_type) as StudentPhotoMimeType;
    const verification = await verifyStorageObject(
      context.supabase,
      STUDENT_PHOTO_BUCKET,
      String(photo.storage_path),
      { size: Number(photo.size_bytes), mimeType },
    );
    if (!verification.object) return `第 ${index + 1} 张照片：${verification.error || "上传未完成，请直接重试。"}`;
    if (!hasStudentPhotoByteSignature(new Uint8Array(verification.object.firstBytes), mimeType)) {
      return `第 ${index + 1} 张照片内容无效，请重新选择照片。`;
    }
  }
  return null;
}

function revalidateAssignmentViews(course: AssignmentContext["course"]) {
  revalidatePath(`/courses/giorno-${course.day_number}`);
  revalidatePath("/circle");
  revalidatePath("/home");
  revalidatePath("/my-work");
  revalidatePath("/progress");
  revalidatePath("/teacher/submissions");
  revalidatePath("/teacher/progress");
}

export async function POST(request: NextRequest, { params }: RouteProps) {
  let body: RequestBody;
  try {
    body = await request.json();
  } catch {
    return failure("无法读取作业上传信息，请直接重试。", 400);
  }
  const { id: courseId } = await params;
  const context = await getAssignmentContext(courseId);
  if (context instanceof NextResponse) return context;
  const plan = buildUploadPlan(context, body);
  if (plan instanceof NextResponse) return plan;

  const { data: existing, error: existingError } = await findExistingAssignment(context, plan.assignmentId);
  if (existingError) return failure("暂时无法检查作业状态，请稍后重试。", 503);
  if (existing) {
    if (existing.camp_id !== context.course.camp_id || existing.course_id !== context.course.id || existing.deleted_at) {
      return failure("本次提交标识已被其他课程使用，请刷新页面后重试。", 409);
    }
    if (plan.editing && existing.last_edit_token === plan.editToken) {
      return NextResponse.json({ success: true, completed: true, assignmentId: existing.id, version: existing.version, retryRecovered: true });
    }
    if (!plan.editing) return NextResponse.json({ success: true, completed: true, assignmentId: existing.id, version: existing.version, retryRecovered: true });
  } else if (plan.editing) {
    return failure("原作业不存在或无权编辑。", 404);
  }

  if (body.action === "cleanup") {
    const cleaned = await cleanupUploadPlan(context, plan);
    return NextResponse.json({
      success: cleaned,
      message: cleaned ? "未完成的上传已清理。" : "部分临时文件暂未清理，将在重试时再次清理。",
    }, { status: cleaned ? 200 : 503 });
  }

  if (body.action === "prepare") {
    const cleaned = await cleanupUploadPlan(context, plan);
    if (!cleaned) {
      return failure("无法清理上次未完成的上传，请稍后直接重试。", 503);
    }
    const audioTickets: UploadTicket[] = [];
    for (const audio of plan.audioMetadata) {
      const ticket = await createUploadTicket(context, STUDENT_RECORDING_BUCKET, String(audio.storage_path), String(audio.mime_type));
      if (!ticket) return failure("无法创建录音上传授权，请稍后重试。", 500);
      audioTickets.push(ticket);
    }
    const photoTickets: UploadTicket[] = [];
    for (const photo of plan.photoMetadata) {
      const ticket = await createUploadTicket(
        context,
        STUDENT_PHOTO_BUCKET,
        String(photo.storage_path),
        String(photo.mime_type),
      );
      if (!ticket) return failure("无法创建照片上传授权，请直接重试。", 500);
      photoTickets.push(ticket);
    }
    return NextResponse.json({ success: true, completed: false, recordings: audioTickets, photos: photoTickets });
  }

  if (body.action !== "complete") return failure("作业上传步骤无效，请直接重试。", 400);
  const verificationError = await verifyUploadedPlan(context, plan);
  if (verificationError) {
    await cleanupUploadPlan(context, plan);
    return failure(`${verificationError}；本次临时文件已清理，可以直接重试。`, 400);
  }

  const { data: completed, error: completionError } = await context.supabase.rpc("save_student_assignment", {
    target_assignment_id: plan.assignmentId,
    target_camp_id: context.course.camp_id,
    target_course_id: context.course.id,
    target_edit_token: plan.editToken,
    target_text: plan.text,
    recordings_metadata: plan.audioMetadata,
    photos_metadata: plan.photoMetadata,
    retained_recordings: plan.retainedRecordings,
    retained_photos: plan.retainedPhotos,
    editing: plan.editing,
  }).single<{
    assignment_id: string;
    assignment_version: number;
    new_recording_ids: string[];
  }>();
  if (completionError || !completed) {
    await cleanupUploadPlan(context, plan);
    return failure("文件已上传，但作业记录保存失败；本次临时文件已清理，请直接重试。", 500);
  }
  await Promise.all(completed.new_recording_ids.map((id) => dispatchStudentRecordingTranscode(id)));
  revalidateAssignmentViews(context.course);
  return NextResponse.json({
    success: true,
    completed: true,
    assignmentId: completed.assignment_id,
    version: completed.assignment_version,
  });
}
