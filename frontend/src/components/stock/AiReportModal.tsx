"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  CheckCircle2,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  Flame,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import {
  buildPrintableReportHtml,
  formatReportAsMarkdown,
  type GuidanceTrackerRow,
  type InstitutionalReport,
  type ReportBullet,
  type ReportSourceDoc,
} from "@/lib/aiReport";
import type { ActiveAnalysisJob } from "@/lib/aiReportClient";

interface Props {
  symbol: string;
  companyName?: string | null;
  industry?: string | null;
  report: InstitutionalReport | null;
  job: ActiveAnalysisJob | null;
  error: string | null;
  onReanalyze: () => void;
  onClose: () => void;
}

const PIPELINE_STEPS = [
  { step: 1, title: "Financials & Filing Links", desc: "Loading Screener.in 10Y statements, ratios, shareholding & exchange links" },
  { step: 2, title: "Concalls, PPT & Annual Report", desc: "Downloading latest concall transcripts, investor presentation & annual report MD&A" },
  { step: 3, title: "Primary Filing Distillation", desc: "Extracting management guidance, capex plans, unit economics & page citations" },
  { step: 4, title: "Institutional Synthesis & Web Check", desc: "Cross-checking filings with financials, RS setup & live web context" },
  { step: 5, title: "Saving to Cloud Cache", desc: "Persisting structured report in Redis for instant ₹0 reloads" },
];

const NAV_ITEMS: Array<{
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "executive_thesis", label: "Executive Thesis", icon: FileText },
  { id: "business_moat", label: "Business & Moat", icon: Briefcase },
  { id: "financial_forensics", label: "Financial Forensics", icon: BarChart3 },
  { id: "guidance_execution", label: "Guidance vs Execution", icon: TrendingUp },
  { id: "capex_catalysts", label: "Capex & Growth Triggers", icon: Flame },
  { id: "bear_case_risks", label: "Bear Case & Red Flags", icon: ShieldAlert },
  { id: "valuation_setup", label: "Valuation & Setup", icon: Sparkles },
];

function getConvictionStyle(tag: InstitutionalReport["convictionTag"]): string {
  switch (tag) {
    case "High Quality Leader":
      return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300";
    case "Constructive":
      return "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300";
    case "Cautious":
      return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300";
    default:
      return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300";
  }
}

function getStatusPillStyle(status: GuidanceTrackerRow["status"]): string {
  switch (status) {
    case "Beat":
      return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300";
    case "In-Line":
      return "bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300";
    case "Miss":
      return "bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300";
    default:
      return "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/80 dark:text-indigo-300";
  }
}

