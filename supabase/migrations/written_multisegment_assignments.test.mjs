import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL("./20261231085702_written_and_multisegment_assignments.sql", import.meta.url);

test("assignment migration preserves old rows and constrains active media", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /written_requirement text\s+check/);
  assert.match(sql, /is_active boolean not null default true/);
  assert.match(sql, /student_assignment_active_recording_position/);
  assert.match(sql, /student_assignment_active_photo_position/);
  assert.match(sql, /audio_total \+ retained_audio_total > 3/);
  assert.match(sql, /edited_at = case when editing then now\(\)/);
  assert.match(sql, /deleted_at = now\(\)/);
  assert.doesNotMatch(sql, /delete from public\.student_(?:submissions|photo_submissions|assignment_submissions)/i);
  assert.doesNotMatch(sql, /update public\.course_contents set/i);
});

test("assignment migration keeps original media private and tied to the owner", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /existing\.user_id <> learner/);
  assert.match(sql, /target_camp_id/);
  assert.match(sql, /private\.can_read_course_content/);
  assert.doesNotMatch(sql, /revoke execute on function public\.complete_student_assignment/);
  assert.doesNotMatch(sql, /revoke delete on public\.student_assignment_submissions/);
  assert.match(sql, /student_media_object_is_stored/);
  assert.match(sql, /can_interact_with_public_assignment/);
});
