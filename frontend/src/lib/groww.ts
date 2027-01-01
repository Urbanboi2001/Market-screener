import crypto from "crypto";
import type { PortfolioTransaction } from "./portfolio";

export type GrowwAuthMode = "totp" | "approval" | "access_token";

export interface GrowwStoredConfig {
  authMode: GrowwAuthMode;
  apiKey?: string;
  totpSecret?: string;
  apiSecret?: string;
  accessToken?: string;
  cachedToken?: string;
  cachedTokenDayIst?: string;
  lastSyncedAt?: string;
  lastSummary?: string;
}

export interface GrowwHolding {
  symbol: string;
  rawSymbol: string;
  isin: string;
  quantity: number;
  t1Quantity: number;
  totalQuantity: number;
  averagePrice: number;
}

export interface GrowwExecutedTrade {
  id: string;
  orderId: string;
  symbol: string;
  action: "Buy" | "Sell";
  shares: number;
  price: number;
  date: string; // YYYY-MM-DD
  notes: string;
}

const GROWW_API_BASE = "https://api.groww.in";

/**
 * Current IST calendar date (YYYY-MM-DD) shifted by 6h so token cache invalidates at 6:00 AM IST.
 */
export function getGrowwTokenDayKeyIst(now = new Date()): string {
  // IST is UTC+5:30; Groww tokens expire at 06:00 IST (= 00:30 UTC).
  // Subtracting 30 minutes from UTC gives a date key that flips cleanly at 06:00 AM IST.
  const shifted = new Date(now.getTime() - 30 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Current IST date YYYY-MM-DD for fallback execution dates.
 */
export function getTodayIstDate(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

/**
 * Strips NSE/BSE suffixes such as -EQ, -BE, -SM, NSE: so symbols match our NSE database.
 */
export function normalizeGrowwSymbol(raw: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, "")
    .replace(/-(EQ|BE|BL|BZ|SM|ST|IL)$/, "");
}

/**
 * Pure Node.js RFC 6238 Base32 TOTP generator (6 digits, 30s period, HMAC-SHA1).
 */
export function generateTotpCode(base32Secret: string, timestampMs = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  if (!cleaned) {
    throw new Error("Invalid TOTP secret: must be a Base32 string.");
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  const key = Buffer.from(bytes);
  const counter = Math.floor(timestampMs / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;

  return String(code).padStart(6, "0");
}

function parseIsoOrIstDate(raw: unknown): string {
  if (!raw) return getTodayIstDate();
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return getTodayIstDate(new Date(ms));
  }
  const str = String(raw).trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return getTodayIstDate(parsed);
  }
  return getTodayIstDate();
}

export async function obtainGrowwAccessToken(config: GrowwStoredConfig): Promise<{
  token: string;
  freshlyGenerated: boolean;
}> {
  if (config.authMode === "access_token") {
    const tok = (config.accessToken || "").trim();
    if (!tok) throw new Error("Groww Access Token is missing.");
    return { token: tok, freshlyGenerated: false };
  }

  const todayKey = getGrowwTokenDayKeyIst();
  if (config.cachedToken && config.cachedTokenDayIst === todayKey) {
    return { token: config.cachedToken, freshlyGenerated: false };
  }

  const apiKey = (config.apiKey || "").trim();
  if (!apiKey) {
    throw new Error("Groww API Key is required.");
  }

  let bodyPayload: Record<string, string>;
  if (config.authMode === "totp") {
    const totpSecret = (config.totpSecret || "").trim();
    if (!totpSecret) throw new Error("Groww TOTP Secret is required for TOTP mode.");
    const totp = generateTotpCode(totpSecret);
    bodyPayload = {
      key_type: "totp",
      totp,
    };
  } else {
    const apiSecret = (config.apiSecret || "").trim();
    if (!apiSecret) throw new Error("Groww API Secret is required for Approval mode.");
    const timestamp = String(Math.floor(Date.now() / 1000));
    const checksum = crypto
      .createHash("sha256")
      .update(`${apiSecret}${timestamp}`, "utf8")
      .digest("hex");
    bodyPayload = {
      key_type: "approval",
      checksum,
      timestamp,
    };
  }

  const res = await fetch(`${GROWW_API_BASE}/v1/token/api/access`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-API-VERSION": "1.0",
    },
    body: JSON.stringify(bodyPayload),
    cache: "no-store",
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // non-json response
  }

  if (!res.ok) {
    const errMsg =
      (json?.error as { message?: string } | undefined)?.message ||
      (json?.message as string | undefined) ||
      text.slice(0, 200);
    throw new Error(`Groww Auth failed (${res.status}): ${errMsg}`);
  }

  const token =
    (json.token as string | undefined) ||
    ((json.payload as Record<string, unknown> | undefined)?.token as string | undefined) ||
    (json.access_token as string | undefined);

  if (!token) {
    throw new Error("Groww Auth succeeded but no access token was returned.");
  }

  return { token, freshlyGenerated: true };
}

async function growwGet<T>(path: string, accessToken: string): Promise<T> {
  const res = await fetch(`${GROWW_API_BASE}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      "X-API-VERSION": "1.0",
    },
    cache: "no-store",
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // ignore
  }

  if (!res.ok) {
    const errMsg =
      (json?.error as { message?: string } | undefined)?.message ||
      (json?.message as string | undefined) ||
      text.slice(0, 200);
    throw new Error(`Groww API ${path} failed (${res.status}): ${errMsg}`);
  }

  return json as T;
}

export async function fetchGrowwHoldings(accessToken: string): Promise<GrowwHolding[]> {
  const json = await growwGet<{
    status?: string;
    payload?:
      | Array<Record<string, unknown>>
      | { holdings?: Array<Record<string, unknown>> };
  }>("/v1/holdings/user", accessToken);

  const rawList = Array.isArray(json.payload)
    ? json.payload
    : Array.isArray(json.payload?.holdings)
      ? json.payload.holdings
      : [];

  const holdings: GrowwHolding[] = [];
  for (const row of rawList) {
    const rawSymbol = String(row.trading_symbol || row.symbol || "").trim();
    const symbol = normalizeGrowwSymbol(rawSymbol);
    if (!symbol) continue;
    const qty = Number(row.quantity || 0);
    const t1Qty = Number(row.t1_quantity || 0);
    const totalQuantity = qty + t1Qty;
    const avgPrice = Number(row.average_price || row.avg_price || 0);
    holdings.push({
      symbol,
      rawSymbol,
      isin: String(row.isin || ""),
      quantity: qty,
      t1Quantity: t1Qty,
      totalQuantity,
      averagePrice: Number.isFinite(avgPrice) ? avgPrice : 0,
    });
  }
  return holdings;
}

export async function fetchGrowwExecutedTrades(accessToken: string): Promise<GrowwExecutedTrade[]> {
  const json = await growwGet<{
    status?: string;
    payload?:
      | Array<Record<string, unknown>>
      | { orders?: Array<Record<string, unknown>>; order_list?: Array<Record<string, unknown>> };
  }>("/v1/order/list?segment=CASH&page=0&page_size=100", accessToken);

  const rawOrders = Array.isArray(json.payload)
    ? json.payload
    : Array.isArray(json.payload?.orders)
      ? json.payload.orders
      : Array.isArray(json.payload?.order_list)
        ? json.payload.order_list
        : [];

  const executed: GrowwExecutedTrade[] = [];

  for (const ord of rawOrders) {
    const segment = String(ord.segment || "CASH").toUpperCase();
    if (segment && segment !== "CASH" && segment !== "EQUITY") continue;

    const status = String(ord.order_status || ord.status || "").toUpperCase();
    const filledQty = Number(ord.filled_quantity ?? ord.traded_quantity ?? 0);
    const isExecuted =
      filledQty > 0 ||
      status === "EXECUTED" ||
      status === "COMPLETED" ||
      status === "COMPLETE" ||
      status === "FILLED";
    if (!isExecuted) continue;

    const orderId = String(ord.groww_order_id || ord.order_id || "").trim();
    const symbol = normalizeGrowwSymbol(String(ord.trading_symbol || ord.symbol || ""));
    if (!symbol) continue;

    const txTypeRaw = String(ord.transaction_type || ord.side || "").toUpperCase();
    const action: "Buy" | "Sell" = txTypeRaw === "SELL" ? "Sell" : "Buy";
    const orderDate = parseIsoOrIstDate(ord.executed_at || ord.updated_at || ord.created_at);

    // Try fetching exact trade fills for this order if we have an orderId
    let usedTradeFills = false;
    if (orderId) {
      try {
        const tRes = await growwGet<{
          payload?:
            | Array<Record<string, unknown>>
            | { trades?: Array<Record<string, unknown>>; trade_list?: Array<Record<string, unknown>> };
        }>(`/v1/order/trades/${encodeURIComponent(orderId)}?segment=CASH`, accessToken);

        const tradesList = Array.isArray(tRes.payload)
          ? tRes.payload
          : Array.isArray(tRes.payload?.trades)
            ? tRes.payload.trades
            : Array.isArray(tRes.payload?.trade_list)
              ? tRes.payload.trade_list
              : [];

        if (tradesList.length > 0) {
          usedTradeFills = true;
          for (let i = 0; i < tradesList.length; i++) {
            const tr = tradesList[i];
            const tQty = Number(tr.quantity || 0);
            const tPrice = Number(tr.trade_price || tr.price || 0);
            if (tQty <= 0 || tPrice <= 0) continue;
            const tradeId = String(tr.trade_id || tr.exchange_trade_id || `${orderId}_${i}`);
            executed.push({
              id: `groww_trade_${tradeId}`,
              orderId,
              symbol,
              action,
              shares: tQty,
              price: Number(tPrice.toFixed(2)),
              date: parseIsoOrIstDate(tr.executed_at || tr.trade_date_time || orderDate),
              notes: `Groww API · Order ${orderId.slice(-8)}`,
            });
          }
        }
      } catch {
        // Fallback to order-level filled quantity & average fill price below
      }
    }

    if (!usedTradeFills) {
      const qty = filledQty > 0 ? filledQty : Number(ord.quantity || 0);
      const price = Number(ord.average_fill_price || ord.avg_price || ord.price || 0);
      if (qty > 0 && price > 0) {
        executed.push({
          id: `groww_order_${orderId || `${symbol}_${orderDate}_${action}_${qty}`}`,
          orderId,
          symbol,
          action,
          shares: qty,
          price: Number(price.toFixed(2)),
          date: orderDate,
          notes: orderId ? `Groww API · Order ${orderId.slice(-8)}` : "Groww API",
        });
      }
    }
  }

  return executed;
}

/**
 * Deterministic fingerprint to prevent duplicating trades already entered manually or synced previously.
 */
export function transactionFingerprint(tx: Pick<PortfolioTransaction, "symbol" | "date" | "action" | "shares" | "price">): string {
  return `${tx.symbol.trim().toUpperCase()}|${tx.date}|${tx.action}|${tx.shares}|${Number(tx.price).toFixed(2)}`;
}

export function maskSecret(val?: string): string | null {
  const s = (val || "").trim();
  if (!s) return null;
  if (s.length <= 8) return "••••••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export const GROWW_CONFIG_KEY = "marketpulse:groww:config:v1";

export function getEnvGrowwConfig(): GrowwStoredConfig | null {
  const accessToken = process.env.GROWW_ACCESS_TOKEN?.trim();
  const apiKey = process.env.GROWW_API_KEY?.trim();
  const totpSecret = process.env.GROWW_TOTP_SECRET?.trim();
  const apiSecret = process.env.GROWW_API_SECRET?.trim();

  if (apiKey && totpSecret) {
    return { authMode: "totp", apiKey, totpSecret };
  }
  if (apiKey && apiSecret) {
    return { authMode: "approval", apiKey, apiSecret };
  }
  if (accessToken) {
    return { authMode: "access_token", accessToken };
  }
  return null;
}

/**
 * Returns IST Date parts (year, month, day, hour, minute, second, dayOfWeek 0=Sun..6=Sat).
 */
export function getIstParts(now = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number;
  dateStr: string;
  dateTimeStr: string;
} {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const second = ist.getUTCSeconds();
  const dayOfWeek = ist.getUTCDay();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateStr = `${year}-${pad(month)}-${pad(day)}`;
  const dateTimeStr = `${dateStr} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
  return { year, month, day, hour, minute, second, dayOfWeek, dateStr, dateTimeStr };
}

/**
 * Checks whether NSE regular cash market is currently open (Mon-Fri 09:15 - 15:30 IST).
 */
export function isNseMarketOpenIst(now = new Date()): boolean {
  const { dayOfWeek, hour, minute } = getIstParts(now);
  if (dayOfWeek === 0 || dayOfWeek === 6) return false;
  const mins = hour * 60 + minute;
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

export interface GrowwOhlcSnapshot {
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
}

export interface GrowwLiveQuote {
  symbol: string;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  dayChange: number | null;
  dayChangePct: number | null;
  volume: number | null;
  lastTradeTime: string | null;
}

export interface GrowwCandle {
  timestamp: string; // YYYY-MM-DDTHH:mm:ss (IST)
  date: string; // YYYY-MM-DD
  timeLabel: string; // HH:mm
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

function toFiniteNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Groww's /v1/live-data/ohlc and /v1/live-data/quote often return ohlc as either a JSON object
 * OR a Java-style string like "{open: 149.50,high: 150.50,low: 148.50,close: 149.50}".
 */
export function parseGrowwOhlcValue(raw: unknown): GrowwOhlcSnapshot {
  if (!raw) return { open: null, high: null, low: null, close: null };
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return {
      open: toFiniteNum(obj.open),
      high: toFiniteNum(obj.high),
      low: toFiniteNum(obj.low),
      close: toFiniteNum(obj.close),
    };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    try {
      const normalizedJson = trimmed.replace(/([,{]\s*)([a-zA-Z_][a-zA-Z0-9_]*)(\s*:)/g, '$1"$2"$3');
      const parsed = JSON.parse(normalizedJson) as Record<string, unknown>;
      return {
        open: toFiniteNum(parsed.open),
        high: toFiniteNum(parsed.high),
        low: toFiniteNum(parsed.low),
        close: toFiniteNum(parsed.close),
      };
    } catch {
      const grab = (key: string): number | null => {
        const m = trimmed.match(new RegExp(`${key}\\s*[:=]\\s*(-?\\d+(?:\\.\\d+)?)`, "i"));
        return m ? toFiniteNum(m[1]) : null;
      };
      return {
        open: grab("open"),
        high: grab("high"),
        low: grab("low"),
        close: grab("close"),
      };
    }
  }
  return { open: null, high: null, low: null, close: null };
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function buildExchangeSymbolsParam(batch: string[], exchange: "NSE" | "BSE" = "NSE"): string {
  // Keep commas literal (matching Groww cURL docs: exchange_symbols=NSE_RELIANCE,BSE_SENSEX)
  // while encoding any special characters inside individual tickers (e.g. M&M -> NSE_M%26M).
  return batch.map((s) => encodeURIComponent(`${exchange}_${s}`)).join(",");
}

function extractLtpNumber(val: unknown): number | null {
  if (typeof val === "number" || typeof val === "string") {
    const n = toFiniteNum(val);
    return n !== null && n > 0 ? n : null;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    const n = toFiniteNum(obj.ltp ?? obj.last_price ?? obj.close);
    return n !== null && n > 0 ? n : null;
  }
  return null;
}

/**
 * Batch LTP lookup via GET /v1/live-data/ltp (up to 50 NSE CASH symbols per call).
 * Uses 1 API call per 50 symbols — ideal for 1-second real-time portfolio polling.
 */
export async function fetchGrowwLiveLtp(
  symbols: string[],
  accessToken: string
): Promise<Record<string, number>> {
  const clean = Array.from(
    new Set(symbols.map((s) => normalizeGrowwSymbol(s)).filter(Boolean))
  );
  const out: Record<string, number> = {};
  if (clean.length === 0) return out;

  const fetchBatch = async (batch: string[]): Promise<Record<string, number>> => {
    const exchangeSymbols = buildExchangeSymbolsParam(batch, "NSE");
    const json = await growwGet<{
      status?: string;
      payload?: Record<string, unknown>;
    }>(
      `/v1/live-data/ltp?segment=CASH&exchange_symbols=${exchangeSymbols}`,
      accessToken
    );

    const parsed: Record<string, number> = {};
    const payload = json?.payload || {};
    for (const [key, val] of Object.entries(payload)) {
      const sym = normalizeGrowwSymbol(key.replace(/^(NSE|BSE)[_:-]/i, ""));
      const price = extractLtpNumber(val);
      if (sym && price !== null) {
        parsed[sym] = price;
      }
    }
    return parsed;
  };

  for (const batch of chunkArray(clean, 50)) {
    try {
      const res = await fetchBatch(batch);
      Object.assign(out, res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      // Re-throw auth/rate-limit errors immediately; only isolate bad symbols on 400/404/422
      if (msg.includes("(401)") || msg.includes("(403)") || msg.includes("(429)") || batch.length === 1) {
        throw err;
      }
      for (const group of chunkArray(batch, 4)) {
        const settled = await Promise.allSettled(group.map((sym) => fetchBatch([sym])));
        for (const r of settled) {
          if (r.status === "fulfilled") Object.assign(out, r.value);
        }
      }
    }
  }
  return out;
}

/**
 * Batch real-time OHLC lookup via GET /v1/live-data/ohlc (up to 50 NSE CASH symbols per call).
 */
export async function fetchGrowwLiveOhlc(
  symbols: string[],
  accessToken: string
): Promise<Record<string, GrowwOhlcSnapshot>> {
  const clean = Array.from(
    new Set(symbols.map((s) => normalizeGrowwSymbol(s)).filter(Boolean))
  );
  const out: Record<string, GrowwOhlcSnapshot> = {};
  if (clean.length === 0) return out;

  for (const batch of chunkArray(clean, 50)) {
    const exchangeSymbols = buildExchangeSymbolsParam(batch, "NSE");
    const json = await growwGet<{
      status?: string;
      payload?: Record<string, unknown>;
    }>(
      `/v1/live-data/ohlc?segment=CASH&exchange_symbols=${exchangeSymbols}`,
      accessToken
    );

    const payload = json?.payload || {};
    for (const [key, val] of Object.entries(payload)) {
      const sym = normalizeGrowwSymbol(key.replace(/^(NSE|BSE)[_:-]/i, ""));
      if (sym) {
        out[sym] = parseGrowwOhlcValue(val);
      }
    }
  }
  return out;
}

/**
 * Single-symbol full quote via GET /v1/live-data/quote (returns exact day_change & day_change_perc).
 */
export async function fetchGrowwSingleQuote(
  symbol: string,
  accessToken: string
): Promise<GrowwLiveQuote | null> {
  const sym = normalizeGrowwSymbol(symbol);
  if (!sym) return null;

  const json = await growwGet<{
    status?: string;
    payload?: Record<string, unknown>;
  }>(
    `/v1/live-data/quote?exchange=NSE&segment=CASH&trading_symbol=${encodeURIComponent(sym)}`,
    accessToken
  );

  const p = json?.payload;
  if (!p || typeof p !== "object") return null;

  const ltp = toFiniteNum(p.last_price ?? p.ltp);
  if (ltp === null || ltp <= 0) return null;

  const ohlc = parseGrowwOhlcValue(p.ohlc);
  const dayChange = toFiniteNum(p.day_change);
  const dayChangePct = toFiniteNum(p.day_change_perc);
  const prevClose =
    dayChange !== null
      ? Number((ltp - dayChange).toFixed(2))
      : ohlc.close !== null && ohlc.close > 0
        ? ohlc.close
        : null;

  let lastTradeTime: string | null = null;
  const rawTime = toFiniteNum(p.last_trade_time);
  if (rawTime !== null && rawTime > 0) {
    const ms = rawTime > 1e12 ? rawTime : rawTime * 1000;
    lastTradeTime = new Date(ms).toISOString();
  }

  return {
    symbol: sym,
    ltp,
    open: ohlc.open,
    high: ohlc.high,
    low: ohlc.low,
    prevClose,
    dayChange,
    dayChangePct,
    volume: toFiniteNum(p.volume),
    lastTradeTime,
  };
}

/**
 * Fetches live quotes for a list of NSE equity symbols using Groww Live Data APIs.
 * Uses batch LTP + batch OHLC first (2 API calls for up to 50 symbols), and optionally
 * enriches up to `enrichLimit` symbols with /v1/live-data/quote for exact day_change & volume.
 */
export async function fetchGrowwLiveQuotes(
  symbols: string[],
  accessToken: string,
  options?: { enrichQuotesLimit?: number }
): Promise<Record<string, GrowwLiveQuote>> {
  const clean = Array.from(
    new Set(symbols.map((s) => normalizeGrowwSymbol(s)).filter(Boolean))
  );
  if (clean.length === 0) return {};

  const [ltpMap, ohlcMap] = await Promise.all([
    fetchGrowwLiveLtp(clean, accessToken),
    fetchGrowwLiveOhlc(clean, accessToken).catch(() => ({} as Record<string, GrowwOhlcSnapshot>)),
  ]);

  const quotes: Record<string, GrowwLiveQuote> = {};
  for (const sym of clean) {
    const ltp = ltpMap[sym];
    if (!ltp || ltp <= 0) continue;
    const ohlc = ohlcMap[sym];
    const prevClose = ohlc?.close && ohlc.close > 0 ? ohlc.close : null;
    const dayChange =
      prevClose !== null && prevClose > 0 ? Number((ltp - prevClose).toFixed(2)) : null;
    const dayChangePct =
      prevClose !== null && prevClose > 0 && dayChange !== null
        ? Number(((dayChange / prevClose) * 100).toFixed(2))
        : null;

    quotes[sym] = {
      symbol: sym,
      ltp,
      open: ohlc?.open ?? null,
      high: ohlc?.high ?? null,
      low: ohlc?.low ?? null,
      prevClose,
      dayChange,
      dayChangePct,
      volume: null,
      lastTradeTime: null,
    };
  }

  // Enrich up to N symbols with full /v1/live-data/quote for exact exchange day_change_perc & volume
  // Keeping concurrency small (4) respects Groww's 10 req/sec live-data rate limit.
  const enrichLimit = options?.enrichQuotesLimit ?? 12;
  const toEnrich = clean.slice(0, enrichLimit);
  for (const group of chunkArray(toEnrich, 4)) {
    const settled = await Promise.allSettled(
      group.map((sym) => fetchGrowwSingleQuote(sym, accessToken))
    );
    for (const res of settled) {
      if (res.status === "fulfilled" && res.value) {
        quotes[res.value.symbol] = res.value;
      }
    }
  }

  return quotes;
}

function normalizeCandleTimestampIst(rawTs: unknown): {
  timestamp: string;
  date: string;
  timeLabel: string;
} | null {
  if (typeof rawTs === "number" && Number.isFinite(rawTs)) {
    const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
    const p = getIstParts(new Date(ms));
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      timestamp: `${p.dateStr}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`,
      date: p.dateStr,
      timeLabel: `${pad(p.hour)}:${pad(p.minute)}`,
    };
  }
  if (typeof rawTs === "string") {
    const trimmed = rawTs.trim();
    const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})(?::(\d{2}))?/);
    if (m) {
      const date = m[1];
      const hm = m[2];
      const sec = m[3] || "00";
      return {
        timestamp: `${date}T${hm}:${sec}`,
        date,
        timeLabel: hm,
      };
    }
  }
  return null;
}

function parseGrowwCandlesArray(rawCandles: unknown): GrowwCandle[] {
  if (!Array.isArray(rawCandles)) return [];
  const out: GrowwCandle[] = [];
  for (const row of rawCandles) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const ts = normalizeCandleTimestampIst(row[0]);
    const open = toFiniteNum(row[1]);
    const high = toFiniteNum(row[2]);
    const low = toFiniteNum(row[3]);
    const close = toFiniteNum(row[4]);
    const volume = row.length >= 6 ? toFiniteNum(row[5]) : null;
    if (!ts || open === null || high === null || low === null || close === null) continue;
    out.push({
      timestamp: ts.timestamp,
      date: ts.date,
      timeLabel: ts.timeLabel,
      open,
      high,
      low,
      close,
      volume,
    });
  }
  return out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * Fetches intraday candles for an NSE equity symbol from Groww's Historical Candle Data API
 * (/v1/historical/candles, with fallback to /v1/historical/candle/range).
 * Looks back `lookbackDays` calendar days and returns the latest trading session's candles
 * so the 1D graph still works cleanly after market close or on weekends/holidays.
 */
export async function fetchGrowwLatestSessionCandles(
  symbol: string,
  accessToken: string,
  intervalMinutes = 5,
  lookbackDays = 5
): Promise<{ sessionDate: string | null; candles: GrowwCandle[] }> {
  const sym = normalizeGrowwSymbol(symbol);
  if (!sym) return { sessionDate: null, candles: [] };

  const now = new Date();
  const endParts = getIstParts(now);
  const startDateObj = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);
  const startParts = getIstParts(startDateObj);

  const startTime = `${startParts.dateStr} 09:00:00`;
  const endTime = endParts.dateTimeStr;
  const candleInterval = `${intervalMinutes}minute`;

  let candles: GrowwCandle[] = [];

  try {
    const qs = new URLSearchParams({
      exchange: "NSE",
      segment: "CASH",
      groww_symbol: `NSE-${sym}`,
      start_time: startTime,
      end_time: endTime,
      candle_interval: candleInterval,
    });
    const json = await growwGet<{
      status?: string;
      payload?: { candles?: unknown[] };
    }>(`/v1/historical/candles?${qs.toString()}`, accessToken);
    candles = parseGrowwCandlesArray(json?.payload?.candles);
  } catch {
    // Fallback to legacy /v1/historical/candle/range endpoint
    try {
      const qs = new URLSearchParams({
        exchange: "NSE",
        segment: "CASH",
        trading_symbol: sym,
        start_time: startTime,
        end_time: endTime,
        interval_in_minutes: String(intervalMinutes),
      });
      const json = await growwGet<{
        status?: string;
        payload?: { candles?: unknown[] };
      }>(`/v1/historical/candle/range?${qs.toString()}`, accessToken);
      candles = parseGrowwCandlesArray(json?.payload?.candles);
    } catch {
      candles = [];
    }
  }

  if (candles.length === 0) {
    return { sessionDate: null, candles: [] };
  }

  const latestDate = candles[candles.length - 1].date;
  const sessionCandles = candles.filter((c) => c.date === latestDate);
  return { sessionDate: latestDate, candles: sessionCandles };
}


