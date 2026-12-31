export type CloudCourseStatus = "draft" | "published" | "archived";
export type CloudCourseUnlockMode = "auto" | "manual";

export type CloudVocabularyItem = {
  id?: string;
  position: number;
  word: string;
  meaningZh: string;
};

export type CourseEditorInput = {
  dayNumber: number;
  italianTitle: string;
  chineseTitle: string;
  description: string;
  readingText: string;
  readingBlocks: import("./course-reading").ReadingContentBlock[];
  reflectionPromptZh: string;
  reflectionPromptIt: string;
  unlockMode: CloudCourseUnlockMode;
  unlockAtLocal: string | null;
  status: CloudCourseStatus;
  maxDurationSeconds: number;
  targetDurationSeconds: number | null;
  recordingAssignmentRequired: boolean;
  photoAssignmentRequired: boolean;
  writtenRequirement: "photo" | "text" | "either" | "none";
  noCheckinRequired: boolean;
  previousRecordingAssignmentRequired: boolean;
  previousPhotoAssignmentRequired: boolean;
  readAlongPdfId: string | null;
  vocabulary: CloudVocabularyItem[];
};

export function getCourseRouteId(dayNumber: number) {
  return `giorno-${dayNumber}`;
}

export function parseCourseDay(value: string) {
  const match = /^(?:giorno-)?(0|[1-9]\d*)$/.exec(value);
  return match ? Number(match[1]) : null;
}

export function getStudentCourseDayLabel(dayNumber: number) {
  return dayNumber === 0 ? "Benvenuti!" : `Giorno ${dayNumber}`;
}

export function selectCourseCamp<T extends { id: string; status: string }>(
  camps: T[],
  requestedCampId: string | null | undefined,
) {
  return camps.find((camp) => camp.id === requestedCampId)
    ?? camps.find((camp) => camp.status === "active")
    ?? camps[0]
    ?? null;
}

export function filterCoursesForCamp<T extends { campId: string }>(courses: T[], campId: string) {
  return courses.filter((course) => course.campId === campId);
}

export function isCourseUnlocked(unlockAt: string | null, now = new Date()) {
  if (!unlockAt) return false;
  const unlockTime = new Date(unlockAt).getTime();
  return Number.isFinite(unlockTime) && unlockTime <= now.getTime();
}

export function validateCourseEditorInput(input: CourseEditorInput) {
  if (!Number.isInteger(input.dayNumber) || input.dayNumber < 0) {
    return "课程天数不能小于 0";
  }
  if (!input.italianTitle.trim()) return "请输入意大利语标题";
  if (!(["draft", "published", "archived"] as string[]).includes(input.status)) {
    return "课程状态不正确";
  }
  if (!(["auto", "manual"] as string[]).includes(input.unlockMode)) {
    return "解锁方式不正确";
  }
  if (typeof input.recordingAssignmentRequired !== "boolean" || typeof input.photoAssignmentRequired !== "boolean") {
    return "必交内容设置不正确";
  }
  if (!["photo", "text", "either", "none"].includes(input.writtenRequirement)) return "书面作业要求不正确";
  if (typeof input.noCheckinRequired !== "boolean"
    || typeof input.previousRecordingAssignmentRequired !== "boolean"
    || typeof input.previousPhotoAssignmentRequired !== "boolean"
    || (input.noCheckinRequired && (input.recordingAssignmentRequired || input.photoAssignmentRequired))) {
    return "无需打卡设置不正确";
  }
  if (input.readAlongPdfId !== null && (typeof input.readAlongPdfId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.readAlongPdfId))) {
    return "请选择本课已有的 PDF";
  }
  if (input.unlockMode === "manual" && !input.unlockAtLocal) {
    return "请选择手动解锁时间";
  }
  if (!Number.isInteger(input.maxDurationSeconds) || input.maxDurationSeconds <= 0) {
    return "最大录音时长必须是大于 0 的整数秒数";
  }
  if (
    input.targetDurationSeconds !== null
    && (!Number.isInteger(input.targetDurationSeconds) || input.targetDurationSeconds <= 0)
  ) {
    return "目标时长必须是大于 0 的整数秒数";
  }
  if (
    input.targetDurationSeconds !== null
    && input.targetDurationSeconds > 300
  ) {
    return "目标时长不能超过 5 分钟";
  }

  const positions = new Set<number>();
  for (const item of input.vocabulary) {
    if (!Number.isInteger(item.position) || item.position <= 0) return "词汇位置必须大于 0";
    if (!item.word.trim()) return "重点词汇不能为空";
    if (positions.has(item.position)) return "重点词汇位置不能重复";
    positions.add(item.position);
  }
  return null;
}
