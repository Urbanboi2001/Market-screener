import { NextRequest, NextResponse } from "next/server";
import {
  isAuthConfigured,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/auth";

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  // Always allow Next.js internal assets and auth endpoints
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api/auth/") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt"
  ) {
    return NextResponse.next();
  }

  // Explicit opt-out only for local development (never open by default)
  if (!process.env.VERCEL && process.env.DISABLE_AUTH === "true") {
    return NextResponse.next();
  }

  const configured = isAuthConfigured();
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = configured ? await verifySessionToken(token) : null;

  // If already logged in and visiting /login, redirect to dashboard
  if (pathname === "/login") {
    if (user) {
      return NextResponse.redirect(new URL("/", req.url));
    }
    return NextResponse.next();
  }

  // Authorized user -> allow request
  if (user) {
    return NextResponse.next();
  }

  // Unauthenticated API or static data request -> 401 JSON
  if (pathname.startsWith("/api/") || pathname.startsWith("/data/")) {
    return NextResponse.json(
      { error: "Unauthorized — Please sign in with an authorized Google account." },
      { status: 401 }
    );
  }

  // Unauthenticated page navigation -> redirect to /login with ?next=
  const loginUrl = new URL("/login", req.url);
  const fullTarget = `${pathname}${search || ""}`;
  if (fullTarget && fullTarget !== "/") {
    loginUrl.searchParams.set("next", fullTarget);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

