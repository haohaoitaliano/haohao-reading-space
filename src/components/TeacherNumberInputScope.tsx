"use client";

import type { ReactNode, WheelEvent } from "react";

export function TeacherNumberInputScope({ children }: { children: ReactNode }) {
  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    const target = event.target;

    if (target instanceof HTMLInputElement && target.type === "number") {
      target.blur();
    }
  }

  return <div className="teacher-area" onWheelCapture={handleWheel}>{children}</div>;
}
