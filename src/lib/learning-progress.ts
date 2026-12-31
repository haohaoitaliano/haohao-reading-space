export type ProgressCourse = {
  id: string;
  dayNumber: number;
  title: string;
  status: "draft" | "published" | "archived";
  effectiveUnlockAt: string | null;
  recordingAssignmentRequired: boolean;
  photoAssignmentRequired: boolean;
  writtenRequirement?: "photo" | "text" | "either" | "none";
  legacyAssignmentEnabled?: boolean;
  noCheckinRequired?: boolean;
};

export type ProgressMember = { userId: string; displayName: string };
export type ProgressSubmission = { userId: string; courseId: string; kind: "recording" | "photo" | "text" };

export type AdminProgressCourse = ProgressCourse;
export type AdminProgressSubmission = ProgressSubmission;

export type StudentCampStats = {
  openedTasks: number;
  completedTasks: number;
  pendingTasks: number;
  completedOutputs: number;
  resubmissions: number;
  completionPercent: number;
};

export function getTodayTaskStatus(input: {
  hasTask: boolean;
  recordingRequired: boolean;
  photoRequired: boolean;
  writtenRequirement?: "photo" | "text" | "either" | "none";
  hasRecordingSubmission: boolean;
  hasPhotoSubmission: boolean;
  hasTextSubmission?: boolean;
  submissionError: boolean;
}) {
  if (!input.hasTask) return "今日暂无任务";
  if (input.submissionError) return "状态暂时无法读取";
  if (!input.recordingRequired && !input.photoRequired && input.writtenRequirement !== "text") return "无需提交作业";
  return isCourseAssignmentComplete({
    recordingAssignmentRequired: input.recordingRequired,
    photoAssignmentRequired: input.photoRequired,
    writtenRequirement: input.writtenRequirement,
  }, input.hasRecordingSubmission, input.hasPhotoSubmission, input.hasTextSubmission) ? "已完成" : "待完成";
}

export function isCourseAssignmentComplete(
  course: { recordingAssignmentRequired: boolean; photoAssignmentRequired: boolean; writtenRequirement?: "photo" | "text" | "either" | "none" },
  hasRecordingSubmission: boolean,
  hasPhotoSubmission: boolean,
  hasTextSubmission = false,
) {
  const written = course.writtenRequirement ?? "photo";
  return (!course.recordingAssignmentRequired || hasRecordingSubmission)
    && (written === "text" ? hasTextSubmission
      : written === "either" ? (!course.photoAssignmentRequired || hasPhotoSubmission || hasTextSubmission)
      : written === "none" ? true : (!course.photoAssignmentRequired || hasPhotoSubmission));
}

export function buildStudentCampStats(input: {
  courses: Array<{
    id: string;
    dayNumber: number;
    isUnlocked: boolean;
    recordingAssignmentRequired: boolean;
    photoAssignmentRequired: boolean;
    writtenRequirement?: "photo" | "text" | "either" | "none";
    noCheckinRequired?: boolean;
  }>;
  recordingSubmissions: Array<{ courseId: string; version: number }>;
  photoSubmissions: Array<{ courseId: string; version: number }>;
  unifiedAssignments?: Array<{ courseId: string; version: number; hasRecording: boolean; photoCount: number; hasText?: boolean }>;
}): StudentCampStats {
  const formalCourseIds = new Set(input.courses.filter((course) => course.dayNumber > 0).map((course) => course.id));
  const unifiedAssignments = (input.unifiedAssignments ?? []).filter((assignment) => formalCourseIds.has(assignment.courseId));
  const recordingCourseIds = new Set([
    ...input.recordingSubmissions.map((submission) => submission.courseId),
    ...unifiedAssignments.filter((assignment) => assignment.hasRecording).map((assignment) => assignment.courseId),
  ]);
  const photoCourseIds = new Set([
    ...input.photoSubmissions.map((submission) => submission.courseId),
    ...unifiedAssignments.filter((assignment) => assignment.photoCount > 0).map((assignment) => assignment.courseId),
  ]);
  const openedCourses = input.courses.filter((course) =>
    course.dayNumber > 0
    && course.isUnlocked
    && !course.noCheckinRequired
    && (course.recordingAssignmentRequired || course.photoAssignmentRequired || course.writtenRequirement === "text")
  );
  const completedTasks = openedCourses.filter((course) => isCourseAssignmentComplete(
    course,
    recordingCourseIds.has(course.id),
    photoCourseIds.has(course.id),
    unifiedAssignments.some((assignment) => assignment.courseId === course.id && assignment.hasText),
  )).length;
  const openedTasks = openedCourses.length;
  const legacySubmissions = [...input.recordingSubmissions, ...input.photoSubmissions]
    .filter((submission) => formalCourseIds.has(submission.courseId));

  return {
    openedTasks,
    completedTasks,
    pendingTasks: Math.max(0, openedTasks - completedTasks),
    completedOutputs: legacySubmissions.length + unifiedAssignments.length,
    resubmissions: legacySubmissions.filter((submission) => submission.version >= 2).length
      + unifiedAssignments.filter((submission) => submission.version >= 2).length,
    completionPercent: openedTasks ? Math.round((completedTasks / openedTasks) * 100) : 0,
  };
}

