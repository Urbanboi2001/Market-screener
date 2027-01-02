/**
 * Shared types, persistence helpers, and Markdown/HTML export utilities
 * for AI-generated Institutional Investment Reports.
 */

export type ReportSourceKind =
  | "concall"
  | "ppt"
  | "annual_report"
  | "credit_rating"
  | "announcement"
  | "screener"
  | "web";

export interface ReportSourceDoc {
  id: string;
  kind: ReportSourceKind;
  label: string;
  period?: string;
  url: string;
  status: "analyzed" | "metadata_only" | "skipped";
  detail?: string;
}

export interface ReportKpi {
  label: string;
  value: string;
  sublabel?: string;
  tone?: "positive" | "negative" | "neutral";
}

export interface ReportBullet {
  text: string;
  citations?: string[];
}

export interface GuidanceTrackerRow {
  metric: string;
  priorGuidance: string;
  actualDelivery: string;
  status: "Beat" | "In-Line" | "Miss" | "In Progress" | "New";
  citation?: string;
}

export interface ReportSectionContent {
  id:
    | "executive_thesis"
    | "business_moat"
    | "financial_forensics"
    | "guidance_execution"
    | "capex_catalysts"
    | "bear_case_risks"
    | "valuation_setup";
  title: string;
  summary: string;
  bullets: ReportBullet[];
  metrics?: Array<{ label: string; value: string }>;
}

export interface InstitutionalReport {
  version: number;
  symbol: string;
  companyName: string;
  industry: string | null;
  latestQuarter: string | null;
  generatedAt: string;
  modelsUsed: {
    extract: string;
    synthesis: string;
  };
  convictionTag: "High Quality Leader" | "Constructive" | "Balanced / Watch" | "Cautious";
  headline: string;
  kpis: ReportKpi[];
  executiveBullets: ReportBullet[];
  guidanceTracker: GuidanceTrackerRow[];
  redFlags: ReportBullet[];
  sections: ReportSectionContent[];
  sources: ReportSourceDoc[];
  tokenUsage?: {
    extractInputTokens?: number;
    extractOutputTokens?: number;
    synthesisInputTokens?: number;
    synthesisOutputTokens?: number;
  };
}

export interface ReportIndexEntry {
  symbol: string;
  companyName: string;
  latestQuarter: string | null;
  generatedAt: string;
  convictionTag: InstitutionalReport["convictionTag"];
  sourcesCount: number;
}

export type ReportIndexMap = Record<string, ReportIndexEntry>;

export interface AnalysisProgressEvent {
  type: "progress" | "complete" | "error";
  step?: number;
  total?: number;
  label?: string;
  detail?: string;
  report?: InstitutionalReport;
  storage?: "cloud" | "local" | "none";
  message?: string;
}

export interface StockContextPayload {
  companyName?: string | null;
  industry?: string | null;
  close?: number | null;
  pctChange1d?: number | null;
  marketCapCr?: number | null;
  peRatio?: number | null;
  rsRating?: number | null;
  rs3mRating?: number | null;
  mansfieldRs?: number | null;
  stage2?: boolean | null;
  pctFrom200Dma?: number | null;
  pctFrom52wHigh?: number | null;
  latestQuarter?: string | null;
  revYoyQ1?: number | null;
  patYoyQ1?: number | null;
  patQoqQ1?: number | null;
}

export const REPORT_KEY_PREFIX = "marketpulse:ai_report:v1:";
export const REPORT_INDEX_KEY = "marketpulse:ai_report:index:v1";

export function reportStorageKey(symbol: string): string {
  return `${REPORT_KEY_PREFIX}${symbol.trim().toUpperCase()}`;
}

export function toReportIndexEntry(report: InstitutionalReport): ReportIndexEntry {
  return {
    symbol: report.symbol.trim().toUpperCase(),
    companyName: report.companyName,
    latestQuarter: report.latestQuarter,
    generatedAt: report.generatedAt,
    convictionTag: report.convictionTag,
    sourcesCount: report.sources.filter((s) => s.status === "analyzed").length,
  };
}

