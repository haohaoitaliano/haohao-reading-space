"use client";

import { ArrowDown, ArrowUp, GripVertical, Plus, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type DragEvent, type PointerEvent } from "react";
import { saveCourseOrder } from "@/app/teacher/course-order-actions";
import {
  buildCourseOrderPreview, getOrderBoundary,
  type OrderCamp, type OrderCourse, type OrderEntry, type OrderPreviewRow,
} from "@/lib/course-order";
import { formatDateTimeLocalInZone, formatUnlockDateTime } from "@/lib/course-schedule";
import type { OrderMeeting } from "@/lib/teacher-course-order-data";

function entryKey(entry: OrderEntry) { return entry.id ?? entry.key; }

export function TeacherCourseOrder({ camp, courses, meetings, initialNow }: {
  camp: OrderCamp; courses: OrderCourse[]; meetings: OrderMeeting[]; initialNow: number;
}) {
  const router = useRouter();
  const boundary = getOrderBoundary(courses, initialNow);
  const fixed = courses.filter((course) => course.dayNumber === 0 || course.dayNumber <= boundary);
  const movable = courses.filter((course) => course.dayNumber > boundary && course.dayNumber > 0);
  const [entries, setEntries] = useState<OrderEntry[]>(movable.map((course) => ({ id: course.id })));
  const [syncUnlockDates, setSyncUnlockDates] = useState(true);
  const [preview, setPreview] = useState<OrderPreviewRow[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pointerEntry = useRef<string | null>(null);
  const byId = useMemo(() => new Map(courses.map((course) => [course.id, course])), [courses]);
  const meetingDates = useMemo(() => meetings.map((meeting) =>
    formatDateTimeLocalInZone(meeting.scheduledAt, camp.timezone).slice(0, 10)), [meetings, camp.timezone]);
  const hasChanges = entries.length !== movable.length
    || entries.some((entry, index) => entry.id !== movable[index]?.id);

  function changeEntries(next: OrderEntry[]) {
    setEntries(next);
    setPreview(null);
    setError("");
  }

  function move(from: number, to: number) {
    if (from < 0 || to < 0 || from >= entries.length || to >= entries.length || from === to) return;
    const next = [...entries];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    changeEntries(next);
  }

  function moveByKey(sourceKey: string, targetKey: string) {
    move(entries.findIndex((entry) => entryKey(entry) === sourceKey),
      entries.findIndex((entry) => entryKey(entry) === targetKey));
  }

  function insert(index: number) {
    const next = [...entries];
    next.splice(index, 0, { id: null, key: crypto.randomUUID(), title: "" });
    changeEntries(next);
  }

  function cancelChanges() {
    setEntries(movable.map((course) => ({ id: course.id })));
    setSyncUnlockDates(true);
    setPreview(null);
    setError("");
  }

  function onDrop(event: DragEvent<HTMLElement>, targetKey: string) {
    event.preventDefault();
    const sourceKey = event.dataTransfer.getData("text/plain");
    if (sourceKey) moveByKey(sourceKey, targetKey);
  }

  function onPointerEnd(event: PointerEvent<HTMLButtonElement>) {
    const sourceKey = pointerEntry.current;
    pointerEntry.current = null;
    if (!sourceKey) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-order-entry]");
    const targetKey = target?.dataset.orderEntry;
    if (targetKey) moveByKey(sourceKey, targetKey);
  }

  function showPreview() {
    const result = buildCourseOrderPreview(courses, entries, camp, syncUnlockDates, Date.now(), meetingDates);
    if (result.error) { setError(result.error); setPreview(null); return; }
    setError("");
    setPreview(result.rows);
  }

  async function save() {
    if (!preview || saving) return;
    setSaving(true);
    setError("");
    try {
      const result = await saveCourseOrder({ camp, courses, meetings, entries, preview, syncUnlockDates });
      if (!result.success) { setError(result.message); setPreview(null); return; }
      router.replace(`/teacher/courses?camp=${encodeURIComponent(camp.id)}`);
      router.refresh();
    } catch {
      setError("保存失败，请刷新课程列表后重试。");
      setPreview(null);
    } finally { setSaving(false); }
  }

  return <section className="stack">
    {fixed.length ? <section className="stack" aria-label="固定课程">
      <h2>保持不变</h2>
      {fixed.map((course) => <article className="item-card" key={course.id}>
        <p className="kicker">Giorno {course.dayNumber} · 已锁定</p>
        <h3>{course.italianTitle}</h3>
        <p className="course-order-date">{formatUnlockDateTime(course.unlockAt, camp.timezone)}</p>
      </article>)}
    </section> : null}

    <section className="stack" aria-label="可调整课程">
      <div className="row"><h2>待安排课程</h2><span className="pill muted">{movable.length} 节可调整</span></div>
      <button className="button ghost full" type="button" onClick={() => insert(0)}><Plus size={16} /> 在这里插入新课程</button>
      {entries.map((entry, index) => {
        const course = entry.id === null ? null : byId.get(entry.id);
        return <div key={entryKey(entry)} className="stack">
          <article className="item-card course-order-card" data-order-entry={entryKey(entry)}
            draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", entryKey(entry))}
            onDragOver={(event) => event.preventDefault()} onDrop={(event) => onDrop(event, entryKey(entry))}>
            <div className="course-order-card-content">
              <button type="button" className="button ghost course-order-handle" aria-label="拖动调整课程"
                onPointerDown={(event) => { if (event.pointerType !== "mouse") pointerEntry.current = entryKey(entry); }}
                onPointerUp={onPointerEnd} onPointerCancel={() => { pointerEntry.current = null; }}>
                <GripVertical size={18} />
              </button>
              <div className="course-order-details">
                <p className="kicker">{course ? `原 Giorno ${course.dayNumber}` : "新课程 · 草稿"}</p>
                {course ? <><h3>{course.italianTitle}</h3><p className="course-order-date">{course.chineseTitle} · {formatUnlockDateTime(course.unlockAt, camp.timezone)}</p></>
                  : <label className="field">意大利语标题
                    <input value={entry.title} maxLength={160} onChange={(event) => changeEntries(entries.map((item, itemIndex) =>
                      itemIndex === index && item.id === null ? { ...item, title: event.target.value } : item))} />
                  </label>}
              </div>
            </div>
            <div className="course-order-buttons">
              <button className="button ghost" type="button" aria-label={`上移${course?.italianTitle ?? "新课程"}`}
                disabled={index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={16} /></button>
              <button className="button ghost" type="button" aria-label={`下移${course?.italianTitle ?? "新课程"}`}
                disabled={index === entries.length - 1} onClick={() => move(index, index + 1)}><ArrowDown size={16} /></button>
              {entry.id === null ? <button className="button ghost" type="button"
                onClick={() => changeEntries(entries.filter((_, itemIndex) => itemIndex !== index))}>移除</button> : null}
            </div>
          </article>
          <button className="button ghost full" type="button" onClick={() => insert(index + 1)}><Plus size={16} /> 在下方插入新课程</button>
        </div>;
      })}
    </section>

    <label className="course-order-option"><input type="checkbox" checked={syncUnlockDates}
      onChange={(event) => { setSyncUnlockDates(event.target.checked); setPreview(null); setError(""); }} />
      按训练营原有规则同步顺延自动解锁日期</label>
    <p className="course-order-date">关闭后，改号课程会保留原解锁时间；原本手动设置的日期始终保留。直播时间不会改动。</p>
    <div className="row">
      <button className="button" type="button" disabled={!hasChanges || saving} onClick={showPreview}>预览编号和日期变更</button>
      {preview ? <button className="button ghost" type="button" onClick={cancelChanges}>取消调整</button> : null}
    </div>
    {error ? <p className="notice" role="alert">{error}</p> : null}
    {preview ? <section className="quiet-card stack" aria-label="保存前预览">
      <h2>保存前预览</h2>
      {preview.map((row) => {
        const course = row.entry.id === null ? null : byId.get(row.entry.id);
        return <article className="course-order-preview-row" key={entryKey(row.entry)}>
          <strong>{course?.italianTitle ?? (row.entry.id === null ? row.entry.title : "新课程")}</strong>
          <span>{row.oldDay === null ? "新课程" : `Giorno ${row.oldDay}`} → Giorno {row.newDay}</span>
          <span>{row.oldDay === null ? "新建草稿" : formatUnlockDateTime(row.oldUnlockAt, camp.timezone)} → {formatUnlockDateTime(row.newUnlockAt, camp.timezone)}</span>
        </article>;
      })}
      <p className="course-order-date">确认后仅调整本训练营的课程编号与必要的解锁设置；新课程将以草稿创建。</p>
      <button className="button" type="button" disabled={saving} onClick={save}><Save size={16} /> {saving ? "保存中…" : "确认并保存"}</button>
    </section> : null}
  </section>;
}
