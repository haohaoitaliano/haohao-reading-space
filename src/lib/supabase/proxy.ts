import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getAuthenticatedRouteRedirect,
  getCampMembershipRedirect,
  requiresCampMembership,
  type AuthProfile,
} from "@/lib/auth-policy";
import { getSafePostLoginPath } from "@/lib/auth-redirect";
import { ACTIVE_CAMP_COOKIE, getActiveCampCookieOptions, getExpiredActiveCampCookieOptions } from "@/lib/active-camp-cookie";
import { getSupabaseConfig, isSupabaseConfigured } from "./config";

const publicPaths = new Set(["/", "/login", "/register", "/auth/callback", "/auth/error", "/auth/logout", "/forbidden"]);

function copyUrl(request: NextRequest, pathname: string) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = "";
  return url;
}

export async function updateSupabaseSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const pathname = request.nextUrl.pathname;

  // Only the password handler may write cookies on this request. Refreshing
  // a previous session here could overwrite the newly issued Set-Cookie headers.
  if (pathname === "/auth/password") return response;

  if (!isSupabaseConfigured()) {
    if (!publicPaths.has(pathname)) {
      const url = copyUrl(request, "/login");
      url.searchParams.set("setup", "missing");
      return NextResponse.redirect(url);
    }
    return response;
  }

  const checkingLogin = pathname === "/login" && request.nextUrl.searchParams.get("session") === "check";

  function redirectWithCookies(url: URL) {
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }

  const { url, publishableKey } = getSupabaseConfig();
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const loginCookieCount = checkingLogin
    ? request.cookies.getAll().filter(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name)).length
    : 0;
  const { data, error } = await supabase.auth.getClaims();
  const userId = typeof data?.claims?.sub === "string" ? data.claims.sub : null;

  if (error || !userId) {
    if (checkingLogin) {
      console.warn("[auth/login] session check failed", {
        cookieCount: loginCookieCount,
        reason: error?.name ?? "missing_claims",
      });
      const url = copyUrl(request, "/auth/error");
      url.searchParams.set("reason", "missing_user");
      return redirectWithCookies(url);
    }
    if (!publicPaths.has(pathname)) {
      const loginUrl = copyUrl(request, "/login");
      loginUrl.searchParams.set("next", pathname);
      return redirectWithCookies(loginUrl);
    }
    return response;
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, display_name, role, status")
    .eq("id", userId)
    .maybeSingle<AuthProfile>();

  if (!profile) {
    if (pathname === "/auth/error") return response;
    const url = copyUrl(request, "/auth/error");
    url.searchParams.set("reason", "profile_failed");
    return redirectWithCookies(url);
  }

  if (checkingLogin && profile.status === "active") {
    const next = getSafePostLoginPath(request.nextUrl.searchParams.get("next"), profile.role);
    if (next) return redirectWithCookies(new URL(next, request.url));
  }
  const roleRedirect = getAuthenticatedRouteRedirect(pathname, profile);
  if (roleRedirect) return redirectWithCookies(copyUrl(request, roleRedirect));

  if (
    profile.role === "student"
    && (requiresCampMembership(pathname) || pathname === "/join-camp" || pathname === "/spaces")
  ) {
    const { data: memberships } = await supabase
      .from("camp_members")
      .select("camp_id, camps(status)")
      .eq("user_id", userId)
      .eq("status", "active");

    const activeCampIds = ((memberships ?? []) as unknown as Array<{
      camp_id: string;
      camps: { status: string } | null;
    }>)
      .filter((membership) => membership.camps?.status === "active")
      .map((membership) => membership.camp_id);
    const selectedCampId = request.cookies.get(ACTIVE_CAMP_COOKIE)?.value ?? null;
    let hasSelectedCamp = Boolean(selectedCampId && activeCampIds.includes(selectedCampId));
    if (!selectedCampId && activeCampIds.length === 1) {
      hasSelectedCamp = true;
      response.cookies.set(ACTIVE_CAMP_COOKIE, activeCampIds[0], getActiveCampCookieOptions());
    }
    if (selectedCampId && !hasSelectedCamp) {
      response.cookies.set(ACTIVE_CAMP_COOKIE, "", getExpiredActiveCampCookieOptions());
    }

    const membershipRedirect = getCampMembershipRedirect(pathname, profile, {
      hasActiveMembership: activeCampIds.length > 0,
      hasSelectedCamp,
    });
    if (membershipRedirect) {
      return redirectWithCookies(copyUrl(request, membershipRedirect));
    }
  }

  return response;
}
