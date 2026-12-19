import { NextRequest, NextResponse } from "next/server";
import {
  getAllowedEmails,
  isAuthConfigured,
  isEmailAuthorized,
  sanitizeNextPath,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  signSessionToken,
  STATE_COOKIE_NAME,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;

  if (!isAuthConfigured()) {
    return NextResponse.redirect(new URL("/login?error=not_configured", origin));
  }

  const oauthErr = req.nextUrl.searchParams.get("error");
  if (oauthErr) {
    return NextResponse.redirect(new URL(`/login?error=oauth_denied`, origin));
  }

  const code = req.nextUrl.searchParams.get("code");
  const stateParam = req.nextUrl.searchParams.get("state");
  const stateCookieRaw = req.cookies.get(STATE_COOKIE_NAME)?.value;

  let expectedState = "";
  let nextPath = "/";
  if (stateCookieRaw) {
    try {
      const parsed = JSON.parse(stateCookieRaw) as { state?: string; next?: string };
      expectedState = parsed.state || "";
      nextPath = sanitizeNextPath(parsed.next);
    } catch {
      // invalid cookie
    }
  }

  if (!code || !stateParam || !expectedState || stateParam !== expectedState) {
    const failRes = NextResponse.redirect(new URL("/login?error=invalid_state", origin));
    failRes.cookies.delete(STATE_COOKIE_NAME);
    return failRes;
  }

  try {
    const redirectUri = `${origin}/api/auth/callback/google`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      cache: "no-store",
    });

    if (!tokenRes.ok) {
      const failRes = NextResponse.redirect(new URL("/login?error=token_exchange_failed", origin));
      failRes.cookies.delete(STATE_COOKIE_NAME);
      return failRes;
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      const failRes = NextResponse.redirect(new URL("/login?error=token_exchange_failed", origin));
      failRes.cookies.delete(STATE_COOKIE_NAME);
      return failRes;
    }

    const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      cache: "no-store",
    });

    if (!userRes.ok) {
      const failRes = NextResponse.redirect(new URL("/login?error=profile_fetch_failed", origin));
      failRes.cookies.delete(STATE_COOKIE_NAME);
      return failRes;
    }

    const profile = (await userRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!profile.email || !profile.email_verified) {
      const failRes = NextResponse.redirect(new URL("/login?error=unverified_email", origin));
      failRes.cookies.delete(STATE_COOKIE_NAME);
      return failRes;
    }

    if (getAllowedEmails().size === 0) {
      const failRes = NextResponse.redirect(new URL("/login?error=allowlist_empty", origin));
      failRes.cookies.delete(STATE_COOKIE_NAME);
      return failRes;
    }

    if (!isEmailAuthorized(profile.email)) {
      const deniedUrl = new URL("/login", origin);
      deniedUrl.searchParams.set("error", "unauthorized");
      deniedUrl.searchParams.set("email", profile.email);
      const failRes = NextResponse.redirect(deniedUrl);
      failRes.cookies.delete(STATE_COOKIE_NAME);
      failRes.cookies.delete(SESSION_COOKIE_NAME);
      return failRes;
    }

    const sessionToken = await signSessionToken({
      email: profile.email,
      name: profile.name || profile.email,
      picture: profile.picture,
    });

    const okRes = NextResponse.redirect(new URL(nextPath, origin));
    okRes.cookies.delete(STATE_COOKIE_NAME);
    okRes.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
    return okRes;
  } catch {
    const failRes = NextResponse.redirect(new URL("/login?error=oauth_error", origin));
    failRes.cookies.delete(STATE_COOKIE_NAME);
    return failRes;
  }
}

