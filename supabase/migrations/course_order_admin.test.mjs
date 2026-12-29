import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL("./20261229205835_course_order_admin.sql", import.meta.url);

test("course ordering is admin-only and runs as one atomic database function", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /create function public\.reorder_courses_admin/i);
  assert.match(sql, /if not private\.is_admin\(\)/i);
  assert.match(sql, /lock table public\.courses, public\.weekly_meetings/i);
  assert.match(sql, /day_number = max_day \+ array_length\(planned_ids, 1\) \+ index_number/i);
  assert.match(sql, /course order preview changed/i);
  assert.match(sql, /unlock date preview changed/i);
  assert.match(sql, /course would unlock immediately/i);
  assert.match(sql, /revoke all on function public\.reorder_courses_admin[\s\S]*from public, anon/i);
  assert.doesNotMatch(sql, /update public\.(?:student_|camp_members|weekly_meetings)/i);
  assert.doesNotMatch(sql, /delete from|truncate|drop table|disable row level security/i);
});
