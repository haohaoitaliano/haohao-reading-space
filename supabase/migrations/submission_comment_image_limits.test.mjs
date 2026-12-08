import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL("./202612080001_extend_submission_comment_image_limit.sql", import.meta.url);
const multimediaUrl = new URL("./202610310003_multimedia_submission_comments.sql", import.meta.url);

const [migration, multimedia] = await Promise.all([
  readFile(migrationUrl, "utf8"),
  readFile(multimediaUrl, "utf8"),
]);

test("comment image metadata accepts the same five-megabyte boundary as the application", () => {
  assert.match(migration, /drop constraint if exists submission_comments_image_check/i);
  assert.match(migration, /image_size_bytes between 1 and 5242880/i);
  assert.match(migration, /image_mime_type in \('image\/jpeg', 'image\/png', 'image\/webp'\)/i);
});

test("comment image limit migration changes no rows, storage policies, or bucket visibility", () => {
  assert.doesNotMatch(migration, /\b(update|delete|insert)\b/i);
  assert.doesNotMatch(migration, /\b(policy|storage\.buckets|storage\.objects|public\s*=)\b/i);
  assert.match(multimedia, /'submission-comment-media'[\s\S]*false/i);
});
