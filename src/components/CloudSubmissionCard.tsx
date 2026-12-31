"use client";

import { LockKeyhole, RefreshCw, Trash2, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CloudSubmission } from "@/lib/cloud-submission-data";
import type { CloudPhotoSubmission } from "@/lib/photo-submission-data";
import { formatRecordingDuration } from "@/lib/recording-utils";
import { IDENTITY_LABEL_TEXT } from "@/lib/identity-label";
import { PhotoGallery } from "./PhotoGallery";
import { SubmissionInteractions } from "./SubmissionInteractions";

function formatSubmittedAt(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Rome",
  }).format(new Date(value));
}

function AssignmentRecordingPlayer({ id, label, enabled }: { id: string; label: string; enabled: boolean }) {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("正在准备播放器…");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    async function load() {
      try {
        const response = await fetch(`/api/student/submissions/${id}/audio`, { cache: "no-store" });
        const result = await response.json() as { url?: string; retryAfterSeconds?: number };
        if (!active) return;
        if (response.status === 202) {
          setStatus("正在处理录音…");
          timer = setTimeout(() => void load(), Math.max(1000, (result.retryAfterSeconds ?? 3) * 1000));
        } else if (response.ok && result.url) {
          setUrl(result.url);
          setStatus("");
        } else setStatus("录音暂时无法播放，请重试。");
      } catch { if (active) setStatus("录音暂时无法播放，请重试。"); }
    }
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [enabled, id, retry]);
  return <div className="stack" style={{ marginTop: 8 }}>
    <strong>{label}</strong>
    {url ? <audio controls onError={() => { setUrl(""); setStatus("录音暂时无法播放，请重试。"); }} preload="none" src={url} /> : <p className="notice" role="status">{status}</p>}
    {!url && status.includes("重试") ? <button className="button ghost" onClick={() => setRetry((value) => value + 1)} type="button">重新获取</button> : null}
  </div>;
}