export function formatReportAsMarkdown(report: InstitutionalReport): string {
  const lines: string[] = [];
  const genDate = new Date(report.generatedAt).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  lines.push(`# ${report.symbol} — Institutional Investment Report`);
  lines.push(
    `**${report.companyName}**${report.industry ? ` · ${report.industry}` : ""} | Period: **${report.latestQuarter || "Latest"}** | Generated: ${genDate}`
  );
  lines.push(`**Assessment:** ${report.convictionTag}`);
  lines.push("");
  if (report.headline) {
    lines.push(`> ${report.headline}`);
    lines.push("");
  }

  if (report.kpis.length > 0) {
    lines.push("## Key Metrics");
    lines.push("| Metric | Value | Context |");
    lines.push("| :--- | :--- | :--- |");
    for (const k of report.kpis) {
      lines.push(`| ${k.label} | **${k.value}** | ${k.sublabel || "—"} |`);
    }
    lines.push("");
  }

  if (report.executiveBullets.length > 0) {
    lines.push("## 1. Executive Thesis");
    for (const b of report.executiveBullets) {
      const cites = b.citations?.length ? ` *(${b.citations.join(", ")})*` : "";
      lines.push(`- ${b.text}${cites}`);
    }
    lines.push("");
  }

  if (report.guidanceTracker.length > 0) {
    lines.push("## Management Guidance vs. Execution Tracker");
    lines.push("| Metric | Prior Concall Guidance | Actual Delivery | Status | Source |");
    lines.push("| :--- | :--- | :--- | :---: | :--- |");
    for (const row of report.guidanceTracker) {
      lines.push(
        `| ${row.metric} | ${row.priorGuidance} | ${row.actualDelivery} | **${row.status}** | ${row.citation || "—"} |`
      );
    }
    lines.push("");
  }

  for (const sec of report.sections) {
    if (sec.id === "executive_thesis") continue;
    lines.push(`## ${sec.title}`);
    if (sec.summary) {
      lines.push(sec.summary);
      lines.push("");
    }
    if (sec.metrics && sec.metrics.length > 0) {
      lines.push(sec.metrics.map((m) => `**${m.label}:** ${m.value}`).join(" · "));
      lines.push("");
    }
    for (const b of sec.bullets) {
      const cites = b.citations?.length ? ` *(${b.citations.join(", ")})*` : "";
      lines.push(`- ${b.text}${cites}`);
    }
    lines.push("");
  }

  if (report.redFlags.length > 0) {
    lines.push("## Key Risks & Red Flags");
    for (const rf of report.redFlags) {
      const cites = rf.citations?.length ? ` *(${rf.citations.join(", ")})*` : "";
      lines.push(`- ${rf.text}${cites}`);
    }
    lines.push("");
  }

  if (report.sources.length > 0) {
    lines.push("## Grounded Sources");
    for (const s of report.sources) {
      const tag = s.status === "analyzed" ? "Analyzed" : s.status === "metadata_only" ? "Metadata" : "Skipped";
      lines.push(`- [${s.label}${s.period ? ` (${s.period})` : ""}](${s.url}) — *${tag}*`);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push(
    "*Disclaimer: AI-generated equity research synthesis grounded in public filings and exchange disclosures for personal research only. Not SEBI-registered investment advice.*"
  );
  return lines.join("\n");
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildPrintableReportHtml(report: InstitutionalReport): string {
  const genDate = new Date(report.generatedAt).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const kpisHtml = report.kpis
    .map(
      (k) => `
      <div class="kpi">
        <div class="kpi-label">${escapeHtml(k.label)}</div>
        <div class="kpi-value ${k.tone === "positive" ? "pos" : k.tone === "negative" ? "neg" : ""}">${escapeHtml(k.value)}</div>
        ${k.sublabel ? `<div class="kpi-sub">${escapeHtml(k.sublabel)}</div>` : ""}
      </div>`
    )
    .join("");

  const renderBullets = (items: ReportBullet[]) =>
    `<ul>${items
      .map(
        (b) =>
          `<li>${escapeHtml(b.text)}${
            b.citations?.length
              ? " " +
                b.citations
                  .map((c) => `<span class="cite">[${escapeHtml(c)}]</span>`)
                  .join(" ")
              : ""
          }</li>`
      )
      .join("")}</ul>`;

  const guidanceHtml =
    report.guidanceTracker.length > 0
      ? `
      <section>
        <h2>Management Guidance vs. Execution Tracker</h2>
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>Prior Guidance</th>
              <th>Actual Delivery</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${report.guidanceTracker
              .map(
                (r) => `
              <tr>
                <td><strong>${escapeHtml(r.metric)}</strong></td>
                <td>${escapeHtml(r.priorGuidance)}</td>
                <td>${escapeHtml(r.actualDelivery)}${r.citation ? ` <span class="cite">[${escapeHtml(r.citation)}]</span>` : ""}</td>
                <td><span class="pill pill-${r.status.toLowerCase().replace(/[^a-z]/g, "")}">${escapeHtml(r.status)}</span></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </section>`
      : "";

  const sectionsHtml = report.sections
    .filter((s) => s.id !== "executive_thesis")
    .map(
      (sec) => `
      <section>
        <h2>${escapeHtml(sec.title)}</h2>
        ${sec.summary ? `<p class="summary">${escapeHtml(sec.summary)}</p>` : ""}
        ${
          sec.metrics && sec.metrics.length > 0
            ? `<div class="mini-metrics">${sec.metrics
                .map(
                  (m) =>
                    `<div class="mini-metric"><span>${escapeHtml(m.label)}</span><strong>${escapeHtml(m.value)}</strong></div>`
                )
                .join("")}</div>`
            : ""
        }
        ${renderBullets(sec.bullets)}
      </section>`
    )
    .join("");

  const sourcesHtml = report.sources
    .filter((s) => s.status !== "skipped")
    .map(
      (s) =>
        `<a class="source-chip" href="${escapeHtml(s.url)}" target="_blank">${escapeHtml(s.label)}${s.period ? ` (${escapeHtml(s.period)})` : ""}</a>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(report.symbol)} — Institutional Investment Report</title>
  <style>
    @page { size: A4; margin: 16mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; color: #0f172a; line-height: 1.5; margin: 0; padding: 24px; background: #fff; font-size: 12.5px; }
    header { border-bottom: 2px solid #1e3a8a; padding-bottom: 14px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .eyebrow { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #1e3a8a; }
    h1 { margin: 4px 0 4px; font-size: 22px; color: #0f172a; }
    .meta { color: #475569; font-size: 12px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #eff6ff; color: #1e3a8a; border: 1px solid #bfdbfe; white-space: nowrap; }
    .headline { background: #f8fafc; border-left: 3px solid #1e3a8a; padding: 10px 14px; margin: 0 0 16px; font-size: 13px; color: #1e293b; font-weight: 500; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #fff; }
    .kpi-label { font-size: 10.5px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-value { font-size: 16px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .kpi-value.pos { color: #047857; }
    .kpi-value.neg { color: #be123c; }
    .kpi-sub { font-size: 10.5px; color: #64748b; margin-top: 2px; }
    section { margin-bottom: 18px; page-break-inside: avoid; }
    h2 { font-size: 14px; font-weight: 700; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin: 0 0 8px; }
    .summary { margin: 0 0 8px; color: #334155; }
    ul { margin: 6px 0 0; padding-left: 18px; }
    li { margin-bottom: 5px; color: #1e293b; }
    .cite { display: inline-block; font-size: 10px; font-weight: 600; color: #1d4ed8; background: #eff6ff; padding: 0 5px; border-radius: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11.5px; }
    th, td { text-align: left; padding: 7px 9px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; color: #475569; font-weight: 600; font-size: 10.5px; text-transform: uppercase; }
    .pill { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; }
    .pill-beat { background: #d1fae5; color: #065f46; }
    .pill-inline { background: #fef3c7; color: #92400e; }
    .pill-miss { background: #ffe4e6; color: #9f1239; }
    .pill-inprogress, .pill-new { background: #e0e7ff; color: #3730a3; }
    .mini-metrics { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .mini-metric { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 9px; font-size: 11px; }
    .mini-metric span { color: #64748b; margin-right: 6px; }
    .redflags { background: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; padding: 12px 14px; }
    .redflags h2 { color: #be123c; border-bottom-color: #fecdd3; }
    .sources { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .source-chip { font-size: 10.5px; color: #334155; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 5px; padding: 3px 8px; text-decoration: none; }
    footer { margin-top: 22px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="eyebrow">MarketPulse NSE · Institutional Research</div>
      <h1>${escapeHtml(report.symbol)} — ${escapeHtml(report.companyName)}</h1>
      <div class="meta">${report.industry ? `${escapeHtml(report.industry)} · ` : ""}Period: ${escapeHtml(report.latestQuarter || "Latest")} · Generated ${escapeHtml(genDate)}</div>
    </div>
    <div class="badge">${escapeHtml(report.convictionTag)}</div>
  </header>

  ${report.headline ? `<div class="headline">${escapeHtml(report.headline)}</div>` : ""}
  ${report.kpis.length > 0 ? `<div class="kpis">${kpisHtml}</div>` : ""}

  <section>
    <h2>Executive Thesis</h2>
    ${renderBullets(report.executiveBullets)}
  </section>

  ${guidanceHtml}
  ${sectionsHtml}

  ${
    report.redFlags.length > 0
      ? `<section class="redflags">
          <h2>Key Risks &amp; Red Flags</h2>
          ${renderBullets(report.redFlags)}
        </section>`
      : ""
  }

  <section>
    <h2>Grounded Sources</h2>
    <div class="sources">${sourcesHtml}</div>
  </section>

  <footer>
    AI-generated equity research synthesis grounded in public exchange filings and company disclosures (${escapeHtml(report.modelsUsed.extract)} + ${escapeHtml(report.modelsUsed.synthesis)}). For personal research only; not SEBI-registered investment advice.
  </footer>
</body>
</html>`;
}
