import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sourceUrl = new URL("./teacher-operations-data.ts", import.meta.url);

test("teacher progress reads saved recording and photo media independently", async () => {
  const source = await readFile(sourceUrl, "utf8");

  assert.match(source, /from\("student_submissions"\)[\s\S]*?\.select\("camp_id, user_id, course_id"\)/);
  assert.match(source, /from\("student_photo_submissions"\)[\s\S]*?\.select\("camp_id, user_id, course_id"\)/);
  assert.match(source, /from\("student_submissions"\)[\s\S]*?\.eq\("camp_id", camp\.id\)/);
  assert.match(source, /from\("student_photo_submissions"\)[\s\S]*?\.eq\("camp_id", camp\.id\)/);
  assert.match(source, /kind: "recording" as const/);
  assert.match(source, /kind: "photo" as const/);
});