export function buildLearningProgress(input: {
  now?: Date;
  members: ProgressMember[];
  courses: ProgressCourse[];
  submissions: ProgressSubmission[];
}) {
  const now = input.now ?? new Date();
  const availableCourses = input.courses
    .filter((course) => {
      if (course.dayNumber === 0) return false;
      if (course.noCheckinRequired) return false;
      if (!course.recordingAssignmentRequired && !course.photoAssignmentRequired && course.writtenRequirement !== "text") return false;
      if (course.status !== "published" || !course.effectiveUnlockAt) return false;
      const unlockTime = new Date(course.effectiveUnlockAt).getTime();
      return Number.isFinite(unlockTime) && unlockTime <= now.getTime();
    })
    .sort((left, right) => left.dayNumber - right.dayNumber);

  const recordingByUser = new Map<string, Set<string>>();
  const photosByUser = new Map<string, Set<string>>();
  const textsByUser = new Map<string, Set<string>>();
  for (const submission of input.submissions) {
    const target = submission.kind === "recording" ? recordingByUser : submission.kind === "photo" ? photosByUser : textsByUser;
    const courseIds = target.get(submission.userId) ?? new Set<string>();
    courseIds.add(submission.courseId);
    target.set(submission.userId, courseIds);
  }

  return input.members.map((member) => {
    const recordings = recordingByUser.get(member.userId) ?? new Set<string>();
    const photos = photosByUser.get(member.userId) ?? new Set<string>();
    const texts = textsByUser.get(member.userId) ?? new Set<string>();
    const submittedCourses = availableCourses.filter((course) => isCourseAssignmentComplete(
      course,
      recordings.has(course.id),
      photos.has(course.id),
      texts.has(course.id),
    ));
    const missingCourses = availableCourses.filter((course) => !isCourseAssignmentComplete(
      course,
      recordings.has(course.id),
      photos.has(course.id),
      texts.has(course.id),
    ));
    return {
      ...member,
      submittedCount: submittedCourses.length,
      availableCount: availableCourses.length,
      submittedCourses,
      missingCourses,
    };
  });
}

export function buildAdminLearningProgress(input: {
  now?: Date;
  members: ProgressMember[];
  courses: AdminProgressCourse[];
  submissions: AdminProgressSubmission[];
}) {
  const now = input.now ?? new Date();
  const courses = input.courses
    .filter((course) => {
      if (course.noCheckinRequired) return false;
      if (
        !course.legacyAssignmentEnabled
        && !course.recordingAssignmentRequired
        && !course.photoAssignmentRequired
        && course.writtenRequirement !== "text"
      ) return false;
      if (course.status !== "published" || !course.effectiveUnlockAt) return false;
      const unlockTime = new Date(course.effectiveUnlockAt).getTime();
      return Number.isFinite(unlockTime) && unlockTime <= now.getTime();
    })
    .sort((left, right) => left.dayNumber - right.dayNumber);
  const courseIds = new Set(courses.map((course) => course.id));
  const recordingsByUser = new Map<string, Set<string>>();
  const photosByUser = new Map<string, Set<string>>();
  const textsByUser = new Map<string, Set<string>>();
  const anySubmissionByUser = new Map<string, Set<string>>();

  for (const submission of input.submissions) {
    if (!courseIds.has(submission.courseId)) continue;
    const target = submission.kind === "recording" ? recordingsByUser : submission.kind === "photo" ? photosByUser : textsByUser;
    const submittedKinds = target.get(submission.userId) ?? new Set<string>();
    submittedKinds.add(submission.courseId);
    target.set(submission.userId, submittedKinds);
    const anySubmission = anySubmissionByUser.get(submission.userId) ?? new Set<string>();
    anySubmission.add(submission.courseId);
    anySubmissionByUser.set(submission.userId, anySubmission);
  }

  return {
    courses,
    students: input.members.map((member) => {
      const recordings = recordingsByUser.get(member.userId) ?? new Set<string>();
      const photos = photosByUser.get(member.userId) ?? new Set<string>();
      const texts = textsByUser.get(member.userId) ?? new Set<string>();
      const anySubmission = anySubmissionByUser.get(member.userId) ?? new Set<string>();
      return {
        ...member,
        submittedCourseIds: courses.filter((course) => (
          course.recordingAssignmentRequired || course.photoAssignmentRequired || course.writtenRequirement === "text"
            ? isCourseAssignmentComplete(course, recordings.has(course.id), photos.has(course.id), texts.has(course.id))
            : course.legacyAssignmentEnabled && anySubmission.has(course.id)
        )).map((course) => course.id),
      };
    }),
  };
}