export function CloudSubmissionCard({
  submission,
  manageable = false,
  showInteractions = false,
  assignmentId,
  focusCommentId,
  photos = [],
  recordings,
  text = "",
  editedAt = null,
}: {
  submission: CloudSubmission;
  manageable?: boolean;
  showInteractions?: boolean;
  assignmentId?: string;
  focusCommentId?: string;
  photos?: CloudPhotoSubmission["photos"];
  recordings?: Array<{ id: string; durationSeconds: number; position: number }>;
  text?: string;
  editedAt?: string | null;
}) {
  const router = useRouter();
  const hasAudio = !recordings && Boolean(submission.audioUrl);
  const hasPlayableAudio = hasAudio || Boolean(recordings?.length);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const [audioLoading, setAudioLoading] = useState(false);
  const [shouldLoadAudio, setShouldLoadAudio] = useState(false);
  const [audioProcessing, setAudioProcessing] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [audioReloadKey, setAudioReloadKey] = useState(0);
  const audioRequestRef = useRef(0);
  const audioRefreshAttemptsRef = useRef(0);
  const cardRef = useRef<HTMLElement>(null);
  const isPublic = submission.visibility === "public";

  useEffect(() => {
    if (!hasPlayableAudio || shouldLoadAudio) return;
    const card = cardRef.current;
    if (!card || typeof IntersectionObserver === "undefined") {
      setShouldLoadAudio(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setShouldLoadAudio(true);
      observer.disconnect();
    }, { rootMargin: "500px 0px" });
    observer.observe(card);
    return () => observer.disconnect();
  }, [hasPlayableAudio, shouldLoadAudio]);

  useEffect(() => {
    if (!hasAudio || !shouldLoadAudio) return;
    audioRefreshAttemptsRef.current = 0;
    let pollTimeoutId: number | undefined;
    let fetchTimeoutId: number | undefined;
    let controller: AbortController | undefined;

    async function loadAudioUrl() {
      const requestId = ++audioRequestRef.current;
      controller = new AbortController();
      fetchTimeoutId = window.setTimeout(() => controller?.abort(), 10_000);
      let continueProcessing = false;
      setAudioLoading(true);
      setAudioError(false);

      try {
        const response = await fetch(submission.audioUrl, {
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await response.json() as {
          url?: string;
          status?: "processing" | "retrying";
          retryAfterSeconds?: number;
        };
        if (response.status === 202 && (result.status === "processing" || result.status === "retrying")) {
          continueProcessing = true;
          if (audioRequestRef.current === requestId) {
            setAudioUrl("");
            setAudioProcessing(true);
            const retryAfterMs = Math.max(1_000, Number(result.retryAfterSeconds || 3) * 1_000);
            pollTimeoutId = window.setTimeout(() => void loadAudioUrl(), retryAfterMs);
          }
          return;
        }
        if (!response.ok || !result.url) throw new Error("signed audio URL unavailable");
        if (audioRequestRef.current === requestId) {
          setAudioProcessing(false);
          setAudioUrl(result.url);
        }
      } catch {
        if (audioRequestRef.current === requestId) {
          setAudioProcessing(false);
          setAudioError(true);
        }
      } finally {
        if (fetchTimeoutId) window.clearTimeout(fetchTimeoutId);
        if (audioRequestRef.current === requestId) setAudioLoading(continueProcessing);
      }
    }

    const initialTimeoutId = window.setTimeout(() => void loadAudioUrl(), 0);
    return () => {
      window.clearTimeout(initialTimeoutId);
      if (pollTimeoutId) window.clearTimeout(pollTimeoutId);
      if (fetchTimeoutId) window.clearTimeout(fetchTimeoutId);
      controller?.abort();
      audioRequestRef.current += 1;
    };
  }, [audioReloadKey, hasAudio, shouldLoadAudio, submission.audioUrl]);

  function handleAudioError() {
    if (audioRefreshAttemptsRef.current === 0) {
      audioRefreshAttemptsRef.current = 1;
      setAudioError(false);
      setAudioUrl("");
      setAudioLoading(true);
      setAudioReloadKey((value) => value + 1);
      return;
    }
    setAudioError(true);
  }

  async function deleteSubmission() {
    if (!window.confirm(
      "确定删除这份作业吗？\n删除后将从作业圈和学习进度中移除，可以重新提交。",
    )) return;
    setBusy(true);
    setMessage("");
    const response = await fetch(assignmentId
      ? `/api/student/assignment-submissions/${assignmentId}`
      : `/api/student/submissions/${submission.id}`, { method: "DELETE" });
    const result = await response.json() as { message?: string };
    setBusy(false);
    setMessage(result.message ?? (response.ok ? "此次提交已删除。" : "删除失败，请重试。"));
    if (response.ok) router.refresh();
  }

  return (
    <article className="item-card local-submission-card" ref={cardRef}>
      <div className="row start">
        <div className="avatar">{submission.studentName.charAt(0) || "读"}</div>
        <div className="submission-card-main">
          <div className="row" style={{ justifyContent: "flex-start" }}>
            <strong>{submission.studentName}</strong>
            {submission.identityLabel && submission.identityLabel !== "student" ? <span className="pill olive">{IDENTITY_LABEL_TEXT[submission.identityLabel]}</span> : null}
            {submission.isOwn ? <span className="pill muted">我的作业</span> : null}
          </div>
          <p className="submission-course" lang="it">
            Giorno {submission.dayNumber} · {submission.courseTitle}
          </p>
          <p className="submission-meta">
            第 {submission.version} 次提交 · {formatSubmittedAt(submission.createdAt)}
            {editedAt ? " · 已编辑" : ""}
            {hasAudio ? ` · ${Math.round(submission.durationSeconds)} 秒` : ""}
            {hasAudio && submission.targetDurationSeconds && submission.durationSeconds <= submission.targetDurationSeconds ? " 🎯" : ""}
          </p>
          {hasAudio ? <audio
            aria-busy={audioLoading}
            controls
            onError={audioUrl ? handleAudioError : undefined}
            onLoadedMetadata={() => {
              audioRefreshAttemptsRef.current = 0;
              setAudioProcessing(false);
              setAudioError(false);
            }}
            preload="metadata"
            src={audioUrl || undefined}
          >
            当前浏览器不支持音频播放。
          </audio> : null}
          {recordings?.map((recording, index) => <AssignmentRecordingPlayer enabled={shouldLoadAudio} id={recording.id} key={recording.id} label={`第 ${index + 1} 段录音 · ${Math.round(recording.durationSeconds)} 秒`} />)}
          {text ? <p className="italian-text" lang="it" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</p> : null}
          {hasAudio && audioProcessing ? (
            <p className="submission-audio-status" role="status">正在处理录音…完成后会自动显示播放器。</p>
          ) : audioLoading && !audioUrl ? (
            <p className="submission-audio-status" role="status">正在准备播放器…</p>
          ) : null}
          {hasAudio && audioError ? (
            <div className="notice submission-audio-error" role="alert">
              <span>录音暂时无法播放，请重试；若仍失败，当前设备可能不支持此录音格式。</span>
              <button className="button ghost" onClick={() => {
                audioRefreshAttemptsRef.current = 0;
                setAudioError(false);
                setAudioUrl("");
                setAudioLoading(true);
                setAudioReloadKey((value) => value + 1);
              }} type="button">
                <RefreshCw size={16} />重新获取
              </button>
            </div>
          ) : null}
          {photos.length ? (
            <div style={{ marginTop: 12 }}><PhotoGallery ownerName={submission.studentName} photos={photos} /></div>
          ) : null}
          <div className="row" style={{ marginTop: 8 }}>
            <span className={`pill ${isPublic ? "sky" : "muted"}`}>
              {isPublic ? <Users size={13} /> : <LockKeyhole size={13} />}
              {isPublic ? "训练营内公开" : "仅老师可见"}
            </span>
            {recordings ? <span style={{ color: "var(--muted)", fontSize: 13 }}>{recordings.length} 段录音 · {photos.length} 张照片</span> : hasAudio ? <span style={{ color: "var(--muted)", fontSize: 13 }}>
              {formatRecordingDuration(submission.durationSeconds)}
            </span> : <span style={{ color: "var(--muted)", fontSize: 13 }}>{photos.length} 张照片</span>}
          </div>
          {manageable ? (
            <div className="stack" style={{ marginTop: 10 }}>
              {assignmentId ? <Link className="button secondary full" href={`/courses/giorno-${submission.dayNumber}?edit=${encodeURIComponent(assignmentId)}`}>编辑作业</Link> : null}
              <button className="button ghost full" disabled={busy} onClick={() => void deleteSubmission()} type="button">
                <Trash2 size={17} />删除作业
              </button>
            </div>
          ) : null}
          {showInteractions ? <SubmissionInteractions focusCommentId={focusCommentId} showEncouragement={submission.isOwn !== undefined} submission={submission} /> : null}
          {message ? <p className="notice" role="status">{message}</p> : null}
        </div>
      </div>
    </article>
  );
}
