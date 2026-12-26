import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { createBrowserClient } from "@supabase/ssr";
import { buildLoginSessionCheck } from "../auth-redirect.ts";

// Run the actual Next proxy with the same aliases as the application.
const hooks = registerHooks({
  resolve(name, context, resolve) {
    if (name === "next/server") name += ".js";
    if (name === "./config") name += ".ts";
    if (name.startsWith("@/lib/")) name = "../" + name.slice(6) + ".ts";
    return resolve(name, context);
  },
});
const { updateSupabaseSession } = await import("./proxy.ts");
hooks.deregister();

test("Safari 16 API subset: password login, persisted cookies and verified profile redirects", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://login-test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-key";
  const user = { id: "reader", user_metadata: { role: "admin" } };
  let profile = { id: user.id, role: "student", status: "active" };
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const session = {
    user, expires_in: 3600, expires_at: exp, refresh_token: "test-refresh", token_type: "bearer",
    access_token: [encode({ alg: "HS256" }), encode({ sub: user.id, exp }), "dGVzdA"].join("."),
  };
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/token") return Response.json(session);
    if (url.pathname === "/auth/v1/user") return Response.json(user);
    assert.equal(url.pathname, "/rest/v1/profiles");
    assert.equal(url.searchParams.get("id"), "eq.reader");
    return Response.json(profile ? [profile] : []);
  });

  const jar = new Map();
  const client = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL, "test-key", {
    isSingleton: false,
    cookies: {
      getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const restore = [];
  for (const [obj, key] of [[Promise, "withResolvers"], [AbortSignal, "any"], [Object, "groupBy"], [URL, "canParse"]]) {
    const descriptor = Object.getOwnPropertyDescriptor(obj, key);
    if (descriptor) {
      restore.push(() => Object.defineProperty(obj, key, descriptor));
      delete obj[key];
    }
  }
  let check;
  try {
    const { error } = await client.auth.signInWithPassword({ email: "reader@example.org", password: "example" });
    assert.ifError(error);
    check = buildLoginSessionCheck("?next=%2Fteacher%2Fcourses&role=admin");
  } finally {
    restore.forEach((fn) => fn());
  }

  const cookie = Array.from(jar, ([name, value]) => name + "=" + value).join("; ");
  const origin = "https://reading.example.org";
  const run = (path, value = cookie) => updateSupabaseSession(new NextRequest(origin + path, { headers: { cookie: value } }));
  const expectPath = async (path, target, value) => {
    const response = await run(path, value);
    assert.equal(response.headers.get("location"), origin + target);
    return response;
  };
  await expectPath(check, "/auth/error?reason=missing_user", "");
  await expectPath(check, "/spaces");
  await expectPath("/teacher", "/spaces");
  await expectPath("/forbidden", "/spaces");
  await expectPath(buildLoginSessionCheck("?next=/home/../teacher"), "/spaces");
  await expectPath(buildLoginSessionCheck("?next=%2Fcircle%3Fday%3D4"), "/circle?day=4");
  const expired = "base64-" + encode({ ...session, expires_at: exp - 3700 });
  const refreshed = await expectPath(check, "/spaces", "sb-login-test-auth-token=" + expired);
  assert.ok(refreshed.cookies.get("sb-login-test-auth-token")?.value);
  assert.match(refreshed.headers.get("cache-control"), /no-store/);
  profile.status = "disabled";
  await expectPath(check, "/forbidden");
  profile = { ...profile, role: "admin", status: "active" };
  await expectPath(check, "/teacher/courses");
  profile = null;
  await expectPath(check, "/auth/error?reason=profile_failed");
});
