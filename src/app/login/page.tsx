"use client";

import Link from "next/link";
import { LogIn } from "lucide-react";
import { FormEvent, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { buildMagicLinkRedirect, getSafePostLoginPath } from "@/lib/auth-redirect";
import { getPostLoginPath, type AuthProfile } from "@/lib/auth-policy";
import { validateLoginFields, validatePasswordResetEmail } from "@/lib/password-auth";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function LoginPage() {
  const configured = isSupabaseConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetMessage, setResetMessage] = useState("");
  const [resetError, setResetError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateLoginFields(email, password);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (signInError) throw signInError;

      const { data: profile } = await supabase
        .from("profiles")
        .select("id, display_name, role, status")
        .eq("id", data.user.id)
        .maybeSingle<AuthProfile>();

      if (!profile || profile.status !== "active") {
        window.location.assign("/forbidden");
        return;
      }

      const next = new URLSearchParams(window.location.search).get("next");
      const destination = getSafePostLoginPath(next, profile.role) ?? getPostLoginPath(profile.role);
      window.location.assign(destination);
    } catch {
      setError("邮箱或密码不正确，请重新输入。");
      setSubmitting(false);
    }
  }

  function showPasswordReset() {
    setResetEmail(email);
    setResetError("");
    setResetMessage("");
    setResetMode(true);
  }

  async function handlePasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resetSubmitting || resetMessage) return;

    const validationError = validatePasswordResetEmail(resetEmail);
    if (validationError) {
      setResetError(validationError);
      return;
    }

    setResetSubmitting(true);
    setResetError("");

    try {
      const supabase = createSupabaseBrowserClient();
      const { error: resetPasswordError } = await supabase.auth.resetPasswordForEmail(
        resetEmail.trim().toLowerCase(),
        { redirectTo: buildMagicLinkRedirect(window.location.origin, "/reset-password") },
      );
      if (resetPasswordError) throw resetPasswordError;

      setResetMessage("我们会发送一封重置密码邮件到你的邮箱。请检查收件箱和垃圾邮件。");
    } catch {
      setResetError("暂时无法发送重置邮件，请稍后再试。");
    } finally {
      setResetSubmitting(false);
    }
  }

  return (
    <main className="app-shell">
      <section className="screen">
        <div className="hero">
          <BrandMark size={58} style={{ marginBottom: 18 }} />
          <h1>登录好好意语共读空间。</h1>
          <p>使用注册邮箱和密码继续学习。</p>
        </div>

        {resetMode ? (
          <form className="quiet-card" noValidate onSubmit={handlePasswordReset}>
            <h2>重置密码</h2>
            <p>输入你注册学生账号时使用的邮箱。</p>
            <label className="field">
              注册邮箱
              <input
                autoCapitalize="none"
                autoComplete="email"
                inputMode="email"
                onChange={(event) => setResetEmail(event.target.value)}
                placeholder="请输入你的注册邮箱"
                type="email"
                value={resetEmail}
              />
            </label>
            {resetMessage ? <p className="success-notice" role="status">{resetMessage}</p> : null}
            {resetError ? <p className="notice" role="alert">{resetError}</p> : null}
            <button
              className="button full"
              disabled={!configured || resetSubmitting || Boolean(resetMessage)}
              type="submit"
            >
              {resetSubmitting ? "正在发送..." : resetMessage ? "邮件已发送" : "发送重置邮件"}
            </button>
            <button
              className="auth-text-button"
              onClick={() => setResetMode(false)}
              type="button"
            >
              返回登录
            </button>
          </form>
        ) : (
          <form className="quiet-card" onSubmit={handleSubmit}>
          <label className="field">
            邮箱
            <input
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="请输入你的邮箱"
              type="email"
              value={email}
            />
          </label>
          <label className="field">
            密码
            <input
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入密码"
              type="password"
              value={password}
            />
          </label>
          <div className="forgot-password-row">
            <button className="auth-text-button" onClick={showPasswordReset} type="button">
              忘记密码？
            </button>
          </div>
          {error ? <p className="notice" role="alert">{error}</p> : null}
          <button className="button full" disabled={!configured || submitting} type="submit">
            <LogIn size={18} />
            {submitting ? "正在登录..." : "登录"}
          </button>
          </form>
        )}

        <p className="student-register-link">
          还没有账号？ <Link href="/register">创建学生账号</Link>
        </p>
        {!configured ? <p className="notice" role="alert">尚未配置 Supabase。</p> : null}
      </section>
    </main>
  );
}
