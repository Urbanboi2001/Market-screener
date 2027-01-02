/**
 * 2-Stage Hybrid Institutional Equity Research Pipeline powered by Google Gemini (@google/genai).
 *
 * Stage 1 (Extraction — default: gemini-3.5-flash-lite):
 *   Distills raw concall transcripts, multimodal investor presentation PDFs, filtered
 *   Annual Report MD&A/Notes, and credit ratings into dense, page-cited facts.
 *
 * Stage 2 (Institutional Synthesis — default: gemini-3.8-flash + Google Search Grounding):
 *   Combines deterministic Screener financials, MarketPulse technical/RS data,
 *   Stage 1 filing dossiers, and live Google Search context into a structured
 *   institutional investment report.
 */

import { GoogleGenAI, type Part } from "@google/genai";
import type {
  GuidanceTrackerRow,
  InstitutionalReport,
  ReportBullet,
  ReportKpi,
  ReportSectionContent,
  ReportSourceDoc,
  StockContextPayload,
} from "@/lib/aiReport";
import {
  fetchAndExtractKeyFilings,
  fetchScreenerCompanyDossier,
  type ExtractedDocument,
  type ScreenerCompanyDossier,
} from "@/lib/screenerDocs";

export const DEFAULT_EXTRACT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_SYNTHESIS_MODEL = "gemini-helium";

const EXTRACT_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-helium",
];

const SYNTHESIS_FALLBACK_MODELS = [
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
];

// Remember within this serverless instance if Google Search Grounding is unavailable on the configured API key (e.g. Free Tier)
let searchGroundingDisabledForInstance = false;

export function isGeminiConfigured(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || "").trim());
}

export function getConfiguredModels(): { extract: string; synthesis: string } {
  return {
    extract: (process.env.GEMINI_EXTRACT_MODEL || DEFAULT_EXTRACT_MODEL).trim(),
    synthesis: (process.env.GEMINI_SYNTHESIS_MODEL || DEFAULT_SYNTHESIS_MODEL).trim(),
  };
}

