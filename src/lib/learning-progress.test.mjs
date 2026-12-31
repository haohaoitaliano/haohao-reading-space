import assert from "node:assert/strict";
import test from "node:test";
import { buildAdminLearningProgress, buildLearningProgress, buildStudentCampStats, getTodayTaskStatus, isCourseAssignmentComplete } from "./learning-progress.ts";

test("written modes accept only the teacher selected output and count one course once", () => {
  const base = { recordingAssignmentRequired: true, photoAssignmentRequired: true };
  assert.equal(isCourseAssignmentComplete({ ...base, writtenRequirement: "photo" }, true, false, true), false);
  assert.equal(isCourseAssignmentComplete({ ...base, writtenRequirement: "text" }, true, true, false), false);
  assert.equal(isCourseAssignmentComplete({ ...base, writtenRequirement: "either" }, true, false, true), true);
  assert.equal(isCourseAssignmentComplete({ ...base, writtenRequirement: "either" }, false, true, true), false);
  assert.equal(isCourseAssignmentComplete({ ...base, writtenRequirement: "none" }, true, false, false), true);

  const stats = buildStudentCampStats({
    courses: [{ id: "c1", dayNumber: 1, isUnlocked: true, recordingAssignmentRequired: true,
      photoAssignmentRequired: true, writtenRequirement: "either" }],
    recordingSubmissions: [], photoSubmissions: [],
    unifiedAssignments: [{ courseId: "c1", version: 1, hasRecording: true, photoCount: 0, hasText: true },
      { courseId: "c1", version: 2, hasRecording: true, photoCount: 0, hasText: true }],
  });
  assert.equal(stats.openedTasks, 1);
  assert.equal(stats.completedTasks, 1);
  assert.equal(stats.completedOutputs, 2);
});

