/**
 * Fetches structured financial tables, ratios, shareholding, and official filing
 * document links (Concalls, Investor Presentations, Annual Reports, Credit Ratings,
 * Corporate Announcements) for NSE-listed Indian companies via Screener.in & BSE/NSE PDFs.
 */

import { extractText } from "unpdf";
import type { ReportSourceDoc, ReportSourceKind } from "@/lib/aiReport";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const PDF_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/pdf,application/octet-stream,*/*;q=0.8",
  Referer: "https://www.bseindia.com/",
};

export interface DiscoveredDocLink {
  id: string;
  kind: ReportSourceKind;
  label: string;
  period?: string;
  url: string;
}

export interface ScreenerCompanyDossier {
  symbol: string;
  companyName: string;
  basis: "consolidated" | "standalone";
  screenerUrl: string;
  about: string;
  topRatios: Record<string, string>;
  pros: string[];
  cons: string[];
  latestQuarter: string | null;
  tablesMarkdown: {
    quarters?: string;
    profitLoss?: string;
    balanceSheet?: string;
    cashFlow?: string;
    ratios?: string;
    shareholding?: string;
    growthRates?: string;
  };
  announcements: Array<{ date: string; text: string; url?: string }>;
  documents: DiscoveredDocLink[];
}

export interface ExtractedDocument {
  doc: DiscoveredDocLink;
  status: "analyzed" | "metadata_only" | "skipped";
  totalPages?: number;
  text?: string;
  pdfBase64?: string;
  detail?: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#8377;|&#x20b9;/gi, "₹")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function resolveUrl(href: string, base: string): string {
  try {
    return new URL(decodeHtmlEntities(href.trim()), base).toString();
  } catch {
    return href.trim();
  }
}

function extractSection(html: string, id: string): string | null {
  const re = new RegExp(`<section[^>]*\\bid=["']${id}["'][^>]*>[\\s\\S]*?<\\/section>`, "i");
  const match = html.match(re);
  return match ? match[0] : null;
}

function htmlTableToMarkdown(sectionHtml: string, maxCols = 9, maxRows = 16): string | undefined {
  const tableMatch = sectionHtml.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) return undefined;
  const table = tableMatch[0];

  const rows: string[][] = [];
  const trMatches = Array.from(table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi));
  for (const tr of trMatches) {
    const cells = Array.from(tr[1].matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)).map((c) =>
      stripTags(c[1]).replace(/\s*\+\s*$/, "").trim()
    );
    if (cells.length >= 2) {
      rows.push(cells);
    }
  }
  if (rows.length < 2) return undefined;

  // Keep first column (label) + most recent (maxCols - 1) columns
  const header = rows[0];
  const keepIndices: number[] = [0];
  const dataCols = header.length - 1;
  const startCol = Math.max(1, header.length - (maxCols - 1));
  for (let i = startCol; i <= dataCols; i++) {
    keepIndices.push(i);
  }

  const trimmed = rows.slice(0, maxRows).map((r) => keepIndices.map((idx) => r[idx] ?? ""));
  const mdLines: string[] = [];
  mdLines.push(`| ${trimmed[0].join(" | ")} |`);
  mdLines.push(`| ${trimmed[0].map(() => "---").join(" | ")} |`);
  for (const row of trimmed.slice(1)) {
    mdLines.push(`| ${row.join(" | ")} |`);
  }
  return mdLines.join("\n");
}

function extractTopRatios(html: string): Record<string, string> {
  const ratios: Record<string, string> = {};
  const ulMatch = html.match(/<ul[^>]*id=["']top-ratios["'][^>]*>([\s\S]*?)<\/ul>/i);
  if (!ulMatch) return ratios;
  const liMatches = Array.from(ulMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi));
  for (const li of liMatches) {
    const nameMatch = li[1].match(/<span[^>]*class=["'][^"']*name[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const valMatch = li[1].match(/<span[^>]*class=["'][^"']*value[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    if (nameMatch && valMatch) {
      const k = stripTags(nameMatch[1]);
      const v = stripTags(valMatch[1]).replace(/\s+/g, " ");
      if (k && v) ratios[k] = v;
    }
  }
  return ratios;
}

function extractProsAndCons(html: string): { pros: string[]; cons: string[] } {
  const pros: string[] = [];
  const cons: string[] = [];
  const prosMatch = html.match(/<div[^>]*class=["'][^"']*\bpros\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (prosMatch) {
    for (const li of prosMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const t = stripTags(li[1]);
      if (t) pros.push(t);
    }
  }
  const consMatch = html.match(/<div[^>]*class=["'][^"']*\bcons\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (consMatch) {
    for (const li of consMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const t = stripTags(li[1]);
      if (t) cons.push(t);
    }
  }
  return { pros, cons };
}

function extractGrowthBlocks(plSection: string | null): string | undefined {
  if (!plSection) return undefined;
  const tables = Array.from(plSection.matchAll(/<table[^>]*class=["'][^"']*ranges-table[^"']*["'][^>]*>([\s\S]*?)<\/table>/gi));
  if (tables.length === 0) return undefined;
  const parts: string[] = [];
  for (const t of tables) {
    const rows = Array.from(t[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi))
      .map((r) => stripTags(r[1]))
      .filter(Boolean);
    if (rows.length > 0) {
      parts.push(rows.join(" | "));
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function extractDocumentsFromHtml(
  html: string,
  baseUrl: string
): {
  documents: DiscoveredDocLink[];
  announcements: Array<{ date: string; text: string; url?: string }>;
} {
  const docsSection = extractSection(html, "documents") || html;
  const documents: DiscoveredDocLink[] = [];
  const announcements: Array<{ date: string; text: string; url?: string }> = [];
  const seenUrls = new Set<string>();

  const pushDoc = (kind: ReportSourceKind, label: string, url: string, period?: string) => {
    const normalized = resolveUrl(url, baseUrl);
    if (!normalized.startsWith("http") || seenUrls.has(normalized)) return;
    seenUrls.add(normalized);
    documents.push({
      id: `${kind}_${documents.length + 1}`,
      kind,
      label,
      period,
      url: normalized,
    });
  };

  // 1. Concalls block (Transcript & PPT links inside .concalls)
  const concallBlock = docsSection.match(
    /<div[^>]*class=["'][^"']*concalls[^"']*["'][^>]*>([\s\S]*?)(?:<\/ul>[\s\S]*?<\/div>)/i
  );
  if (concallBlock) {
    const liMatches = Array.from(concallBlock[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi));
    for (const li of liMatches) {
      const liHtml = li[1];
      const periodMatch = liHtml.match(/<div[^>]*class=["'][^"']*nowrap[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      const period = periodMatch ? stripTags(periodMatch[1]) : undefined;
      const links = Array.from(liHtml.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
      for (const a of links) {
        const href = a[1];
        const text = stripTags(a[2]).toLowerCase();
        if (text.includes("transcript")) {
          pushDoc("concall", `Concall Transcript${period ? ` (${period})` : ""}`, href, period);
        } else if (text.includes("ppt") || text.includes("presentation")) {
          pushDoc("ppt", `Investor Presentation${period ? ` (${period})` : ""}`, href, period);
        }
      }
    }
  }

  // 2. Annual reports block (.annual-reports)
  const arBlock = docsSection.match(
    /<div[^>]*class=["'][^"']*annual-reports[^"']*["'][^>]*>([\s\S]*?)(?:<\/ul>[\s\S]*?<\/div>)/i
  );
  if (arBlock) {
    const links = Array.from(arBlock[1].matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
    for (const a of links.slice(0, 3)) {
      const href = a[1];
      const rawText = stripTags(a[2]);
      const fyMatch = rawText.match(/(?:FY\s*\d{2,4}|20\d{2})/i);
      const period = fyMatch ? fyMatch[0].toUpperCase().replace(/\s+/g, " ") : undefined;
      pushDoc("annual_report", `Annual Report ${period || ""}`.trim(), href, period);
    }
  }

  // 3. Credit ratings block (.credit-ratings)
  const crBlock = docsSection.match(
    /<div[^>]*class=["'][^"']*credit-ratings[^"']*["'][^>]*>([\s\S]*?)(?:<\/ul>[\s\S]*?<\/div>)/i
  );
  if (crBlock) {
    const links = Array.from(crBlock[1].matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
    for (const a of links.slice(0, 2)) {
      const href = a[1];
      const label = stripTags(a[2]) || "Credit Rating Update";
      pushDoc("credit_rating", label.slice(0, 70), href);
    }
  }

  // 4. Announcements (recent corporate announcements)
  const annBlock = docsSection.match(
    /<div[^>]*class=["'][^"']*announcements[^"']*["'][^>]*>([\s\S]*?)(?:<\/ul>[\s\S]*?<\/div>)/i
  );
  if (annBlock) {
    const liMatches = Array.from(annBlock[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi));
    for (const li of liMatches.slice(0, 10)) {
      const aMatch = li[1].match(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      const fullText = stripTags(li[1]);
      const dateMatch = fullText.match(/\b(\d{1,2}\s+[A-Za-z]{3}(?:\s+\d{4})?)\b/);
      if (fullText) {
        announcements.push({
          date: dateMatch ? dateMatch[1] : "",
          text: fullText.slice(0, 220),
          url: aMatch ? resolveUrl(aMatch[1], baseUrl) : undefined,
        });
      }
    }
  }

  // Fallback scanner if Screener changes container classes: scan all PDF/filing links in #documents
  if (documents.length === 0) {
    const allLinks = Array.from(docsSection.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi));
    for (const a of allLinks) {
      const href = a[1];
      const text = stripTags(a[2]);
      const lower = `${text} ${href}`.toLowerCase();
      if (lower.includes("transcript")) {
        pushDoc("concall", text || "Concall Transcript", href);
      } else if (lower.includes("ppt") || lower.includes("presentation")) {
        pushDoc("ppt", text || "Investor Presentation", href);
      } else if (lower.includes("annual") && lower.includes("report")) {
        pushDoc("annual_report", text || "Annual Report", href);
      } else if (
        lower.includes("crisil") ||
        lower.includes("icra") ||
        lower.includes("care") ||
        lower.includes("rating")
      ) {
        pushDoc("credit_rating", text || "Credit Rating", href);
      }
    }
  }

  return { documents, announcements };
}

export async function fetchScreenerCompanyDossier(
  symbol: string,
  fallbackCompanyName?: string | null
): Promise<ScreenerCompanyDossier | null> {
  const sym = symbol.trim().toUpperCase();

  for (const [suffix, basis] of [
    ["/consolidated/", "consolidated"],
    ["/", "standalone"],
  ] as const) {
    const url = `https://www.screener.in/company/${encodeURIComponent(sym)}${suffix}`;
    try {
      const res = await fetch(url, {
        headers: BROWSER_HEADERS,
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const quartersSec = extractSection(html, "quarters");
      // If consolidated page has no quarters/P&L table, fall through to standalone
      if (basis === "consolidated" && !quartersSec) continue;

      const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const companyName = (h1Match ? stripTags(h1Match[1]) : "") || fallbackCompanyName || sym;

      const aboutMatch = html.match(/<div[^>]*class=["'][^"']*about[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      const about = aboutMatch ? stripTags(aboutMatch[1]).replace(/^about\s*/i, "").slice(0, 1200) : "";

      const topRatios = extractTopRatios(html);
      const { pros, cons } = extractProsAndCons(html);

      const plSec = extractSection(html, "profit-loss");
      const bsSec = extractSection(html, "balance-sheet");
      const cfSec = extractSection(html, "cash-flow");
      const ratiosSec = extractSection(html, "ratios");
      const shSec = extractSection(html, "shareholding");

      // Detect latest quarter from quarters table headers
      let latestQuarter: string | null = null;
      if (quartersSec) {
        const ths = Array.from(quartersSec.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi))
          .map((m) => stripTags(m[1]))
          .filter((h) => /^[A-Za-z]{3}\s+\d{4}$/.test(h));
        if (ths.length > 0) {
          latestQuarter = ths[ths.length - 1];
        }
      }

      const { documents, announcements } = extractDocumentsFromHtml(html, url);

      return {
        symbol: sym,
        companyName,
        basis,
        screenerUrl: url,
        about,
        topRatios,
        pros,
        cons,
        latestQuarter,
        tablesMarkdown: {
          quarters: quartersSec ? htmlTableToMarkdown(quartersSec, 9, 14) : undefined,
          profitLoss: plSec ? htmlTableToMarkdown(plSec, 8, 14) : undefined,
          balanceSheet: bsSec ? htmlTableToMarkdown(bsSec, 7, 14) : undefined,
          cashFlow: cfSec ? htmlTableToMarkdown(cfSec, 7, 10) : undefined,
          ratios: ratiosSec ? htmlTableToMarkdown(ratiosSec, 7, 10) : undefined,
          shareholding: shSec ? htmlTableToMarkdown(shSec, 7, 10) : undefined,
          growthRates: extractGrowthBlocks(plSec),
        },
        announcements,
        documents,
      };
    } catch {
      continue;
    }
  }

  return null;
}

