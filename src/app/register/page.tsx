"use client";

import Link from "next/link";
import { Eye, EyeOff, UserPlus } from "lucide-react";
import { FormEvent, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import {
  getCampInviteMessage,
  isCampInviteSuccess,
  redeemCampInvite,
} from "@/lib/camp-invite";
import { validateRegistrationFields } from "@/lib/password-auth";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function RegisterPage() {
  const configured = isSupabaseConfigured();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirmation, setShowPasswordConfirmation] = useState(false);
  const [invitationCode, setInvitationCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateRegistrationFields(
      displayName,
      email,
      password,
      passwordConfirmation,
      invitationCode,
    );
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    setError("");
    setMessage("");

    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: { data: { display_name: displayName.trim() } },
      });
      if (signUpError) throw signUpError;

      if (data.session) {
        const inviteResult = await redeemCampInvite(supabase, invitationCode);
        if (isCampInviteSuccess(inviteResult.resultCode)) {
          window.location.assign("/spaces");
          return;
        }

        setError(`账号已创建，但未能加入训练营：${getCampInviteMessage(inviteResult.resultCode)}`);
        return;
      }

      setMessage("账号已创建。请完成邮箱确认并登录，然后在加入训练营页面输入邀请码。");
    } catch {
      setError("注册失败。邮箱可能已注册，或密码不符合要求。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="app-shell">
      <section className="screen">
        <div className="hero">
          <BrandMark size={58} style={{ marginBottom: 18 }} />
          <p className="kicker">学生注册</p>
          <h1>创建你的共读账号。</h1>
          <p>新账号会自动获得 student 角色。</p>
        </div>

        <form className="quiet-card" onSubmit={handleSubmit}>
          <label className="field">昵称
            <input autoComplete="nickname" onChange={(event) => setDisplayName(event.target.value)} placeholder="请输入你的昵称" value={displayName} />
          </label>
          <label className="field">邮箱
            <input aria-describedby="register-email-help" autoComplete="email" onChange={(event) => setEmail(event.target.value)} placeholder="请输入你的邮箱" type="email" value={email} />
          </label>
          <p className="field-help" id="register-email-help">
            请填写您已经拥有、能够正常接收邮件的电子邮箱。请勿自行编写邮箱地址，否则将无法通过邮件找回密码。
          </p>
          <div className="field">
            <label htmlFor="register-password">密码</label>
            <div className="register-password-row">
              <input
                aria-describedby="register-password-help"
                autoCapitalize="none"
                autoComplete="new-password"
                id="register-password"
                onChange={(event) => setPassword(event.target.value)}
                placeholder="请输入密码"
                spellCheck={false}
                type={showPassword ? "text" : "password"}
                value={password}
              />
              <button
                aria-controls="register-password"
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
                className="button ghost"
                onClick={() => setShowPassword((visible) => !visible)}
                type="button"
              >
                {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
              </button>
            </div>
          </div>
          <p className="field-help" id="register-password-help">
            密码至少需要 6 个字符。数字、字母（大写或小写）和特殊符号均可选。
          </p>
          <div className="field">
            <label htmlFor="register-password-confirmation">确认密码</label>
            <div className="register-password-row">
              <input
                autoCapitalize="none"
                autoComplete="new-password"
                id="register-password-confirmation"
                onChange={(event) => setPasswordConfirmation(event.target.value)}
                placeholder="请再次输入密码"
                spellCheck={false}
                type={showPasswordConfirmation ? "text" : "password"}
                value={passwordConfirmation}
              />
              <button
                aria-controls="register-password-confirmation"
                aria-label={showPasswordConfirmation ? "隐藏确认密码" : "显示确认密码"}
                className="button ghost"
                onClick={() => setShowPasswordConfirmation((visible) => !visible)}
                type="button"
              >
                {showPasswordConfirmation ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
              </button>
            </div>
          </div>
          <label className="field">训练营邀请码
            <input
              autoCapitalize="characters"
              autoComplete="off"
              onChange={(event) => setInvitationCode(event.target.value)}
              placeholder="请输入训练营邀请码"
              value={invitationCode}
            />
          </label>
          <p className="notice">邀请码由训练营管理员提供，系统会在注册后安全验证。</p>
          {message ? <p className="success-notice" role="status">{message}</p> : null}
          {error ? <p className="notice" role="alert">{error}</p> : null}
          <button className="button full" disabled={!configured || submitting} type="submit">
            <UserPlus size={18} /> {submitting ? "正在注册..." : "创建账号"}
          </button>
        </form>

        <p style={{ textAlign: "center", marginTop: 18 }}>已有账号？ <Link href="/login">返回登录</Link></p>
        <p style={{ textAlign: "center", marginTop: 10 }}><Link href="/join-camp">已注册？加入训练营</Link></p>
        {!configured ? <p className="notice" role="alert">尚未配置 Supabase。</p> : null}
      </section>
    </main>
  );
}