function SourceChip({ doc }: { doc: ReportSourceDoc }) {
  const skipped = doc.status === "skipped";
  return (
    <a
      href={doc.url}
      target="_blank"
      rel="noopener noreferrer"
      title={doc.detail ? `${doc.label} — ${doc.detail}` : doc.label}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
        skipped
          ? "border-slate-200/80 bg-slate-50 text-slate-400 line-through hover:text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500"
          : "border-slate-200 bg-white text-slate-700 shadow-sm hover:border-[#1e3a8a] hover:text-[#1e3a8a] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-300"
      }`}
    >
      <FileText className="h-3 w-3 shrink-0 text-slate-400" />
      <span className="max-w-[200px] truncate">{doc.label}</span>
      <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60" />
    </a>
  );
}

function BulletList({ bullets, tone = "default" }: { bullets: ReportBullet[]; tone?: "default" | "danger" }) {
  if (!bullets || bullets.length === 0) return null;
  return (
    <ul className="space-y-2.5">
      {bullets.map((b, idx) => (
        <li
          key={idx}
          className={`flex items-start gap-2.5 text-[13.5px] leading-relaxed ${
            tone === "danger"
              ? "text-rose-900 dark:text-rose-200"
              : "text-slate-700 dark:text-slate-200"
          }`}
        >
          <span
            className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${
              tone === "danger" ? "bg-rose-500" : "bg-[#1e3a8a] dark:bg-blue-400"
            }`}
          />
          <span className="flex-1">
            {b.text}
            {b.citations && b.citations.length > 0 && (
              <span className="ml-1.5 inline-flex flex-wrap gap-1 align-baseline">
                {b.citations.map((c, ci) => (
                  <span
                    key={ci}
                    className="inline-block rounded bg-blue-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-blue-700 ring-1 ring-blue-200/70 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800"
                  >
                    [{c}]
                  </span>
                ))}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function AiReportModal({
  symbol,
  companyName,
  industry,
  report,
  job,
  error,
  onReanalyze,
  onClose,
}: Props) {
  const [activeSection, setActiveSection] = useState<string>("executive_thesis");
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const contentScrollRef = useRef<HTMLDivElement>(null);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // Live elapsed timer while running
  useEffect(() => {
    if (!job) {
      setElapsedSec(0);
      return;
    }
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [job]);

  const sectionsById = useMemo(() => {
    const map = new Map<string, InstitutionalReport["sections"][number]>();
    for (const s of report?.sections || []) {
      map.set(s.id, s);
    }
    return map;
  }, [report]);

  const scrollToSection = (id: string) => {
    setActiveSection(id);
    const container = contentScrollRef.current;
    const el = container?.querySelector(`[data-report-section="${id}"]`) as HTMLElement | null;
    if (el && container) {
      container.scrollTo({ top: el.offsetTop - 16, behavior: "smooth" });
    }
  };

  const handleDownloadMarkdown = () => {
    if (!report) return;
    const md = formatReportAsMarkdown(report);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.symbol}_Institutional_Report_${(report.latestQuarter || "Latest").replace(/\s+/g, "_")}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = () => {
    if (!report) return;
    const html = buildPrintableReportHtml(report);
    const win = window.open("", "_blank", "noopener,noreferrer,width=980,height=780");
    if (!win) {
      // Fallback if popup blocked: download HTML
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.symbol}_Institutional_Report.html`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    window.setTimeout(() => {
      win.print();
    }, 350);
  };

  const generatedLabel = report
    ? new Date(report.generatedAt).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;

  const analyzedSources = (report?.sources || []).filter((s) => s.status !== "skipped");
  const totalTokens = report?.tokenUsage
    ? (report.tokenUsage.extractInputTokens || 0) +
      (report.tokenUsage.extractOutputTokens || 0) +
      (report.tokenUsage.synthesisInputTokens || 0) +
      (report.tokenUsage.synthesisOutputTokens || 0)
    : 0;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-[2px] sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="shrink-0 border-b border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#1e3a8a] dark:text-blue-400">
                MarketPulse NSE · Institutional Research
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white sm:text-xl">
                  {symbol} — Institutional Investment Report
                </h2>
                {report && !job && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Cached{report.latestQuarter ? ` · ${report.latestQuarter}` : ""}
                  </span>
                )}
                {report && !job && (
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getConvictionStyle(
                      report.convictionTag
                    )}`}
                  >
                    {report.convictionTag}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {report?.companyName || companyName || symbol}
                {report?.industry || industry ? ` · ${report?.industry || industry}` : ""}
                {generatedLabel ? ` · Generated ${generatedLabel}` : ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {report && !job && (
                <>
                  <button
                    type="button"
                    onClick={onReanalyze}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    title="Re-fetch latest concalls, PPT & annual report and regenerate"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Re-analyze
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadMarkdown}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    title="Download Markdown (.md) report"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Markdown
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#172e6e]"
                    title="Open clean print / Save as PDF view"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Export PDF
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                aria-label="Close report"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Sources Grounded Strip */}
        {report && !job && report.sources.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/90 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60 sm:px-6">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              <FileText className="h-3.5 w-3.5 text-[#1e3a8a] dark:text-blue-400" />
              Sources Grounded ({analyzedSources.length}):
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {report.sources.map((doc) => (
                <SourceChip key={doc.id} doc={doc} />
              ))}
            </div>
          </div>
        )}

        {/* Main Body */}
        {job ? (
          /* Live Generating Progress State */
          <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
            <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-slate-50/70 p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1e3a8a] text-white shadow-sm">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Building Institutional Report for {symbol}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {job.detail || job.label}
                    </p>
                  </div>
                </div>
                <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  {elapsedSec}s
                </span>
              </div>

              <div className="mt-6 space-y-3">
                {PIPELINE_STEPS.map((s) => {
                  const isDone = job.step > s.step;
                  const isActive = job.step === s.step;
                  return (
                    <div
                      key={s.step}
                      className={`flex items-start gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                        isActive
                          ? "border-blue-300 bg-blue-50/70 dark:border-blue-800 dark:bg-blue-950/40"
                          : isDone
                            ? "border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20"
                            : "border-slate-200/70 bg-white/70 opacity-60 dark:border-slate-800 dark:bg-slate-900/40"
                      }`}
                    >
                      <div className="mt-0.5 shrink-0">
                        {isDone ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        ) : isActive ? (
                          <Loader2 className="h-4 w-4 animate-spin text-[#1e3a8a] dark:text-blue-400" />
                        ) : (
                          <div className="h-4 w-4 rounded-full border-2 border-slate-300 dark:border-slate-700" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {s.step}. {s.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isActive && job.detail ? job.detail : s.desc}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="mt-5 text-center text-[11px] text-slate-400 dark:text-slate-500">
                Typical runtime: 40–90 seconds. You can close this window — the analysis continues in the background and saves automatically to Redis.
              </p>
            </div>
          </div>
        ) : error ? (
          /* Error State */
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-12">
            <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center dark:border-rose-900 dark:bg-rose-950/30">
              <AlertTriangle className="mx-auto h-9 w-9 text-rose-600 dark:text-rose-400" />
              <h3 className="mt-3 text-base font-bold text-rose-900 dark:text-rose-200">
                Unable to Generate Report
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-rose-800 dark:text-rose-300">
                {error}
              </p>
              <div className="mt-5 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={onReanalyze}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1e3a8a] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#172e6e]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Analysis
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        ) : !report ? (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
            No report available yet.
          </div>
        ) : (
          /* Institutional Two-Column Report Layout */
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Slim Left Section Navigation (Desktop) */}
            <aside className="hidden w-56 shrink-0 flex-col justify-between border-r border-slate-200 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-950/40 md:flex">
              <nav className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => scrollToSection(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold transition ${
                        active
                          ? "bg-blue-50 text-[#1e3a8a] ring-1 ring-blue-200/80 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>

              <div className="rounded-lg border border-slate-200/80 bg-white/80 p-2.5 text-[10px] leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <div className="font-semibold text-slate-700 dark:text-slate-300">
                  Models Used
                </div>
                <div className="mt-0.5 truncate">{report.modelsUsed.extract}</div>
                <div className="truncate">{report.modelsUsed.synthesis}</div>
                {totalTokens > 0 && (
                  <div className="mt-1 tabular-nums text-slate-400">
                    ~{(totalTokens / 1000).toFixed(1)}k tokens
                  </div>
                )}
              </div>
            </aside>

            {/* Right Main Report Canvas */}
            <div
              ref={contentScrollRef}
              className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-7"
            >
              {/* Section 1: Executive Thesis */}
              <section
                data-report-section="executive_thesis"
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/80"
              >
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Executive Thesis
                </h3>
                {report.headline && (
                  <p className="mt-2 rounded-lg border-l-4 border-[#1e3a8a] bg-slate-50 px-3.5 py-2.5 text-[13.5px] font-medium leading-relaxed text-slate-800 dark:border-blue-400 dark:bg-slate-950/60 dark:text-slate-100">
                    {report.headline}
                  </p>
                )}
                <div className="mt-4">
                  <BulletList bullets={report.executiveBullets} />
                </div>
              </section>

              {/* 4-Card KPI Strip */}
              {report.kpis.length > 0 && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {report.kpis.map((kpi, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-950/50"
                    >
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {kpi.label}
                      </div>
                      <div
                        className={`mt-1 text-lg font-bold tabular-nums ${
                          kpi.tone === "positive"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : kpi.tone === "negative"
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-900 dark:text-white"
                        }`}
                      >
                        {kpi.value}
                      </div>
                      {kpi.sublabel && (
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {kpi.sublabel}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Management Guidance vs Execution Tracker */}
              {report.guidanceTracker.length > 0 && (
                <section
                  data-report-section="guidance_execution"
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/80"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Management Guidance vs. Execution Tracker
                    </h3>
                    <span className="text-[11px] font-medium text-slate-400">
                      Cross-checked across recent concalls &amp; reported results
                    </span>
                  </div>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[540px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          <th className="py-2.5 pr-4 font-semibold">Metric</th>
                          <th className="py-2.5 pr-4 font-semibold">Prior Concall Guidance</th>
                          <th className="py-2.5 pr-4 font-semibold">Actual Delivery</th>
                          <th className="py-2.5 text-right font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {report.guidanceTracker.map((row, idx) => (
                          <tr key={idx} className="align-top">
                            <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                              {row.metric}
                            </td>
                            <td className="py-3 pr-4 text-slate-600 dark:text-slate-300">
                              {row.priorGuidance}
                            </td>
                            <td className="py-3 pr-4 text-slate-800 dark:text-slate-200">
                              {row.actualDelivery}
                              {row.citation && (
                                <span className="ml-1.5 inline-block rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                  [{row.citation}]
                                </span>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${getStatusPillStyle(
                                  row.status
                                )}`}
                              >
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Narrative commentary for guidance_execution if provided */}
                  {sectionsById.get("guidance_execution") && (
                    <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                      {sectionsById.get("guidance_execution")!.summary && (
                        <p className="mb-3 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
                          {sectionsById.get("guidance_execution")!.summary}
                        </p>
                      )}
                      <BulletList bullets={sectionsById.get("guidance_execution")!.bullets} />
                    </div>
                  )}
                </section>
              )}

              {/* Remaining Structured Institutional Sections */}
              {(
                [
                  "business_moat",
                  "financial_forensics",
                  "capex_catalysts",
                  "bear_case_risks",
                  "valuation_setup",
                ] as const
              ).map((secId) => {
                const sec = sectionsById.get(secId);
                if (!sec) return null;
                return (
                  <section
                    key={sec.id}
                    data-report-section={sec.id}
                    className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/80"
                  >
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {sec.title}
                    </h3>
                    {sec.summary && (
                      <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
                        {sec.summary}
                      </p>
                    )}
                    {sec.metrics && sec.metrics.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {sec.metrics.map((m, mi) => (
                          <div
                            key={mi}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950/60"
                          >
                            <span className="text-slate-500 dark:text-slate-400">{m.label}:</span>
                            <span className="font-bold tabular-nums text-slate-900 dark:text-white">
                              {m.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3.5">
                      <BulletList bullets={sec.bullets} />
                    </div>
                  </section>
                );
              })}

              {/* Dedicated Key Risks & Red Flags Callout */}
              {report.redFlags.length > 0 && (
                <section className="rounded-xl border border-rose-200 bg-rose-50/70 p-5 dark:border-rose-900/80 dark:bg-rose-950/30">
                  <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <h3 className="text-sm font-bold uppercase tracking-wide">
                      Key Risks &amp; Red Flags
                    </h3>
                  </div>
                  <div className="mt-3">
                    <BulletList bullets={report.redFlags} tone="danger" />
                  </div>
                </section>
              )}

              {/* Disclaimer Footer */}
              <div className="border-t border-slate-200 pt-4 text-[11px] leading-relaxed text-slate-400 dark:border-slate-800 dark:text-slate-500">
                AI-generated equity research synthesis grounded in public exchange filings, concalls, investor presentations, and company disclosures ({report.modelsUsed.extract} + {report.modelsUsed.synthesis}). For personal research only; not SEBI-registered investment advice.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
