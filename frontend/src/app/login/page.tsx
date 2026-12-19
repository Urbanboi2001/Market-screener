"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, Lock, ShieldCheck } from "lucide-react";

function LoginContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  const deniedEmail = searchParams.get("email");
  const nextPath = searchParams.get("next") || "/";
  const [authConfigured, setAuthConfigured] = useState<boolean | null>(null);
  const [origin, setOrigin] = useState<string>("");

  useEffect(() => {
    setOrigin(window.location.origin);
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (res && typeof res.authConfigured === "boolean") {
          setAuthConfigured(res.authConfigured);
        }
      })
      .catch(() => {});
  }, []);

  const googleHref = `/api/auth/google${nextPath && nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : ""}`;

  let errorTitle: string | null = null;
  let errorDetail: string | null = null;

  if (error === "unauthorized") {
    errorTitle = "Access Denied";
    errorDetail = deniedEmail
      ? `${deniedEmail} is not on the authorized allowlist for this MarketPulse NSE instance.`
      : "This Google account is not authorized to access this dashboard.";
  } else if (error === "allowlist_empty") {
    errorTitle = "Allowlist Not Configured";
    errorDetail = "Set the ALLOWED_EMAILS environment variable in Vercel (or .env.local) with your authorized Gmail address.";
  } else if (error === "not_configured") {
    errorTitle = "Google OAuth Not Configured";
    errorDetail = "Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_SECRET, and ALLOWED_EMAILS in your environment variables.";
  } else if (error === "oauth_denied") {
    errorTitle = "Sign-In Cancelled";
    errorDetail = "Google sign-in was cancelled. Click below to try again.";
  } else if (error) {
    errorTitle = "Sign-In Failed";
    errorDetail = "Could not complete Google verification. Please try signing in again.";
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f6f7f9] px-4 py-10 text-slate-900 dark:bg-[#0b1120] dark:text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-8 shadow-xl shadow-slate-900/5 dark:border-slate-800 dark:bg-slate-900">
        {/* Brand */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1e3a8a] text-lg font-extrabold tracking-tight text-white shadow-md shadow-blue-900/20">
            IQ
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Market<span className="text-[#1e3a8a] dark:text-blue-400">Pulse</span>{" "}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              NSE
            </span>
          </h1>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Private NSE Screener, Market Internals &amp; Portfolio Tracker
          </p>
        </div>

        {/* Security Badge */}
        <div className="mt-6 flex items-center justify-center gap-2 rounded-xl border border-blue-100 bg-blue-50/70 px-3.5 py-2.5 text-xs font-medium text-[#1e3a8a] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>Authorized Google IDs only · Protected access</span>
        </div>

        {/* Error Message */}
        {errorTitle && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <div className="font-bold">{errorTitle}</div>
              <p className="mt-0.5 leading-relaxed opacity-90">{errorDetail}</p>
            </div>
          </div>
        )}

        {/* Official Google Sign-In Button */}
        <div className="mt-6">
          <a
            href={googleHref}
            className="flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-50 active:scale-[0.99] dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            Sign in with Google
          </a>
        </div>

        {authConfigured === false && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-[11px] text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="font-bold">Setup Required to Enable Sign-In</div>
            <p className="mt-1 leading-relaxed">
              Add <code className="font-mono font-semibold">GOOGLE_CLIENT_ID</code>,{" "}
              <code className="font-mono font-semibold">GOOGLE_CLIENT_SECRET</code>,{" "}
              <code className="font-mono font-semibold">AUTH_SECRET</code>, and{" "}
              <code className="font-mono font-semibold">ALLOWED_EMAILS</code> in Vercel Environment Variables (or{" "}
              <code className="font-mono">frontend/.env.local</code>) and redeploy.
            </p>
            {origin && (
              <div className="mt-1.5 rounded bg-white/80 px-2 py-1 font-mono text-[10px] break-all text-slate-700 dark:bg-slate-900/70 dark:text-slate-300">
                Redirect URI: {origin}/api/auth/callback/google
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <Lock className="h-3 w-3" />
          <span>Signed HttpOnly session · Verified against authorized email list</span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f6f7f9] text-sm text-slate-400 dark:bg-[#0b1120]">
          Loading sign-in...
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}

