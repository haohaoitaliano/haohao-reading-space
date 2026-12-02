"use client";

import { Save } from "lucide-react";
import { useActionState } from "react";
import { updateNickname, type UpdateNicknameResult } from "./actions";

const initialState: UpdateNicknameResult = { success: false, message: "" };

export function NicknameForm({ initialDisplayName }: { initialDisplayName: string }) {
  const [state, formAction, pending] = useActionState(updateNickname, initialState);
  const savedDisplayName = state.success && state.displayName ? state.displayName : initialDisplayName;

  return (
    <form action={formAction} className="quiet-card" style={{ marginTop: 14 }}>
      <label className="field" htmlFor="profile-display-name">
        修改昵称
        <input
          autoComplete="nickname"
          defaultValue={savedDisplayName}
          id="profile-display-name"
          key={savedDisplayName}
          maxLength={20}
          name="displayName"
          required
        />
      </label>
      <p className="field-help">1–20 个字符。保存后，作业圈、评论和教师端会同步显示新昵称。</p>
      {state.message ? (
        <p className={state.success ? "success-note" : "notice"} role={state.success ? "status" : "alert"}>
          {state.message}
        </p>
      ) : null}
      <button className="button full" disabled={pending} type="submit">
        <Save size={18} /> {pending ? "正在保存..." : "保存昵称"}
      </button>
    </form>
  );
}
