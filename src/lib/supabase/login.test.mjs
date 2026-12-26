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
    if (name.startsWith("@/lib/")) name = new URL("../" + name.slice(6) + ".ts", import.meta.url).href;
    return resolve(name, context);
  },
});
const { updateSupabaseSession } = await import("./proxy.ts");
const { POST } = await import("../../app/auth/password/route.ts");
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
  let rejectPassword = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/token") {
      if (rejectPassword) return Response.json({ message: "Invalid credentials" }, { status: 400 });
      return Response.json(session);
    }
    if (url.pathname === "/auth/v1/user") return Response.json(user);
    assert.equal(url.pathname, "/rest/v1/profiles");
    assert.equal(url.searchParams.get("id"), "eq.reader");
    return Response.json(profile ? [profile] : []);
  });

  const origin = "https://reading.example.org";
  const credentials = { email: "reader@example.org", password: "example" };
  const submit = (source = origin) => POST(new NextRequest(origin + "/auth/password", {
    method: "POST",
    headers: { origin: source, "content-type": "application/json" },
    body: JSON.stringify(credentials),
  }));
  assert.equal((await submit("https://other.example.org")).status, 403);
  rejectPassword = true;
  const rejected = await submit();
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.has("set-cookie"), false);
  rejectPassword = false;

  // Reproduce a browser silently discarding script writes. The SDK can report
  // a session even when the next request will have no cookies.
  const client = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL, "test-key", {
    isSingleton: false,
    cookies: {
      getAll: () => [],
      setAll: () => {},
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
    const { data, error } = await client.auth.signInWithPassword(credentials);
    assert.ifError(error);
    assert.ok(data.session);
    assert.equal((await client.auth.getSession()).data.session, null);
    check = buildLoginSessionCheck("?next=%2Fteacher%2Fcourses&role=admin");
  } finally {
    restore.forEach((fn) => fn());
  }

  const login = await submit();
  assert.equal(login.status, 204);
  assert.equal(await login.text(), "");
  assert.match(login.headers.get("cache-control"), /no-store/);
  const readCookies = (response) => response.headers.getSetCookie().map((line) => {
    assert.match(line, /; Secure/i);
    assert.match(line, /; SameSite=Lax/i);
    assert.match(line, /; Path=\//);
    assert.doesNotMatch(line, /; Domain=/i);
    return line.split(";")[0];
  });
  const cookie = readCookies(login).join("; ");
  assert.match(cookie, /^sb-login-test-auth-token=/);
  const run = (path, value = cookie) => updateSupabaseSession(new NextRequest(origin + path, { headers: { cookie: value } }));
  const expectPath = async (path, target, value) => {
    const response = await run(path, value);
    assert.equal(response.headers.get("location"), origin + target);
    return response;
  };
  await expectPath(check, "/auth/error?reason=missing_user", "");
  await expectPath(check, "/spaces");
  user.user_metadata.padding = "x".repeat(3500);
  const chunks = readCookies(await submit());
  assert.ok(chunks.length > 1);
  await expectPath(check, "/spaces", chunks.join("; "));
  delete user.user_metadata.padding;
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
