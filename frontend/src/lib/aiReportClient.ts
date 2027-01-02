"use client";

import {
  toReportIndexEntry,
  type AnalysisProgressEvent,
  type InstitutionalReport,
  type ReportIndexMap,
  type StockContextPayload,
} from "@/lib/aiReport";

export const AI_REPORT_UPDATED_EVENT = "marketpulse:ai-report-updated";

export interface ActiveAnalysisJob {
  symbol: string;
  step: number;
  total: number;
  label: string;
  detail?: string;
  startedAt: number;
}

let cachedIndex: ReportIndexMap | null = null;
let cachedConfigured: boolean | null = null;
let indexFetchPromise: Promise<{ reports: ReportIndexMap; configured: boolean }> | null = null;

const reportCache = new Map<string, InstitutionalReport>();
const activeJobs = new Map<string, ActiveAnalysisJob>();
const jobListeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of jobListeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber error
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AI_REPORT_UPDATED_EVENT));
  }
}

export function subscribeAiReportState(listener: () => void): () => void {
  jobListeners.add(listener);
  return () => {
    jobListeners.delete(listener);
  };
}

export function getCachedReportIndex(): ReportIndexMap {
  return cachedIndex || {};
}

export function getActiveAnalysisJob(symbol: string): ActiveAnalysisJob | null {
  return activeJobs.get(symbol.trim().toUpperCase()) || null;
}

export function getCachedReportLocal(symbol: string): InstitutionalReport | null {
  return reportCache.get(symbol.trim().toUpperCase()) || null;
}

export async function fetchReportIndex(
  force = false
): Promise<{ reports: ReportIndexMap; configured: boolean }> {
  if (!force && cachedIndex !== null && cachedConfigured !== null) {
    return { reports: cachedIndex, configured: cachedConfigured };
  }
  if (!force && indexFetchPromise) {
    return indexFetchPromise;
  }

  indexFetchPromise = (async () => {
    try {
      const res = await fetch("/api/ai-report", { cache: "no-store" });
      if (!res.ok) {
        return { reports: cachedIndex || {}, configured: cachedConfigured ?? true };
      }
      const data = (await res.json()) as {
        reports?: ReportIndexMap;
        configured?: boolean;
      };
      cachedIndex = data.reports && typeof data.reports === "object" ? data.reports : {};
      cachedConfigured = Boolean(data.configured);
      notifyListeners();
      return { reports: cachedIndex, configured: cachedConfigured };
    } catch {
      return { reports: cachedIndex || {}, configured: cachedConfigured ?? true };
    } finally {
      indexFetchPromise = null;
    }
  })();

  return indexFetchPromise;
}

export async function fetchCompanyReport(
  symbol: string,
  forceServer = false
): Promise<{ report: InstitutionalReport | null; configured: boolean }> {
  const sym = symbol.trim().toUpperCase();
  if (!forceServer && reportCache.has(sym)) {
    return { report: reportCache.get(sym)!, configured: cachedConfigured ?? true };
  }

  const res = await fetch(`/api/ai-report/${encodeURIComponent(sym)}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    return { report: null, configured: cachedConfigured ?? true };
  }
  const data = (await res.json()) as {
    report?: InstitutionalReport | null;
    configured?: boolean;
  };
  if (typeof data.configured === "boolean") {
    cachedConfigured = data.configured;
  }
  if (data.report) {
    reportCache.set(sym, data.report);
    cachedIndex = {
      ...(cachedIndex || {}),
      [sym]: toReportIndexEntry(data.report),
    };
    notifyListeners();
  }
  return { report: data.report || null, configured: cachedConfigured ?? true };
}

export async function runCompanyAnalysis(params: {
  symbol: string;
  force?: boolean;
  stockContext?: StockContextPayload;
  onProgress?: (job: ActiveAnalysisJob) => void;
}): Promise<InstitutionalReport> {
  const sym = params.symbol.trim().toUpperCase();
  const initialJob: ActiveAnalysisJob = {
    symbol: sym,
    step: 1,
    total: 5,
    label: "Starting institutional analysis",
    detail: `Preparing filings and data pipeline for ${sym}...`,
    startedAt: Date.now(),
  };
  activeJobs.set(sym, initialJob);
  params.onProgress?.(initialJob);
  notifyListeners();

  try {
    const res = await fetch(`/api/ai-report/${encodeURIComponent(sym)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        force: Boolean(params.force),
        stockContext: params.stockContext,
      }),
    });

    if (!res.body) {
      throw new Error(`Analysis request failed (HTTP ${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalReport: InstitutionalReport | null = null;
    let streamError: string | null = null;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev: AnalysisProgressEvent;
      try {
        ev = JSON.parse(trimmed) as AnalysisProgressEvent;
      } catch {
        return;
      }

      if (ev.type === "progress") {
        const updated: ActiveAnalysisJob = {
          symbol: sym,
          step: ev.step ?? 1,
          total: ev.total ?? 5,
          label: ev.label || "Analyzing company...",
          detail: ev.detail,
          startedAt: activeJobs.get(sym)?.startedAt || Date.now(),
        };
        activeJobs.set(sym, updated);
        params.onProgress?.(updated);
        notifyListeners();
      } else if (ev.type === "complete" && ev.report) {
        finalReport = ev.report;
      } else if (ev.type === "error") {
        streamError = ev.message || "Analysis failed.";
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        handleLine(line);
      }
    }
    if (buffer.trim()) {
      handleLine(buffer);
    }

    if (streamError) {
      throw new Error(streamError);
    }
    if (!finalReport) {
      throw new Error("Analysis stream ended without a report. Please try again.");
    }

    const report: InstitutionalReport = finalReport;
    reportCache.set(sym, report);
    cachedIndex = {
      ...(cachedIndex || {}),
      [sym]: toReportIndexEntry(report),
    };
    return report;
  } finally {
    activeJobs.delete(sym);
    notifyListeners();
  }
}
