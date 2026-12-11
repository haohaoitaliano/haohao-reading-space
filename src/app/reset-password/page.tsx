"use client";

import Link from "next/link";
import { KeyRound } from "lucide-react";
import { FormEvent, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { validateNewPasswordFields } from "@/lib/password-auth";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function ResetPasswordPage() {
  const configured = isSupabaseConfigured();
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || success) return;

    const validationError = validateNewPasswordFields(password, passwordConfirmation);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const supabase = createSupabaseBrowserClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      await supabase.auth.signOut({ scope: "local" });
      setSuccess(true);
    } catch {
      setError("暂时无法设置新密码。链接可能已过期，请返回登录页重新发送邮件。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="app-shell">
      <section className="screen">
        <div className="hero">
          <BrandMark size={58} style={{ marginBottom: 18 }} />
          <h1>设置新密码。</h1>
          <p>新密码设置成功后，请重新登录共读空间。</p>
        </div>

        <form className="quiet-card" onSubmit={handleSubmit}>
          <label className="field">
            新密码
            <input
              autoComplete="new-password"
              disabled={success}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="至少 6 个字符"
              type="password"
              value={password}
            />
          </label>
          <label className="field">
            确认新密码
            <input
              autoComplete="new-password"
              disabled={success}
              onChange={(event) => setPasswordConfirmation(event.target.value)}
              placeholder="请再次输入新密码"
              type="password"
              value={passwordConfirmation}
            />
          </label>
          {success ? (
            <p className="success-notice" role="status">新密码已设置成功，请重新登录。</p>
          ) : null}
          {error ? <p className="notice" role="alert">{error}</p> : null}
          {success ? (
            <Link className="button full" href="/login">返回登录</Link>
          ) : (
            <button className="button full" disabled={!configured || submitting} type="submit">
              <KeyRound size={18} />
              {submitting ? "正在保存..." : "设置新密码"}
            </button>
          )}
        </form>

        {!configured ? <p className="notice" role="alert">尚未配置 Supabase。</p> : null}
      </section>
    </main>
  );
}
