import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("no-check-in migration keeps existing courses unchanged and defaults new courses to required work", async () => {
  const sql = await readFile(new URL("./20261231084312_course_no_checkin.sql", import.meta.url), "utf8");
  assert.match(sql, /no_checkin_required boolean not null default false/i);
  assert.match(sql, /recording_assignment_required set default true/i);
  assert.match(sql, /photo_assignment_required set default true/i);
  assert.doesNotMatch(sql, /\b(update|delete|truncate)\s+(?:table\s+)?(?:public\.)?course_contents\b/i);
});
