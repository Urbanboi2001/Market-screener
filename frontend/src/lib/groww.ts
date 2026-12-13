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

