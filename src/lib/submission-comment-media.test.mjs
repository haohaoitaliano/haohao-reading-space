import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSubmissionCommentMediaPath,
  SUBMISSION_COMMENT_AUDIO_MAX_BYTES,
  SUBMISSION_COMMENT_AUDIO_MAX_SECONDS,
  validateSubmissionCommentAudio,
  validateSubmissionCommentImage,
} from "./submission-comment-media.ts";

test("comment audio accepts browser recordings and manual M4A or MP3 under 8 MB", () => {
  assert.equal(validateSubmissionCommentAudio({ name: "voice.m4a", type: "audio/mp4", size: 1024 }, "manual_upload"), null);
  assert.equal(validateSubmissionCommentAudio({ name: "voice.mp3", type: "audio/mpeg", size: 1024 }, "manual_upload"), null);
  assert.equal(validateSubmissionCommentAudio({ name: "voice.webm", type: "audio/webm", size: 1024 }, "browser_recording"), null);
  assert.match(validateSubmissionCommentAudio({ name: "voice.webm", type: "audio/webm", size: 1024 }, "manual_upload"), /M4A.*MP3/);
  assert.equal(validateSubmissionCommentAudio({ name: "voice.mp3", type: "audio/mpeg", size: 4 * 1024 * 1024 }, "manual_upload"), null);
  assert.match(validateSubmissionCommentAudio({ name: "voice.mp3", type: "audio/mpeg", size: SUBMISSION_COMMENT_AUDIO_MAX_BYTES + 1 }, "manual_upload"), /8 MB/);
});

test("all comment recordings share the 120-second allowance", () => {
  assert.equal(SUBMISSION_COMMENT_AUDIO_MAX_SECONDS, 120);
});

test("comment images accept JPG PNG and WebP and use camp-scoped paths", () => {
  for (const [name, type] of [["photo.jpg", "image/jpeg"], ["photo.png", "image/png"], ["photo.webp", "image/webp"]]) {
    assert.equal(validateSubmissionCommentImage({ name, type, size: 1024 }), null);
  }
  assert.equal(buildSubmissionCommentMediaPath({ campId: "camp", userId: "user", commentId: "comment", kind: "image", extension: "webp" }), "camp/user/comment/image.webp");
  assert.equal(validateSubmissionCommentImage({ name: "wechat-photo.jpg", type: "image/jpeg", size: Math.round(3.9 * 1024 * 1024) }), null);
  assert.equal(validateSubmissionCommentImage({ name: "boundary.jpg", type: "image/jpeg", size: 5 * 1024 * 1024 }), null);
  assert.match(validateSubmissionCommentImage({ name: "large.jpg", type: "image/jpeg", size: 5 * 1024 * 1024 + 1 }), /5 MB/);
});