export type ProgressCallback = (step: number, total: number, label: string, detail?: string) => void;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uniqueModels(primary: string, fallbacks: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of [primary, ...fallbacks]) {
    const clean = m.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function extractRawErrorText(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function isServerSpikeError(err: unknown): boolean {
  const msg = extractRawErrorText(err).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("500") ||
    msg.includes("internal")
  );
}

function isRetryableOrFallbackModelError(err: unknown): boolean {
  const msg = extractRawErrorText(err).toLowerCase();
  return (
    isServerSpikeError(err) ||
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit") ||
    msg.includes("quota") ||
    msg.includes("404") ||
    msg.includes("not_found") ||
    msg.includes("not found")
  );
}

function isAuthError(err: unknown): boolean {
  const msg = extractRawErrorText(err).toLowerCase();
  return (
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("invalid api key") ||
    msg.includes("unauthenticated") ||
    msg.includes("401")
  );
}

export function formatFriendlyGeminiError(err: unknown): string {
  const raw = extractRawErrorText(err);
  let parsedMessage = raw;
  let parsedCode: number | undefined;

  try {
    const jsonStart = raw.indexOf("{");
    if (jsonStart !== -1) {
      const obj = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (obj?.error?.message) {
        parsedMessage = obj.error.message;
        parsedCode = obj.error.code;
      }
    }
  } catch {
    // Keep raw string
  }

  const lower = parsedMessage.toLowerCase();
  if (isAuthError(err)) {
    return "Your GEMINI_API_KEY was rejected by Google AI Studio. Double-check the key in Vercel Environment Variables and redeploy.";
  }
  if (parsedCode === 503 || lower.includes("high demand") || lower.includes("unavailable")) {
    return "Google Gemini servers are temporarily experiencing a high-demand spike across all fallback models. Please click Retry Analysis in 15–30 seconds.";
  }
  if (parsedCode === 429 || lower.includes("quota") || lower.includes("resource_exhausted")) {
    return "Gemini API rate limit or daily free-tier quota reached. Wait ~60 seconds and click Retry Analysis (or link billing/credits in Google AI Studio for Tier 1 limits).";
  }
  return parsedMessage;
}

function buildFinancialContextBlock(
  symbol: string,
  dossier: ScreenerCompanyDossier | null,
  stockCtx?: StockContextPayload
): string {
  const lines: string[] = [];
  lines.push(`=== DETERMINISTIC MARKETPULSE & SCREENER FINANCIAL DATA FOR ${symbol} ===`);
  lines.push(`Company: ${dossier?.companyName || stockCtx?.companyName || symbol}`);
  if (stockCtx?.industry) lines.push(`Industry: ${stockCtx.industry}`);
  if (dossier?.basis) lines.push(`Financial Basis: ${dossier.basis.toUpperCase()}`);
  if (dossier?.latestQuarter || stockCtx?.latestQuarter) {
    lines.push(`Latest Quarter: ${dossier?.latestQuarter || stockCtx?.latestQuarter}`);
  }

  // Technical & RS setup from MarketPulse screener
  const techParts: string[] = [];
  if (stockCtx?.close != null) techParts.push(`CMP: ₹${stockCtx.close.toFixed(2)}`);
  if (stockCtx?.marketCapCr != null) techParts.push(`Mkt Cap: ₹${Math.round(stockCtx.marketCapCr).toLocaleString("en-IN")} Cr`);
  if (stockCtx?.peRatio != null) techParts.push(`P/E: ${stockCtx.peRatio.toFixed(1)}`);
  if (stockCtx?.rsRating != null) techParts.push(`12M IBD RS: ${stockCtx.rsRating}/99`);
  if (stockCtx?.rs3mRating != null) techParts.push(`3M RS: ${stockCtx.rs3mRating}/99`);
  if (stockCtx?.mansfieldRs != null) techParts.push(`Mansfield RS: ${stockCtx.mansfieldRs.toFixed(2)}`);
  if (stockCtx?.stage2 != null) techParts.push(`Stage-2 Trend Template: ${stockCtx.stage2 ? "YES" : "NO"}`);
  if (stockCtx?.pctFrom200Dma != null) techParts.push(`Dist from 200 DMA: ${stockCtx.pctFrom200Dma.toFixed(1)}%`);
  if (stockCtx?.pctFrom52wHigh != null) techParts.push(`From 52W High: ${stockCtx.pctFrom52wHigh.toFixed(1)}%`);
  if (stockCtx?.revYoyQ1 != null) techParts.push(`Latest Rev YoY: ${stockCtx.revYoyQ1.toFixed(1)}%`);
  if (stockCtx?.patYoyQ1 != null) techParts.push(`Latest PAT YoY: ${stockCtx.patYoyQ1.toFixed(1)}%`);
  if (stockCtx?.patQoqQ1 != null) techParts.push(`Latest PAT QoQ: ${stockCtx.patQoqQ1.toFixed(1)}%`);
  if (techParts.length > 0) {
    lines.push(`MarketPulse Technicals & Momentum: ${techParts.join(" | ")}`);
  }

  if (dossier) {
    if (dossier.about) {
      lines.push(`\nCompany Overview:\n${dossier.about}`);
    }
    const ratioEntries = Object.entries(dossier.topRatios);
    if (ratioEntries.length > 0) {
      lines.push(`\nTop Ratios:\n${ratioEntries.map(([k, v]) => `- ${k}: ${v}`).join("\n")}`);
    }
    if (dossier.tablesMarkdown.growthRates) {
      lines.push(`\nCompounded Growth Rates:\n${dossier.tablesMarkdown.growthRates}`);
    }
    if (dossier.tablesMarkdown.quarters) {
      lines.push(`\nQuarterly Results (₹ Cr):\n${dossier.tablesMarkdown.quarters}`);
    }
    if (dossier.tablesMarkdown.profitLoss) {
      lines.push(`\nAnnual Profit & Loss (₹ Cr):\n${dossier.tablesMarkdown.profitLoss}`);
    }
    if (dossier.tablesMarkdown.balanceSheet) {
      lines.push(`\nBalance Sheet (₹ Cr):\n${dossier.tablesMarkdown.balanceSheet}`);
    }
    if (dossier.tablesMarkdown.cashFlow) {
      lines.push(`\nCash Flows (₹ Cr):\n${dossier.tablesMarkdown.cashFlow}`);
    }
    if (dossier.tablesMarkdown.ratios) {
      lines.push(`\nEfficiency & Working Capital Ratios:\n${dossier.tablesMarkdown.ratios}`);
    }
    if (dossier.tablesMarkdown.shareholding) {
      lines.push(`\nShareholding Pattern (%):\n${dossier.tablesMarkdown.shareholding}`);
    }
    if (dossier.pros.length > 0) {
      lines.push(`\nScreener Highlights (Pros): ${dossier.pros.join("; ")}`);
    }
    if (dossier.cons.length > 0) {
      lines.push(`Screener Cautions (Cons): ${dossier.cons.join("; ")}`);
    }
    if (dossier.announcements.length > 0) {
      lines.push(
        `\nRecent Exchange Announcements:\n${dossier.announcements
          .slice(0, 8)
          .map((a) => `- ${a.date ? `[${a.date}] ` : ""}${a.text}`)
          .join("\n")}`
      );
    }
  }

  return lines.join("\n");
}

async function runStage1Extraction(
  ai: GoogleGenAI,
  extractModel: string,
  symbol: string,
  companyName: string,
  extractedDocs: ExtractedDocument[]
): Promise<{
  dossierText: string;
  modelUsed?: string;
  inputTokens?: number;
  outputTokens?: number;
}> {
  const usable = extractedDocs.filter(
    (d) => d.status === "analyzed" && (Boolean(d.text) || Boolean(d.pdfBase64))
  );
  if (usable.length === 0) {
    return { dossierText: "" };
  }

  const parts: Part[] = [
    {
      text: `You are a senior buy-side equity research associate specializing in Indian NSE-listed equities.
Extract a dense, strictly factual, page-cited research dossier for ${companyName} (${symbol}) from the attached primary corporate filings (Earnings Concall Transcripts, Investor Presentations, Annual Report MD&A/Notes, and Credit Ratings).

Rules:
- Preserve exact numbers (₹ Cr, %, bps, capacities, store counts, order book, capex, guidance ranges, dates).
- ALWAYS tag facts with short source citations in square brackets, e.g. [Concall Nov 2026 p.8], [Investor PPT], [Annual Report p.42], [Credit Rating].
- Never invent or extrapolate numbers not present in the documents.

Organize your extracted notes cleanly under these headings:
1. REVENUE MIX, UNIT ECONOMICS & MOAT (segments, geographies, margins by segment, customer concentration, pricing power)
2. MANAGEMENT GUIDANCE & EXECUTION TRACKER (list specific guidance targets given in prior vs latest concall/PPT and actual reported delivery — include exact quotes or figures)
3. CAPEX, CAPACITY EXPANSION & GROWTH CATALYSTS (planned capex ₹ Cr, commissioning dates, utilization, new products/geographies, order book)
4. ANALYST Q&A PUSHBACK & KEY CONCERNS (tough questions analysts asked on the concall and how management responded)
5. GOVERNANCE, ACCOUNTING & BALANCE SHEET FORENSICS (working capital shifts, cash conversion, contingent liabilities, related-party notes, auditor remarks, credit rating sensitivities)

Here are the primary filings:`,
    },
  ];

  for (const item of usable) {
    if (item.pdfBase64) {
      parts.push({
        text: `\n--- ATTACHED MULTIMODAL PDF: ${item.doc.label} (${item.detail || "PDF"}) ---`,
      });
      parts.push({
        inlineData: {
          mimeType: "application/pdf",
          data: item.pdfBase64,
        },
      });
    } else if (item.text) {
      parts.push({
        text: `\n--- FILING TEXT: ${item.doc.label} (${item.detail || "extracted"}) ---\n${item.text}`,
      });
    }
  }

  const candidateModels = uniqueModels(extractModel, EXTRACT_FALLBACK_MODELS);
  let lastErr: unknown = null;

  for (const model of candidateModels) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            temperature: 0.15,
            maxOutputTokens: 8192,
          },
        });
        return {
          dossierText: (response.text || "").trim(),
          modelUsed: model,
          inputTokens: response.usageMetadata?.promptTokenCount,
          outputTokens: response.usageMetadata?.candidatesTokenCount,
        };
      } catch (err) {
        lastErr = err;
        if (isAuthError(err) || !isRetryableOrFallbackModelError(err)) {
          throw err;
        }
        if (attempt === 1 && isServerSpikeError(err)) {
          await sleep(2000);
          continue;
        }
        break;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("Stage 1 filing extraction failed.");
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  // Strip ```json ... ``` fences if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    // Try extracting outermost { ... }
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error("Model returned non-JSON report output. Please retry.");
  }
}

