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

function parseFlexibleDate(raw: string): string | null {
  const s = raw.trim().replace(/^["']|["']$/g, "");
  if (!s) return null;

  // YYYY-MM-DD
  let m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }

  // DD-MM-YYYY or DD/MM/YYYY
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

function cleanNumeric(raw: string): number {
  const cleaned = raw.replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function normalizeSymbol(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, "")
    .replace(/-(EQ|BE|BL|BZ|SM|ST)$/, "");
}

/**
 * Parses Groww Order History / Equity Tradebook CSV exports into normalized Buy/Sell transactions.
 * Auto-detects header row even when Groww prepends account summary lines at the top of the report.
 */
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

  // Build reverse lookup by company name -> NSE symbol
  const symByName = new Map<string, string>();
  for (const q of Object.values(liveQuotes)) {
    if (q.company_name) {
      symByName.set(q.company_name.toLowerCase().replace(/[^a-z0-9]/g, ""), q.symbol);
    }
  }

  const delimiter = lines[0].includes("\t") && !lines[0].includes(",") ? "\t" : ",";

  // Find header row (Groww reports sometimes have 3-10 metadata rows before the actual table header)
  let headerIdx = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    const cols = splitCsvLine(lines[i], delimiter).map((c) => c.toLowerCase());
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
        "Could not detect Groww CSV columns. Expected columns like Stock/Symbol, Type (Buy/Sell), Quantity, Price/Value, and Execution Date.",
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
  const idxOrderId = colIdx(["order id", "trade id", "exchange order"]);

  const transactions: PortfolioTransaction[] = [];
  const warnings: string[] = [];
  let skippedRows = 0;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    if (cols.length < 3) continue;

    if (idxStatus >= 0) {
      const st = (cols[idxStatus] || "").toLowerCase();
      if (st && !st.includes("exec") && !st.includes("comp") && !st.includes("fill") && !st.includes("succ")) {
        skippedRows++;
        continue;
      }
    }

    const rawSym = idxSymbol >= 0 ? cols[idxSymbol] || "" : "";
    const rawName = idxName >= 0 ? cols[idxName] || "" : "";

    let symbol = normalizeSymbol(rawSym);
    if (!symbol && rawName) {
      const normName = rawName.toLowerCase().replace(/[^a-z0-9]/g, "");
      const exactMatch = symByName.get(normName);
      if (exactMatch) {
        symbol = exactMatch;
      } else {
        // Try prefix/substring lookup against NSE quotes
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

    const rawType = (idxType >= 0 ? cols[idxType] || "" : "Buy").trim().toLowerCase();
    const action: TransactionAction = rawType.startsWith("s") ? "Sell" : "Buy";

    const qty = idxQty >= 0 ? Math.abs(cleanNumeric(cols[idxQty] || "")) : NaN;
    let price = idxPrice >= 0 ? Math.abs(cleanNumeric(cols[idxPrice] || "")) : NaN;
    if ((!Number.isFinite(price) || price <= 0) && idxValue >= 0 && Number.isFinite(qty) && qty > 0) {
      const val = Math.abs(cleanNumeric(cols[idxValue] || ""));
      if (Number.isFinite(val) && val > 0) {
        price = val / qty;
      }
    }

    const dateStr =
      (idxDate >= 0 ? parseFlexibleDate(cols[idxDate] || "") : null) ||
      new Date().toISOString().slice(0, 10);

    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      skippedRows++;
      continue;
    }

    const orderRef = idxOrderId >= 0 ? (cols[idxOrderId] || "").trim() : "";
    const displayName =
      liveQuotes[symbol]?.company_name || rawName.trim() || symbol;

    transactions.push({
      id: orderRef
        ? `groww_csv_${orderRef}`
        : `groww_csv_${symbol}_${dateStr}_${action}_${qty}_${price.toFixed(2)}`,
      symbol,
      name: displayName,
      date: dateStr,
      action,
      shares: Math.round(qty * 1000) / 1000,
      price: Number(price.toFixed(2)),
      notes: orderRef ? `Groww CSV · ${orderRef}` : "Imported from Groww CSV",
    });
  }

  if (transactions.length === 0 && warnings.length === 0) {
    warnings.push("No executed Buy/Sell rows found in this CSV.");
  }

  return { transactions, skippedRows, warnings };
}

