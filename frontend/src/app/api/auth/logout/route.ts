import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, STATE_COOKIE_NAME } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE_NAME);
  res.cookies.delete(STATE_COOKIE_NAME);
  return res;
}

export async function GET(req: NextRequest) {
  const res = NextResponse.redirect(new URL("/login", req.nextUrl.origin));
  res.cookies.delete(SESSION_COOKIE_NAME);
  res.cookies.delete(STATE_COOKIE_NAME);
  return res;
}