const VALID_SECTION_IDS: ReportSectionContent["id"][] = [
  "executive_thesis",
  "business_moat",
  "financial_forensics",
  "guidance_execution",
  "capex_catalysts",
  "bear_case_risks",
  "valuation_setup",
];

function sanitizeBullets(raw: unknown): ReportBullet[] {
  if (!Array.isArray(raw)) return [];
  const out: ReportBullet[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ text: item.trim() });
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const text = String(obj.text || "").trim();
      if (!text) continue;
      const citations = Array.isArray(obj.citations)
        ? obj.citations.map((c) => String(c).trim()).filter(Boolean).slice(0, 4)
        : undefined;
      out.push({ text, citations: citations?.length ? citations : undefined });
    }
  }
  return out;
}

function sanitizeKpis(raw: unknown): ReportKpi[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const label = String(obj.label || "").trim();
      const value = String(obj.value || "").trim();
      if (!label || !value) return null;
      const toneRaw = String(obj.tone || "neutral").toLowerCase();
      const tone: ReportKpi["tone"] =
        toneRaw === "positive" ? "positive" : toneRaw === "negative" ? "negative" : "neutral";
      return {
        label,
        value,
        sublabel: obj.sublabel ? String(obj.sublabel).trim() : undefined,
        tone,
      } as ReportKpi;
    })
    .filter((x): x is ReportKpi => x !== null)
    .slice(0, 4);
}

