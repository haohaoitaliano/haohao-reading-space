import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("admin meeting UI clearly separates inserts from editing a selected meeting", async () => {
  const editor = await readFile(new URL("../components/MeetingManager.tsx", import.meta.url), "utf8");
  assert.match(editor, /useState\(meeting\?\.meetingNumber \?\? ""\)/);
  assert.match(editor, /useState\(meeting\?\.description \?\? ""\)/);
  assert.match(editor, /saveWeeklyMeeting\(\{ id: meeting\?\.id \?\? null/);
  assert.match(editor, /新建线上见面/);
  assert.match(editor, /正在编辑：\$\{meeting\.title\}/);
  assert.match(editor, /编辑这场线上见面/);
  assert.match(editor, /if \(!meeting\) \{/);
});

test("student meeting page separates the next, later, and past meetings", async () => {
  const page = await readFile(new URL("../app/weekly/page.tsx", import.meta.url), "utf8");
  const schedule = await readFile(new URL("../components/StudentMeetingSchedule.tsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(page, /<StudentMeetingSchedule initialNow=\{result\.now\} meetings=\{result\.meetings\}/);
  assert.match(schedule, /meeting\.meetingNumber \? <MeetingNumber/);
  assert.match(schedule, /下一次直播/);
  assert.match(schedule, /后续直播安排/);
  assert.match(schedule, /往期直播与回放/);
  assert.match(schedule, /暂无新的直播安排/);
  assert.match(schedule, /观看直播回放/);
  assert.match(schedule, /暂无回放/);
  assert.match(schedule, /<details className="meeting-group quiet-card">/);
  assert.match(schedule, /splitMeetingDescription\(meeting\.description\)/);
  assert.match(schedule, /getStudentMeetingStatus\(meeting\.scheduledAt, now\)/);
  assert.match(schedule, /window\.setTimeout/);
  assert.match(schedule, /getMeetingStatusLabel\(status\)/);
  assert.doesNotMatch(schedule, /dangerouslySetInnerHTML/);
  assert.match(styles, /\.meeting-description\s*\{[^}]*white-space:\s*pre-wrap;/);
  assert.match(styles, /\.meeting-description,[\s\S]*overflow-wrap:\s*anywhere;/);
  assert.match(styles, /\.meeting-group summary/);
});

test("admin meetings sort latest first while student meetings remain earliest first", async () => {
  const source = await readFile(new URL("./teacher-operations-data.ts", import.meta.url), "utf8");
  assert.equal((source.match(/\.order\("scheduled_at", \{ ascending: false \}\)/g) ?? []).length, 1);
  assert.equal((source.match(/\.order\("scheduled_at", \{ ascending: true \}\)/g) ?? []).length, 1);
});

test("admin meetings filter and summarize the selected camp with a collapsed creator", async () => {
  const editor = await readFile(new URL("../components/MeetingManager.tsx", import.meta.url), "utf8");
  assert.match(editor, /meeting\.campId === selectedCampId/);
  assert.match(editor, /已创建 \{selectedMeetings\.length\} 次线上见面/);
  assert.match(editor, /已结束 \{endedCount\} 次 · 未开始 \{upcomingCount\} 次/);
  assert.match(editor, /creating\s*\?/);
  assert.match(editor, /selectedCampId=\{selectedCampId\}/);
  assert.doesNotMatch(editor, /加入会议/);
});
