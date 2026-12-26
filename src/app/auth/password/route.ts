import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { validateLoginFields } from "@/lib/password-auth";
import { getSupabaseConfig } from "@/lib/supabase/config";

function empty(status: number) {
  return new NextResponse(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) return empty(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return empty(415);
  const body = await request.json().catch(() => null);
  if (typeof body?.email !== "string" || typeof body.password !== "string" ||
      validateLoginFields(body.email, body.password)) return empty(400);

  const response = empty(204);
  const { url, publishableKey } = getSupabaseConfig();
  const supabase = createServerClient(url, publishableKey, {
    cookieOptions: { secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: "/" },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookies, headers) {
        for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    },
  });

  const { data, error } = await supabase.auth.signInWithPassword({
    email: body.email.trim().toLowerCase(),
    password: body.password,
  });
  if (error) {
    if (error.status === 429) return empty(429);
    return empty(error.status && error.status >= 400 && error.status < 500 ? 401 : 503);
  }
  if (!data.session || !data.user || !response.cookies.getAll().some((cookie) => cookie.value)) {
    console.warn("[auth/password] missing session or Set-Cookie");
    return empty(503);
  }
  return response;
}
