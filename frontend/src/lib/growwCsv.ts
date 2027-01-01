import * as XLSX from "xlsx";
import type { LiveStockQuote, PortfolioTransaction, TransactionAction } from "./portfolio";

export interface ParsedGrowwCsvResult {
  transactions: PortfolioTransaction[];
  skippedRows: number;
  warnings: string[];
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function parseFlexibleDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;

  // Handle Excel numeric serial dates just in case raw=true cells appear
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const dt = new Date(excelEpoch + raw * 86_400_000);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }

  const s = String(raw).trim().replace(/^["']|["']$/g, "");
  if (!s) return null;

  // YYYY-MM-DD
  let m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }

  // DD-MM-YYYY or DD/MM/YYYY (Groww standard: "11-11-2026 11:36 AM")
  m = s.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) {
    return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }

  // DD MMM YYYY (e.g. 11 Nov 2026 10:25 AM)
  m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*[\s,-]+(\d{4})/);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon) return `${m[3]}-${mon}-${m[1].padStart(2, "0")}`;
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function cleanNumeric(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  const cleaned = String(raw ?? "")
    .replace(/[₹,\s]/g, "")
    .replace(/^\((.*)\)$/, "-$1");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function normalizeSymbol(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, "")
    .replace(/-(EQ|BE|BL|BZ|SM|ST)$/, "");
}

/**
 * Core table-row parser shared by both Excel (.xlsx/.xls) and CSV/TSV Groww Order History files.
 * Matches Groww's exact report columns:
 * Stock name | Symbol | ISIN | Type | Quantity | Value | Exchange | Exchange Order Id | Execution date and time | Order status
 */