function sanitizeGuidanceTracker(raw: unknown): GuidanceTrackerRow[] {
  if (!Array.isArray(raw)) return [];
  const allowedStatuses: GuidanceTrackerRow["status"][] = [
    "Beat",
    "In-Line",
    "Miss",
    "In Progress",
    "New",
  ];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const metric = String(obj.metric || "").trim();
      const priorGuidance = String(obj.priorGuidance || "").trim();
      const actualDelivery = String(obj.actualDelivery || "").trim();
      if (!metric || (!priorGuidance && !actualDelivery)) return null;
      const statusStr = String(obj.status || "In Progress").trim();
      const status =
        allowedStatuses.find((s) => s.toLowerCase() === statusStr.toLowerCase()) || "In Progress";
      return {
        metric,
        priorGuidance: priorGuidance || "Not explicitly guided",
        actualDelivery: actualDelivery || "Pending update",
        status,
        citation: obj.citation ? String(obj.citation).trim() : undefined,
      } as GuidanceTrackerRow;
    })
    .filter((x): x is GuidanceTrackerRow => x !== null)
    .slice(0, 8);
}

function sanitizeSections(raw: unknown): ReportSectionContent[] {
  if (!Array.isArray(raw)) return [];
  const out: ReportSectionContent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawId = String(obj.id || "").trim() as ReportSectionContent["id"];
    if (!VALID_SECTION_IDS.includes(rawId)) continue;
    const title = String(obj.title || "").trim();
    const summary = String(obj.summary || "").trim();
    const bullets = sanitizeBullets(obj.bullets);
    const metrics = Array.isArray(obj.metrics)
      ? obj.metrics
          .map((m) => {
            if (!m || typeof m !== "object") return null;
            const mo = m as Record<string, unknown>;
            const label = String(mo.label || "").trim();
            const value = String(mo.value || "").trim();
            return label && value ? { label, value } : null;
          })
          .filter((x): x is { label: string; value: string } => x !== null)
          .slice(0, 6)
      : undefined;
    out.push({
      id: rawId,
      title: title || rawId,
      summary,
      bullets,
      metrics: metrics?.length ? metrics : undefined,
    });
  }
  return out;
}