test("missing work includes only published courses already unlocked", () => {
  const result = buildLearningProgress({
    now: new Date("2026-06-24T10:00:00Z"),
    members: [
      { userId: "student-1", displayName: "林小满" },
      { userId: "student-2", displayName: "Luca" },
    ],
    courses: [
      { id: "intro", dayNumber: 0, title: "欢迎与试打卡", status: "published", effectiveUnlockAt: "2026-06-20T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: true },
      { id: "c1", dayNumber: 1, title: "Uno", status: "published", effectiveUnlockAt: "2026-06-23T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
      { id: "c2", dayNumber: 2, title: "Due", status: "published", effectiveUnlockAt: "2026-06-24T09:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: true },
      { id: "future", dayNumber: 3, title: "Tre", status: "published", effectiveUnlockAt: "2026-06-25T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
      { id: "draft", dayNumber: 4, title: "Quattro", status: "draft", effectiveUnlockAt: "2026-06-20T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
      { id: "archived", dayNumber: 5, title: "Cinque", status: "archived", effectiveUnlockAt: "2026-06-20T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
      { id: "no-work", dayNumber: 6, title: "Sei", status: "published", effectiveUnlockAt: "2026-06-20T08:00:00Z", recordingAssignmentRequired: false, photoAssignmentRequired: false },
    ],
    submissions: [
      { userId: "student-1", courseId: "c1", kind: "recording" },
      { userId: "student-1", courseId: "c1", kind: "recording" },
      { userId: "student-1", courseId: "future", kind: "recording" },
    ],
  });

  assert.deepEqual(result[0].submittedCourses.map((course) => course.id), ["c1"]);
  assert.deepEqual(result[0].missingCourses.map((course) => course.id), ["c2"]);
  assert.equal(result[0].submittedCount, 1);
  assert.deepEqual(result[1].missingCourses.map((course) => course.id), ["c1", "c2"]);
});

test("student camp stats count opened missing tasks and every real submission", () => {
  const stats = buildStudentCampStats({
    courses: [
      { id: "intro", dayNumber: 0, isUnlocked: true, recordingAssignmentRequired: true, photoAssignmentRequired: true },
      { id: "opened-done", dayNumber: 1, isUnlocked: true, recordingAssignmentRequired: true, photoAssignmentRequired: true },
      { id: "opened-missing", dayNumber: 2, isUnlocked: true, recordingAssignmentRequired: false, photoAssignmentRequired: true },
      { id: "no-work", dayNumber: 3, isUnlocked: true, recordingAssignmentRequired: false, photoAssignmentRequired: false },
      { id: "locked", dayNumber: 4, isUnlocked: false, recordingAssignmentRequired: true, photoAssignmentRequired: false },
    ],
    recordingSubmissions: [
      { courseId: "intro", version: 1 },
      { courseId: "opened-done", version: 1 },
      { courseId: "opened-done", version: 2 },
      { courseId: "locked", version: 1 },
    ],
    photoSubmissions: [
      { courseId: "intro", version: 1 },
      { courseId: "opened-done", version: 1 },
    ],
    unifiedAssignments: [{ courseId: "intro", version: 2, hasRecording: true, photoCount: 1 }],
  });

  assert.deepEqual(stats, {
    openedTasks: 2,
    completedTasks: 1,
    pendingTasks: 1,
    completedOutputs: 4,
    resubmissions: 1,
    completionPercent: 50,
  });
});

test("today task status follows independent recording and photo requirements", () => {
  const base = { hasTask: true, recordingRequired: true, photoRequired: true, hasRecordingSubmission: false, hasPhotoSubmission: false, submissionError: false };
  assert.equal(getTodayTaskStatus({ ...base, hasTask: false }), "今日暂无任务");
  assert.equal(getTodayTaskStatus(base), "待完成");
  assert.equal(getTodayTaskStatus({ ...base, hasRecordingSubmission: true }), "待完成");
  assert.equal(getTodayTaskStatus({ ...base, hasRecordingSubmission: true, hasPhotoSubmission: true }), "已完成");
  assert.equal(getTodayTaskStatus({ ...base, recordingRequired: false, photoRequired: false }), "无需提交作业");
  assert.equal(getTodayTaskStatus({ ...base, submissionError: true }), "状态暂时无法读取");
});

test("one unified recording and photo assignment completes both requirements and counts once", () => {
  const stats = buildStudentCampStats({
    courses: [{ id: "combined", dayNumber: 1, isUnlocked: true, recordingAssignmentRequired: true, photoAssignmentRequired: true }],
    recordingSubmissions: [],
    photoSubmissions: [],
    unifiedAssignments: [{ courseId: "combined", version: 2, hasRecording: true, photoCount: 2 }],
  });
  assert.equal(stats.completedTasks, 1);
  assert.equal(stats.pendingTasks, 0);
  assert.equal(stats.completedOutputs, 1);
  assert.equal(stats.resubmissions, 1);
});

test("admin progress counts each unlocked published course once per student", () => {
  const result = buildAdminLearningProgress({
    now: new Date("2026-11-03T12:00:00Z"),
    members: [
      { userId: "student-1", displayName: "林小满" },
      { userId: "student-2", displayName: "Luca" },
    ],
    courses: [
      { id: "intro", dayNumber: 0, title: "欢迎与试打卡", status: "published", effectiveUnlockAt: "2026-11-01T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: true },
      { id: "c1", dayNumber: 1, title: "Uno", status: "published", effectiveUnlockAt: "2026-11-01T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
      { id: "c2", dayNumber: 2, title: "Due", status: "published", effectiveUnlockAt: "2026-11-02T08:00:00Z", recordingAssignmentRequired: false, photoAssignmentRequired: true },
      { id: "legacy", dayNumber: 3, title: "Storico", status: "published", effectiveUnlockAt: "2026-11-02T08:00:00Z", recordingAssignmentRequired: false, photoAssignmentRequired: false, legacyAssignmentEnabled: true },
      { id: "no-work", dayNumber: 4, title: "Nessun compito", status: "published", effectiveUnlockAt: "2026-11-01T08:00:00Z", recordingAssignmentRequired: false, photoAssignmentRequired: false },
      { id: "future", dayNumber: 4, title: "Tre", status: "published", effectiveUnlockAt: "2026-11-04T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
      { id: "draft", dayNumber: 5, title: "Quattro", status: "draft", effectiveUnlockAt: "2026-11-01T08:00:00Z", recordingAssignmentRequired: true, photoAssignmentRequired: false },
    ],
    submissions: [
      { userId: "student-1", courseId: "intro", kind: "recording" },
      { userId: "student-1", courseId: "intro", kind: "photo" },
      { userId: "student-1", courseId: "c1", kind: "recording" },
      { userId: "student-1", courseId: "c1", kind: "recording" },
      { userId: "student-1", courseId: "future", kind: "recording" },
      { userId: "student-1", courseId: "no-work", kind: "recording" },
      { userId: "student-1", courseId: "legacy", kind: "photo" },
      { userId: "student-2", courseId: "c2", kind: "photo" },
    ],
  });

  assert.deepEqual(result.courses.map((course) => course.id), ["intro", "c1", "c2", "legacy"]);
  assert.deepEqual(result.students[0].submittedCourseIds, ["intro", "c1", "legacy"]);
  assert.deepEqual(result.students[1].submittedCourseIds, ["c2"]);
});

test("admin progress requires both saved recording and photo media", () => {
  const result = buildAdminLearningProgress({
    now: new Date("2026-12-10T12:00:00Z"),
    members: [
      { userId: "complete", displayName: "完整提交" },
      { userId: "recording-only", displayName: "只有录音" },
      { userId: "photo-only", displayName: "只有照片" },
    ],
    courses: [{
      id: "combined",
      dayNumber: 23,
      title: "录音和照片",
      status: "published",
      effectiveUnlockAt: "2026-12-09T05:00:00Z",
      recordingAssignmentRequired: true,
      photoAssignmentRequired: true,
    }],
    submissions: [
      { userId: "complete", courseId: "combined", kind: "recording" },
      { userId: "complete", courseId: "combined", kind: "photo" },
      { userId: "recording-only", courseId: "combined", kind: "recording" },
      { userId: "photo-only", courseId: "combined", kind: "photo" },
    ],
  });

  assert.deepEqual(result.students.map((student) => student.submittedCourseIds), [["combined"], [], []]);
});

test("no-check-in courses are excluded from student and teacher completion even with submissions", () => {
  const optionalCourse = {
    id: "holiday", dayNumber: 2, title: "假期", status: "published",
    effectiveUnlockAt: "2026-12-01T00:00:00Z", isUnlocked: true,
    recordingAssignmentRequired: true, photoAssignmentRequired: true,
    legacyAssignmentEnabled: true, noCheckinRequired: true,
  };
  const requiredCourse = { ...optionalCourse, id: "regular", dayNumber: 1, noCheckinRequired: false };
  const submissions = [
    { userId: "student", courseId: "holiday", kind: "recording" },
    { userId: "student", courseId: "holiday", kind: "photo" },
    { userId: "student", courseId: "regular", kind: "recording" },
    { userId: "student", courseId: "regular", kind: "photo" },
  ];
  const admin = buildAdminLearningProgress({
    now: new Date("2026-12-02T00:00:00Z"), members: [{ userId: "student", displayName: "学生" }],
    courses: [requiredCourse, optionalCourse], submissions,
  });
  assert.deepEqual(admin.courses.map((course) => course.id), ["regular"]);
  assert.deepEqual(admin.students[0].submittedCourseIds, ["regular"]);

  const missing = buildLearningProgress({
    now: new Date("2026-12-02T00:00:00Z"), members: [{ userId: "another", displayName: "另一位学生" }],
    courses: [requiredCourse, optionalCourse], submissions: [],
  });
  assert.deepEqual(missing[0].missingCourses.map((course) => course.id), ["regular"]);

  const student = buildStudentCampStats({
    courses: [requiredCourse, optionalCourse],
    recordingSubmissions: [{ courseId: "holiday", version: 1 }, { courseId: "regular", version: 1 }],
    photoSubmissions: [{ courseId: "holiday", version: 1 }, { courseId: "regular", version: 1 }],
  });
  assert.equal(student.openedTasks, 1);
  assert.equal(student.completedTasks, 1);
  assert.equal(student.completionPercent, 100);
});