export function parseGrowwTradeRows(
  rows: string[][],
  liveQuotes: Record<string, LiveStockQuote>,
  sourceLabel: "Excel" | "CSV" = "Excel"
): ParsedGrowwCsvResult {
  if (rows.length < 2) {
    return { transactions: [], skippedRows: 0, warnings: ["File appears empty."] };
  }

  const symByName = new Map<string, string>();
  for (const q of Object.values(liveQuotes)) {
    if (q.company_name) {
      symByName.set(q.company_name.toLowerCase().replace(/[^a-z0-9]/g, ""), q.symbol);
    }
  }

  // Auto-detect header row (Groww reports have Name / UCC / Date range in rows 1-5, headers in row 6)
  let headerIdx = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cols = rows[i].map((c) => String(c ?? "").trim().toLowerCase());
    const hasStock = cols.some((c) => c.includes("symbol") || c.includes("stock") || c.includes("scrip"));
    const hasQty = cols.some((c) => c.includes("qty") || c.includes("quantity") || c.includes("shares"));
    const hasType = cols.some((c) => c.includes("type") || c.includes("action") || c.includes("buy/sell"));
    if (hasStock && hasQty && (hasType || cols.some((c) => c.includes("price") || c.includes("value")))) {
      headerIdx = i;
      headers = cols;
      break;
    }
  }

  if (headerIdx < 0) {
    return {
      transactions: [],
      skippedRows: 0,
      warnings: [
        "Could not detect Groww columns. Expected headers like Stock name, Symbol, Type, Quantity, Value/Price, and Execution date and time.",
      ],
    };
  }

  const colIdx = (matchers: string[]) =>
    headers.findIndex((h) => matchers.some((m) => h.includes(m)));

  const idxSymbol = colIdx(["trading symbol", "symbol", "ticker", "scrip code"]);
  const idxName = colIdx(["stock name", "company", "scrip name", "instrument", "stock"]);
  const idxType = colIdx(["type", "buy/sell", "action", "side", "transaction"]);
  const idxQty = colIdx(["quantity", "qty", "shares"]);
  const idxPrice = colIdx(["avg price", "average price", "trade price", "execution price", "price"]);
  const idxValue = colIdx(["value", "amount", "total"]);
  const idxDate = colIdx(["execution date", "trade date", "order date", "date"]);
  const idxStatus = colIdx(["order status", "status"]);
  const idxOrderId = colIdx(["exchange order id", "order id", "trade id", "exchange order"]);
  const idxCommission = colIdx(["commission", "brokerage", "charges", "fees", "stt"]);
  const idxSlippage = colIdx(["slippage"]);

  const transactions: PortfolioTransaction[] = [];
  const warnings: string[] = [];
  let skippedRows = 0;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const cols = rows[i];
    if (!cols || cols.filter((c) => String(c ?? "").trim() !== "").length < 3) continue;

    if (idxStatus >= 0) {
      const st = String(cols[idxStatus] ?? "").trim().toLowerCase();
      if (st && !st.includes("exec") && !st.includes("comp") && !st.includes("fill") && !st.includes("succ")) {
        skippedRows++;
        continue;
      }
    }

    const rawSym = idxSymbol >= 0 ? String(cols[idxSymbol] ?? "") : "";
    const rawName = idxName >= 0 ? String(cols[idxName] ?? "") : "";

    let symbol = normalizeSymbol(rawSym);
    if (!symbol && rawName) {
      const normName = rawName.toLowerCase().replace(/[^a-z0-9]/g, "");
      const exactMatch = symByName.get(normName);
      if (exactMatch) {
        symbol = exactMatch;
      } else {
        const fuzzy = Object.values(liveQuotes).find(
          (q) =>
            q.symbol === normalizeSymbol(rawName) ||
            (q.company_name &&
              q.company_name.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith(normName.slice(0, 12)))
        );
        symbol = fuzzy ? fuzzy.symbol : normalizeSymbol(rawName.split(/\s+/)[0] || "");
      }
    }

    if (!symbol) {
      skippedRows++;
      continue;
    }

    const rawType = (idxType >= 0 ? String(cols[idxType] ?? "") : "Buy").trim().toLowerCase();
    const action: TransactionAction = rawType.startsWith("s") ? "Sell" : "Buy";

    const qty = idxQty >= 0 ? Math.abs(cleanNumeric(cols[idxQty])) : NaN;
    let price = idxPrice >= 0 ? Math.abs(cleanNumeric(cols[idxPrice])) : NaN;
    if ((!Number.isFinite(price) || price <= 0) && idxValue >= 0 && Number.isFinite(qty) && qty > 0) {
      const val = Math.abs(cleanNumeric(cols[idxValue]));
      if (Number.isFinite(val) && val > 0) {
        price = val / qty;
      }
    }

    const dateStr =
      (idxDate >= 0 ? parseFlexibleDate(cols[idxDate]) : null) ||
      new Date().toISOString().slice(0, 10);

    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      skippedRows++;
      continue;
    }

    const rawCommission = idxCommission >= 0 ? cleanNumeric(cols[idxCommission]) : NaN;
    const commission =
      Number.isFinite(rawCommission) && rawCommission > 0 ? Number(rawCommission.toFixed(2)) : 0;
    const rawSlippage = idxSlippage >= 0 ? cleanNumeric(cols[idxSlippage]) : NaN;
    const slippage =
      Number.isFinite(rawSlippage) && rawSlippage > 0 ? Number(rawSlippage.toFixed(2)) : 0;

    const orderRef = idxOrderId >= 0 ? String(cols[idxOrderId] ?? "").trim() : "";
    const displayName = liveQuotes[symbol]?.company_name || rawName.trim() || symbol;

    transactions.push({
      id: orderRef
        ? `groww_file_${orderRef}`
        : `groww_file_${symbol}_${dateStr}_${action}_${qty}_${price.toFixed(2)}`,
      symbol,
      name: displayName,
      date: dateStr,
      action,
      shares: Math.round(qty * 1000) / 1000,
      price: Number(price.toFixed(2)),
      ...(commission > 0 ? { commission } : {}),
      ...(slippage > 0 ? { slippage } : {}),
      notes: orderRef
        ? `Groww ${sourceLabel} · #${orderRef.slice(-8)}`
        : `Imported from Groww ${sourceLabel}`,
    });
  }

  if (transactions.length === 0 && warnings.length === 0) {
    warnings.push("No executed Buy/Sell rows found in this file.");
  }

  return { transactions, skippedRows, warnings };
}

export function parseGrowwTradeCsv(
  csvText: string,
  liveQuotes: Record<string, LiveStockQuote>
): ParsedGrowwCsvResult {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { transactions: [], skippedRows: 0, warnings: ["File appears empty."] };
  }
  const delimiter = lines[0].includes("\t") && !lines[0].includes(",") ? "\t" : ",";
  const rows = lines.map((l) => splitCsvLine(l, delimiter));
  return parseGrowwTradeRows(rows, liveQuotes, "CSV");
}

/**
 * Parses an uploaded Groww Order History file in .xlsx, .xls, .csv, or .tsv format.
 */
export async function parseGrowwTradeFile(
  file: File,
  liveQuotes: Record<string, LiveStockQuote>
): Promise<ParsedGrowwCsvResult> {
  const ext = file.name.toLowerCase().split(".").pop() || "";
  if (ext === "xlsx" || ext === "xls") {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: "array" });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) {
      return { transactions: [], skippedRows: 0, warnings: ["Excel workbook has no sheets."] };
    }
    const sheet = wb.Sheets[firstSheetName];
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
    });
    const rows = rawRows.map((r) =>
      Array.isArray(r) ? r.map((cell) => String(cell ?? "").trim()) : []
    );
    return parseGrowwTradeRows(rows, liveQuotes, "Excel");
  }

  const text = await file.text();
  return parseGrowwTradeCsv(text, liveQuotes);
}