export async function generateInstitutionalReport(params: {
  symbol: string;
  stockContext?: StockContextPayload;
  onProgress?: ProgressCallback;
}): Promise<InstitutionalReport> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in Vercel / frontend/.env.local to enable AI company reports."
    );
  }

  const symbol = params.symbol.trim().toUpperCase();
  const models = getConfiguredModels();
  const enableSearch = (process.env.GEMINI_ENABLE_SEARCH || "true").toLowerCase() !== "false";
  const ai = new GoogleGenAI({ apiKey });
  const emit = params.onProgress || (() => {});

  // Step 1: Fetch Screener.in structured financials & filing links
  emit(1, 5, "Fetching financials & filing links", `Loading Screener.in data and exchange document links for ${symbol}...`);
  const dossier = await fetchScreenerCompanyDossier(symbol, params.stockContext?.companyName);
  const companyName = dossier?.companyName || params.stockContext?.companyName || symbol;

  // Step 2: Download & extract Concalls, Investor PPT, Annual Report, Credit Rating
  emit(
    2,
    5,
    "Downloading concalls, PPT & annual report",
    dossier
      ? `Found ${dossier.documents.length} filing links — parsing latest concalls, presentation & MD&A...`
      : `Screener page unavailable — falling back to live web research & MarketPulse data...`
  );

  let extractedDocs: ExtractedDocument[] = [];
  let sourceDocs: ReportSourceDoc[] = [];
  if (dossier) {
    const filingResult = await fetchAndExtractKeyFilings(dossier);
    extractedDocs = filingResult.extracted;
    sourceDocs = filingResult.sourceDocs;
  }

  const analyzedFilesCount = extractedDocs.filter((d) => d.status === "analyzed").length;

  // Step 3: Stage 1 Extraction via Flash-Lite
  emit(
    3,
    5,
    "Distilling primary filings",
    analyzedFilesCount > 0
      ? `Extracting guidance, capex, risks & citations from ${analyzedFilesCount} filing(s) with ${models.extract}...`
      : `No downloadable PDFs found — preparing financial context for deep synthesis...`
  );

  let stage1Dossier = "";
  let actualExtractModel = models.extract;
  let extractInputTokens: number | undefined;
  let extractOutputTokens: number | undefined;

  if (analyzedFilesCount > 0) {
    try {
      const stage1 = await runStage1Extraction(ai, models.extract, symbol, companyName, extractedDocs);
      stage1Dossier = stage1.dossierText;
      if (stage1.modelUsed) actualExtractModel = stage1.modelUsed;
      extractInputTokens = stage1.inputTokens;
      extractOutputTokens = stage1.outputTokens;
    } catch (err) {
      // Fallback: pass condensed raw extracted text directly to Stage 2 if Stage 1 fails
      console.warn("Stage 1 extraction warning:", err);
      stage1Dossier = extractedDocs
        .filter((d) => d.text)
        .map((d) => `### ${d.doc.label}\n${(d.text || "").slice(0, 14_000)}`)
        .join("\n\n");
    }
  }

  // Step 4: Stage 2 Institutional Synthesis (with Google Search Grounding + auto fallback)
  emit(
    4,
    5,
    "Synthesizing institutional report",
    `Cross-checking filings, financials & recent news with ${models.synthesis}...`
  );

  const financialContext = buildFinancialContextBlock(symbol, dossier, params.stockContext);
  const synthesisPrompt = `You are a Principal Buy-Side Equity Research Analyst at a top institutional fund covering Indian NSE-listed companies.
Prepare an institutional-grade investment research report for **${companyName} (${symbol})**.

CRITICAL QUALITY & GROUNDING RULES:
1. Never hallucinate numbers. Every financial figure (Revenue, PAT, ROCE, ROE, P/E, Cash Flow, Shareholding, RS Rating) MUST match the deterministic financial data below or verified primary filings/search results.
2. Avoid generic filler ("strong management", "growing market"). Cite concrete operational drivers: volumes, realizations, EBITDA margins, store/plant additions, utilization, working capital days, CFO/PAT conversion, promoter pledge/holding shifts, order book, and capex payback.
3. Attach short inline citations in the "citations" array (e.g. "Concall Nov 2026 p.8", "Investor PPT", "FY26 Annual Report p.42", "Screener Financials", "CRISIL Rating", "Web News").
4. Never give prescriptive SEBI Buy/Sell target prices; frame valuation and setup objectively as institutional research.
5. Output ONLY a single valid JSON object matching the exact schema below — no prose outside the JSON.

REQUIRED JSON SCHEMA:
{
  "convictionTag": "High Quality Leader" | "Constructive" | "Balanced / Watch" | "Cautious",
  "headline": "One sharp 1-2 sentence institutional thesis headline summarizing the core investment debate.",
  "latestQuarter": "e.g. Sep 2026 or Q2 FY27",
  "kpis": [
    { "label": "Rev YoY", "value": "+39.4%", "sublabel": "₹5,124 Cr · Q2 FY27", "tone": "positive" | "negative" | "neutral" },
    { "label": "PAT YoY", "value": "+46.2%", "sublabel": "₹418 Cr · OPM 16.4%", "tone": "positive" },
    { "label": "ROCE / ROE", "value": "28.4%", "sublabel": "ROE 24.1% · D/E 0.1x", "tone": "positive" },
    { "label": "RS & Setup", "value": "RS 94 · Stage 2", "sublabel": "Above 200 DMA (+18%)", "tone": "positive" }
  ],
  "executiveBullets": [
    { "text": "Sharp, quantitative thesis point...", "citations": ["Concall Nov 2026 p.8", "Screener Financials"] }
  ],
  "guidanceTracker": [
    {
      "metric": "e.g. FY27 Revenue Growth / EBITDA Margin / Capex / Store Additions",
      "priorGuidance": "Specific prior target or management commentary",
      "actualDelivery": "Latest actual reported figure or execution status",
      "status": "Beat" | "In-Line" | "Miss" | "In Progress" | "New",
      "citation": "Concall Nov 2026 p.5"
    }
  ],
  "redFlags": [
    { "text": "Specific bear-case risk, forensic caution, competitive threat, or valuation risk...", "citations": ["FY26 AR p.112"] }
  ],
  "sections": [
    {
      "id": "business_moat",
      "title": "Business Model & Competitive Moat",
      "summary": "2-3 crisp sentences framing the business engine and durability of advantage.",
      "metrics": [{ "label": "Key Driver", "value": "Concrete figure" }],
      "bullets": [{ "text": "...", "citations": ["..."] }]
    },
    {
      "id": "financial_forensics",
      "title": "Financial Quality & Forensics",
      "summary": "Assess earnings quality: CFO/EBITDA & CFO/PAT conversion, working capital days trend, ROCE trajectory, leverage, promoter/FII/DII flows.",
      "metrics": [{ "label": "CFO / PAT", "value": "..." }],
      "bullets": [{ "text": "...", "citations": ["..."] }]
    },
    {
      "id": "guidance_execution",
      "title": "Management Commentary & Execution",
      "summary": "Synthesize tone shift across recent concalls, credibility on past promises, and key analyst Q&A pushbacks.",
      "bullets": [{ "text": "...", "citations": ["..."] }]
    },
    {
      "id": "capex_catalysts",
      "title": "Capex Pipeline & Growth Triggers",
      "summary": "Upcoming capacity commissioning, order book visibility, product/geography mix shifts, and margin levers over the next 12-24 months.",
      "bullets": [{ "text": "...", "citations": ["..."] }]
    },
    {
      "id": "bear_case_risks",
      "title": "Bear Case, Competition & Red Flags",
      "summary": "What breaks the thesis: competitive disruption, cyclical/commodity sensitivity, governance/contingent liabilities, or execution bottlenecks.",
      "bullets": [{ "text": "...", "citations": ["..."] }]
    },
    {
      "id": "valuation_setup",
      "title": "Valuation & Technical Setup",
      "summary": "Frame current P/E / EV-EBITDA vs historical growth & ROCE, plus institutional momentum (RS Rating, 200 DMA, Stage-2 structure).",
      "metrics": [{ "label": "Stock P/E", "value": "..." }],
      "bullets": [{ "text": "...", "citations": ["..."] }]
    }
  ]
}

Provide 4-5 executiveBullets, 4 kpis, 3-6 guidanceTracker rows, 3-5 redFlags, and 3-5 substantive bullets per section.

${financialContext}

${
  stage1Dossier
    ? `\n=== PRIMARY FILING RESEARCH DOSSIER (CONCALLS / PPT / ANNUAL REPORT / CREDIT RATING) ===\n${stage1Dossier}`
    : `\n=== NOTE ON FILINGS ===\nDirect PDF transcripts were not available for extraction; rely closely on the Screener financials above and use Google Search to verify recent earnings concall highlights, investor presentation takeaways, capex announcements, and sector developments for ${companyName} (${symbol} NSE).`
}`;

  const synthesisCandidates = uniqueModels(models.synthesis, SYNTHESIS_FALLBACK_MODELS);
  let synthesisResponse: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
  let actualSynthesisModel = models.synthesis;
  let searchGrounded = false;
  let useSearchThisRun = enableSearch && !searchGroundingDisabledForInstance;
  let lastSynthesisErr: unknown = null;

  for (let mIdx = 0; mIdx < synthesisCandidates.length; mIdx++) {
    const candidateModel = synthesisCandidates[mIdx];
    if (mIdx > 0) {
      emit(
        4,
        5,
        "Synthesizing institutional report",
        `Switching to ${candidateModel} for synthesis...`
      );
    }

    let succeeded = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (useSearchThisRun) {
          try {
            synthesisResponse = await ai.models.generateContent({
              model: candidateModel,
              contents: synthesisPrompt,
              config: {
                temperature: 0.2,
                maxOutputTokens: 12_000,
                tools: [{ googleSearch: {} }],
              },
            });
            searchGrounded = true;
            actualSynthesisModel = candidateModel;
            succeeded = true;
            break;
          } catch (searchErr) {
            // Only bubble up auth errors or pure 503/500 server spikes.
            // On Free Tier API keys, Google Search Grounding returns 429 (quota limit: 0) or 400/403 —
            // disable search for this instance and immediately fall through to non-grounded JSON synthesis!
            if (isAuthError(searchErr) || isServerSpikeError(searchErr)) {
              throw searchErr;
            }
            console.warn(
              "Google Search grounding unavailable on this API key (likely Free Tier); continuing without Search tool:",
              searchErr
            );
            useSearchThisRun = false;
            searchGroundingDisabledForInstance = true;
          }
        }

        synthesisResponse = await ai.models.generateContent({
          model: candidateModel,
          contents: synthesisPrompt,
          config: {
            temperature: 0.2,
            maxOutputTokens: 12_000,
            responseMimeType: "application/json",
          },
        });
        searchGrounded = false;
        actualSynthesisModel = candidateModel;
        succeeded = true;
        break;
      } catch (err) {
        lastSynthesisErr = err;
        if (isAuthError(err)) {
          throw new Error(formatFriendlyGeminiError(err));
        }
        if (!isRetryableOrFallbackModelError(err)) {
          throw new Error(formatFriendlyGeminiError(err));
        }
        // Only retry the same model on transient 503/500 spikes; on 429 quota/rate-limit, immediately switch to next model's separate quota bucket
        if (attempt === 1 && isServerSpikeError(err)) {
          emit(
            4,
            5,
            "Synthesizing institutional report",
            `${candidateModel} experiencing high demand — retrying shortly...`
          );
          await sleep(2500);
          continue;
        }
        break;
      }
    }

    if (succeeded) break;
  }

  if (!synthesisResponse) {
    throw new Error(formatFriendlyGeminiError(lastSynthesisErr));
  }

  const rawOutput = synthesisResponse.text || "";
  const parsed = extractJsonObject(rawOutput);

  // Append verified Google Search grounding URLs to sourceDocs
  if (searchGrounded) {
    const groundingChunks =
      synthesisResponse.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const seenWebUrls = new Set(sourceDocs.map((s) => s.url));
    let webCount = 0;
    for (const chunk of groundingChunks) {
      const web = chunk.web;
      if (!web?.uri || seenWebUrls.has(web.uri)) continue;
      seenWebUrls.add(web.uri);
      webCount += 1;
      sourceDocs.push({
        id: `web_${webCount}`,
        kind: "web",
        label: (web.title || "Web Source").slice(0, 60),
        url: web.uri,
        status: "analyzed",
        detail: "Google Search Grounding",
      });
      if (webCount >= 4) break;
    }
  }

  const allowedConvictions: InstitutionalReport["convictionTag"][] = [
    "High Quality Leader",
    "Constructive",
    "Balanced / Watch",
    "Cautious",
  ];
  const rawConviction = String(parsed.convictionTag || "Balanced / Watch").trim();
  const convictionTag =
    allowedConvictions.find((c) => c.toLowerCase() === rawConviction.toLowerCase()) ||
    "Balanced / Watch";

  const executiveBullets = sanitizeBullets(parsed.executiveBullets);
  const sections = sanitizeSections(parsed.sections);
  const redFlags = sanitizeBullets(parsed.redFlags);

  // Ensure executive_thesis is listed in sections for uniform navigation if needed
  const hasExecSection = sections.some((s) => s.id === "executive_thesis");
  const normalizedSections: ReportSectionContent[] = hasExecSection
    ? sections
    : [
        {
          id: "executive_thesis",
          title: "Executive Thesis",
          summary: String(parsed.headline || "").trim(),
          bullets: executiveBullets,
        },
        ...sections,
      ];

  emit(5, 5, "Saving report to cloud cache", "Persisting report for instant zero-cost reloads...");

  return {
    version: 1,
    symbol,
    companyName,
    industry: params.stockContext?.industry || null,
    latestQuarter:
      String(parsed.latestQuarter || "").trim() ||
      dossier?.latestQuarter ||
      params.stockContext?.latestQuarter ||
      null,
    generatedAt: new Date().toISOString(),
    modelsUsed: {
      extract: actualExtractModel,
      synthesis: actualSynthesisModel,
    },
    convictionTag,
    headline: String(parsed.headline || "").trim(),
    kpis: sanitizeKpis(parsed.kpis),
    executiveBullets,
    guidanceTracker: sanitizeGuidanceTracker(parsed.guidanceTracker),
    redFlags,
    sections: normalizedSections,
    sources: sourceDocs,
    tokenUsage: {
      extractInputTokens,
      extractOutputTokens,
      synthesisInputTokens: synthesisResponse.usageMetadata?.promptTokenCount,
      synthesisOutputTokens: synthesisResponse.usageMetadata?.candidatesTokenCount,
    },
  };
}
