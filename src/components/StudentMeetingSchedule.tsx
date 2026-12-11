"use client";

import { CalendarDays, ChevronDown, ExternalLink, PlayCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { MeetingNumber } from "@/components/MeetingNumber";
import { formatUnlockDateTime } from "@/lib/course-schedule";
import {
  getMeetingReplayUrl,
  getMeetingStatusLabel,
  getStudentMeetingStatus,
  MEETING_DURATION_MS,
  splitMeetingDescription,
} from "@/lib/meeting-details";
import type { WeeklyMeeting } from "@/lib/teacher-operations-data";

function MeetingCard({ meeting, now, past = false }: { meeting: WeeklyMeeting; now: number; past?: boolean }) {
  const status = getStudentMeetingStatus(meeting.scheduledAt, now);
  const replayUrl = getMeetingReplayUrl(meeting.description);

  return <article className="quiet-card stack">
    <div className="row start"><div><p className="kicker">Meeting</p><h2>{meeting.title}</h2></div><CalendarDays color="var(--sky)" /></div>
    <span className={`pill ${status === "upcoming" ? "sky" : status === "live" ? "olive" : "muted"}`}>{getMeetingStatusLabel(status)}</span>
    <p>{formatUnlockDateTime(meeting.scheduledAt, meeting.timezone)}（{meeting.timezone}）</p>
    {!past && meeting.description ? <p className="meeting-description">{splitMeetingDescription(meeting.description).map((part, index) => part.type === "link"
      ? <a href={part.value} key={`${part.value}-${index}`} rel="noreferrer" target="_blank">{part.value}</a>
      : part.value)}</p> : null}
    {meeting.meetingNumber ? <MeetingNumber value={meeting.meetingNumber} /> : null}
    {past
      ? replayUrl
        ? <a className="button secondary full" href={replayUrl} rel="noreferrer" target="_blank"><PlayCircle size={18} /> 观看直播回放</a>
        : <p className="muted-text meeting-replay-empty">暂无回放</p>
      : meeting.meetingUrl
        ? <a className="button full" href={meeting.meetingUrl} rel="noreferrer" target="_blank"><ExternalLink size={18} /> 加入会议</a>
        : null}
  </article>;
}

function MeetingList({ title, meetings, now, past = false }: { title: string; meetings: WeeklyMeeting[]; now: number; past?: boolean }) {
  if (!meetings.length) return null;
  return <details className="meeting-group quiet-card">
    <summary><span>{title}（{meetings.length}）</span><ChevronDown aria-hidden="true" size={20} /></summary>
    <div className="meeting-group-list stack">{meetings.map((meeting) => <MeetingCard key={meeting.id} meeting={meeting} now={now} past={past} />)}</div>
  </details>;
}

export function StudentMeetingSchedule({ meetings, initialNow }: { meetings: WeeklyMeeting[]; initialNow: number }) {
  const [now, setNow] = useState(initialNow);

  useEffect(() => {
    const currentTime = Date.now();
    const statusChangedWhileLoading = meetings.some((meeting) => (
      getStudentMeetingStatus(meeting.scheduledAt, currentTime)
      !== getStudentMeetingStatus(meeting.scheduledAt, now)
    ));
    if (statusChangedWhileLoading) {
      const timer = window.setTimeout(() => setNow(currentTime), 0);
      return () => window.clearTimeout(timer);
    }
    const nextBoundary = meetings
      .flatMap((meeting) => {
        const startsAt = new Date(meeting.scheduledAt).getTime();
        return [startsAt, startsAt + MEETING_DURATION_MS];
      })
      .filter((boundary) => boundary > currentTime)
      .sort((left, right) => left - right)[0];

    if (!nextBoundary) return;
    const delay = Math.min(nextBoundary - currentTime + 100, 2_147_483_647);
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [meetings, now]);

  const liveMeetings = meetings.filter((meeting) => getStudentMeetingStatus(meeting.scheduledAt, now) === "live");
  const upcomingMeetings = meetings.filter((meeting) => getStudentMeetingStatus(meeting.scheduledAt, now) === "upcoming");
  const pastMeetings = meetings
    .filter((meeting) => getStudentMeetingStatus(meeting.scheduledAt, now) === "ended")
    .toReversed();
  const featuredMeeting = liveMeetings[0] ?? upcomingMeetings[0] ?? null;
  const laterMeetings = featuredMeeting
    ? [...liveMeetings, ...upcomingMeetings].filter((meeting) => meeting.id !== featuredMeeting.id)
    : [];

  return <div className="stack meeting-sections">
    <section className="stack" aria-labelledby="next-meeting-title">
      <h2 id="next-meeting-title">下一次直播</h2>
      {featuredMeeting
        ? <MeetingCard meeting={featuredMeeting} now={now} />
        : <p className="notice">暂无新的直播安排</p>}
    </section>
    <MeetingList meetings={laterMeetings} now={now} title="后续直播安排" />
    <MeetingList meetings={pastMeetings} now={now} past title="往期直播与回放" />
  </div>;
}
