import { NextRequest, NextResponse } from "next/server";
import {
  generateRandomState,
  isAuthConfigured,
  sanitizeNextPath,
  STATE_COOKIE_NAME,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;

  if (!isAuthConfigured()) {
    return NextResponse.redirect(new URL("/login?error=not_configured", origin));
  }

  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const state = generateRandomState();
  const nextPath = sanitizeNextPath(req.nextUrl.searchParams.get("next"));
  const redirectUri = `${origin}/api/auth/callback/google`;

  const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleAuthUrl.searchParams.set("client_id", clientId);
  googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
  googleAuthUrl.searchParams.set("response_type", "code");
  googleAuthUrl.searchParams.set("scope", "openid email profile");
  googleAuthUrl.searchParams.set("state", state);
  googleAuthUrl.searchParams.set("prompt", "select_account");

  const res = NextResponse.redirect(googleAuthUrl);
  res.cookies.set(
    STATE_COOKIE_NAME,
    JSON.stringify({ state, next: nextPath }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 600, // 10 minutes
    }
  );
  return res;
}