const HIGH_SIGNAL_AR_PATTERNS: Array<{ re: RegExp; weight: number }> = [
  { re: /management discussion and analysis|md\s*&\s*a/i, weight: 8 },
  { re: /chairman['’]s|managing director|ceo['’]s message|letter to shareholders/i, weight: 6 },
  { re: /segment[- ]wise|operating segments|revenue from operations|product mix|geography/i, weight: 5 },
  { re: /order book|capex|capital expenditure|capacity expansion|utilization|brownfield|greenfield/i, weight: 6 },
  { re: /outlook|guidance|strategic priorities|growth drivers|tailwinds/i, weight: 5 },
  { re: /risks and concerns|risk management|headwinds|competitive landscape/i, weight: 5 },
  { re: /contingent liabilit|commitments|litigation|legal proceedings/i, weight: 6 },
  { re: /related party (?:disclosures|transactions)/i, weight: 6 },
  { re: /independent auditor['’]s report|key audit matters|emphasis of matter|qualified opinion/i, weight: 7 },
  { re: /free cash flow|working capital|debtor days|inventory days|borrowings|net debt/i, weight: 4 },
];

const LOW_SIGNAL_AR_PATTERNS =
  /business responsibility and sustainability|brsr|corporate social responsibility|csr activities|notice of annual general meeting|e-voting instructions|proxy form|attendance slip|form no\. mgt-9|secretarial audit/i;

function selectHighSignalAnnualReportPages(pages: string[], maxChars = 52_000): string {
  const scored = pages.map((raw, idx) => {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (clean.length < 180) return { pageNum: idx + 1, clean, score: -10 };
    let score = 0;
    for (const p of HIGH_SIGNAL_AR_PATTERNS) {
      if (p.re.test(clean)) score += p.weight;
    }
    if (LOW_SIGNAL_AR_PATTERNS.test(clean)) score -= 6;
    // Slight preference for early executive/MD&A pages over deep annexures
    if (idx < 45) score += 1;
    return { pageNum: idx + 1, clean, score };
  });

  // Always include first 3 substantive overview pages + highest-scoring chapters
  const selectedIndices = new Set<number>();
  for (const s of scored.slice(0, 6)) {
    if (s.clean.length >= 250) selectedIndices.add(s.pageNum);
    if (selectedIndices.size >= 3) break;
  }

  const ranked = [...scored]
    .filter((s) => s.score >= 4)
    .sort((a, b) => b.score - a.score);

  let budget = maxChars;
  const chosen: Array<{ pageNum: number; clean: string }> = [];

  for (const item of ranked) {
    if (budget <= 0 || chosen.length >= 34) break;
    if (selectedIndices.has(item.pageNum)) continue;
    selectedIndices.add(item.pageNum);
    chosen.push(item);
    budget -= Math.min(item.clean.length, 2400) + 20;
  }

  // Merge initial overview pages + chosen pages sorted in original reading order
  const finalPages = scored
    .filter((s) => selectedIndices.has(s.pageNum))
    .sort((a, b) => a.pageNum - b.pageNum);

  const chunks: string[] = [];
  let used = 0;
  for (const p of finalPages) {
    const slice = p.clean.slice(0, 2600);
    const block = `[Annual Report p.${p.pageNum}]\n${slice}`;
    if (used + block.length > maxChars) break;
    chunks.push(block);
    used += block.length;
  }
  return chunks.join("\n\n");
}

function formatPagedText(pages: string[], tag: string, maxChars: number): string {
  const chunks: string[] = [];
  let used = 0;
  for (let i = 0; i < pages.length; i++) {
    const clean = pages[i].replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const block = `[${tag} p.${i + 1}]\n${clean}`;
    if (used + block.length > maxChars) {
      const remaining = maxChars - used;
      if (remaining > 400) {
        chunks.push(block.slice(0, remaining) + "…");
      }
      break;
    }
    chunks.push(block);
    used += block.length;
  }
  return chunks.join("\n\n");
}

async function fetchSingleDocument(doc: DiscoveredDocLink): Promise<ExtractedDocument> {
  const maxBytes =
    doc.kind === "annual_report" ? 32 * 1024 * 1024 : doc.kind === "ppt" ? 18 * 1024 * 1024 : 12 * 1024 * 1024;
  const timeoutMs = doc.kind === "annual_report" ? 24_000 : 16_000;

  try {
    const res = await fetch(doc.url, {
      headers: PDF_HEADERS,
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return {
        doc,
        status: "skipped",
        detail: `HTTP ${res.status}`,
      };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const contentLength = Number(res.headers.get("content-length") || "0");
    if (contentLength > maxBytes) {
      return {
        doc,
        status: "metadata_only",
        detail: `File too large (${(contentLength / (1024 * 1024)).toFixed(1)} MB)`,
      };
    }

    // Handle HTML credit ratings (CRISIL/ICRA/CARE sometimes link to HTML rationale pages!)
    if (contentType.includes("text/html")) {
      const html = await res.text();
      const cleaned = stripTags(
        html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
      );
      if (cleaned.length < 250) {
        return { doc, status: "metadata_only", detail: "Minimal HTML content" };
      }
      return {
        doc,
        status: "analyzed",
        text: cleaned.slice(0, 16_000),
        detail: "HTML rationale extracted",
      };
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > maxBytes) {
      return {
        doc,
        status: "metadata_only",
        detail: `File exceeded limit (${(arrayBuf.byteLength / (1024 * 1024)).toFixed(1)} MB)`,
      };
    }

    const bytes = new Uint8Array(arrayBuf);
    // Verify PDF magic header (%PDF)
    const isPdf =
      bytes.length >= 4 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46;

    if (!isPdf) {
      return {
        doc,
        status: "metadata_only",
        detail: `Non-PDF response (${contentType || "unknown"})`,
      };
    }

    // For Investor Presentations <= 7.5 MB, pass natively to Gemini as multimodal PDF so charts/tables are read visually!
    if (doc.kind === "ppt" && bytes.byteLength <= 7.5 * 1024 * 1024) {
      let totalPages: number | undefined;
      let fallbackText: string | undefined;
      try {
        const extracted = await extractText(bytes.slice(), { mergePages: false });
        totalPages = extracted.totalPages;
        fallbackText = formatPagedText(extracted.text, doc.label, 28_000);
      } catch {
        // Multimodal PDF still works even if text layer is empty/scanned
      }
      return {
        doc,
        status: "analyzed",
        totalPages,
        text: fallbackText,
        pdfBase64: Buffer.from(bytes).toString("base64"),
        detail: totalPages ? `${totalPages} slides (multimodal PDF)` : "Multimodal PDF",
      };
    }

    const extracted = await extractText(bytes, { mergePages: false });
    const pages = extracted.text;
    const totalPages = extracted.totalPages;

    let text = "";
    if (doc.kind === "annual_report") {
      text = selectHighSignalAnnualReportPages(pages, 52_000);
    } else if (doc.kind === "concall") {
      text = formatPagedText(pages, doc.label, 42_000);
    } else if (doc.kind === "ppt") {
      text = formatPagedText(pages, doc.label, 32_000);
    } else {
      text = formatPagedText(pages, doc.label, 16_000);
    }

    if (text.trim().length < 200) {
      // Scanned PDF fallback: if compact enough, attach as multimodal PDF for Gemini vision
      if (bytes.byteLength <= 6 * 1024 * 1024) {
        return {
          doc,
          status: "analyzed",
          totalPages,
          pdfBase64: Buffer.from(bytes).toString("base64"),
          detail: `${totalPages} pages (scanned multimodal PDF)`,
        };
      }
      return {
        doc,
        status: "metadata_only",
        totalPages,
        detail: "Scanned PDF with no extractable text layer",
      };
    }

    return {
      doc,
      status: "analyzed",
      totalPages,
      text,
      detail:
        doc.kind === "annual_report"
          ? `${totalPages} pages (MD&A & Notes filtered)`
          : `${totalPages} pages extracted`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Download failed";
    return {
      doc,
      status: "skipped",
      detail: msg.slice(0, 80),
    };
  }
}

/**
 * Selects the highest-value recent filings (up to 2 concalls, 1 investor PPT,
 * 1 annual report, 1 credit rating) and downloads/extracts them in parallel.
 */
export async function fetchAndExtractKeyFilings(
  dossier: ScreenerCompanyDossier
): Promise<{
  extracted: ExtractedDocument[];
  sourceDocs: ReportSourceDoc[];
}> {
  const concalls = dossier.documents.filter((d) => d.kind === "concall").slice(0, 2);
  const ppts = dossier.documents.filter((d) => d.kind === "ppt").slice(0, 1);
  const annualReports = dossier.documents.filter((d) => d.kind === "annual_report").slice(0, 1);
  const creditRatings = dossier.documents.filter((d) => d.kind === "credit_rating").slice(0, 1);

  const selected = [...concalls, ...ppts, ...annualReports, ...creditRatings];
  const extracted = await Promise.all(selected.map((doc) => fetchSingleDocument(doc)));

  const sourceDocs: ReportSourceDoc[] = [
    {
      id: "screener_financials",
      kind: "screener",
      label: `Screener.in (${dossier.basis})`,
      period: dossier.latestQuarter || undefined,
      url: dossier.screenerUrl,
      status: "analyzed",
      detail: "10Y P&L, Balance Sheet, Cash Flow, Ratios & Shareholding",
    },
    ...extracted.map((item) => ({
      id: item.doc.id,
      kind: item.doc.kind,
      label: item.doc.label,
      period: item.doc.period,
      url: item.doc.url,
      status: item.status,
      detail: item.detail,
    })),
  ];

  return { extracted, sourceDocs };
}
