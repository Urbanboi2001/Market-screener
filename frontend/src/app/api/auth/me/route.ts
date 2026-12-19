import { NextRequest, NextResponse } from "next/server";
import {
  isAuthConfigured,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const configured = isAuthConfigured();
  if (!configured) {
    return NextResponse.json({
      authConfigured: false,
      authenticated: false,
      user: null,
    });
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = await verifySessionToken(token);
  return NextResponse.json({
    authConfigured: true,
    authenticated: Boolean(user),
    user: user ? { email: user.email, name: user.name, picture: user.picture } : null,
  });
}

