import { NextRequest, NextResponse } from "next/server";
import { readStoreKey, writeStoreKey } from "@/lib/cloudStore";
import {
  DEFAULT_RISK_SETTINGS,
  INITIAL_PORTFOLIO_DATA,
  type PortfolioData,
  type PortfolioTransaction,
} from "@/lib/portfolio";
import {
  fetchGrowwExecutedTrades,
  fetchGrowwHoldings,
  fetchGrowwLiveLtp,
  getEnvGrowwConfig,
  getGrowwTokenDayKeyIst,
  getTodayIstDate,
  GROWW_CONFIG_KEY,
  maskSecret,
  obtainGrowwAccessToken,
  transactionFingerprint,
  type GrowwAuthMode,
  type GrowwStoredConfig,
} from "@/lib/groww";
import { clearGrowwMemTokenCache } from "@/lib/growwSession";

export const dynamic = "force-dynamic";

const PORTFOLIO_KEY = "marketpulse:portfolio:v1";

function normalizePortfolio(raw: unknown): PortfolioData {
  if (!raw || typeof raw !== "object") return INITIAL_PORTFOLIO_DATA;
  const obj = raw as Partial<PortfolioData>;
  return {
    transactions: Array.isArray(obj.transactions) ? obj.transactions : INITIAL_PORTFOLIO_DATA.transactions,
    manualPrices:
      obj.manualPrices && typeof obj.manualPrices === "object"
        ? obj.manualPrices
        : INITIAL_PORTFOLIO_DATA.manualPrices,
    riskSettings: {
      ...DEFAULT_RISK_SETTINGS,
      ...(obj.riskSettings && typeof obj.riskSettings === "object" ? obj.riskSettings : {}),
    },
  };
}

export async function GET() {
  const envCfg = getEnvGrowwConfig();
  const { storage, value: savedCfg } = await readStoreKey<GrowwStoredConfig | null>(
    GROWW_CONFIG_KEY,
    null
  );

  const active = savedCfg || envCfg;
  const source = savedCfg ? "saved" : envCfg ? "env" : "none";

  return NextResponse.json({
    storage,
    configured: Boolean(active),
    source,
    authMode: active?.authMode ?? null,
    maskedKey: active
      ? maskSecret(active.authMode === "access_token" ? active.accessToken : active.apiKey)
      : null,
    lastSyncedAt: savedCfg?.lastSyncedAt ?? null,
    lastSummary: savedCfg?.lastSummary ?? null,
  });
}

export async function DELETE() {
  const { storage, ok } = await writeStoreKey<GrowwStoredConfig | null>(GROWW_CONFIG_KEY, null);
  clearGrowwMemTokenCache();
  return NextResponse.json({ storage, ok, disconnected: true });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body?.action || "sync");

    const envCfg = getEnvGrowwConfig();
    const { value: savedCfg } = await readStoreKey<GrowwStoredConfig | null>(
      GROWW_CONFIG_KEY,
      null
    );

    // Build effective config from incoming credentials (if provided) or stored/env credentials
    const incomingAuthMode = body?.authMode as GrowwAuthMode | undefined;
    let effectiveCfg: GrowwStoredConfig | null = null;

    if (
      incomingAuthMode &&
      (body?.accessToken?.trim() || body?.apiKey?.trim())
    ) {
      effectiveCfg = {
        authMode: incomingAuthMode,
        apiKey: body?.apiKey?.trim() || savedCfg?.apiKey,
        totpSecret: body?.totpSecret?.trim() || savedCfg?.totpSecret,
        apiSecret: body?.apiSecret?.trim() || savedCfg?.apiSecret,
        accessToken: body?.accessToken?.trim() || savedCfg?.accessToken,
        lastSyncedAt: savedCfg?.lastSyncedAt,
        lastSummary: savedCfg?.lastSummary,
      };
    } else {
      effectiveCfg = savedCfg || envCfg;
    }

    if (!effectiveCfg) {
      return NextResponse.json(
        {
          error:
            "Groww API credentials not configured. Enter your Groww Access Token or API Key + TOTP Secret to connect.",
        },
        { status: 400 }
      );
    }

    // Obtain/validate access token from Groww
    const { token, freshlyGenerated } = await obtainGrowwAccessToken(effectiveCfg);
    if (freshlyGenerated) {
      effectiveCfg = {
        ...effectiveCfg,
        cachedToken: token,
        cachedTokenDayIst: getGrowwTokenDayKeyIst(),
      };
    }

    if (action === "save_config") {
      // Quick verification call: check Live Data LTP first (and optionally holdings count)
      let holdingsCount = 0;
      let liveVerified = false;
      try {
        const ltp = await fetchGrowwLiveLtp(["RELIANCE"], token);
        liveVerified = Boolean(ltp.RELIANCE && ltp.RELIANCE > 0);
      } catch {
        // ignore if live LTP failed, try holdings below
      }
      try {
        const holdings = await fetchGrowwHoldings(token);
        holdingsCount = holdings.length;
      } catch (err) {
        if (!liveVerified) throw err;
      }

      effectiveCfg.lastSummary = liveVerified
        ? `Connected for Live Prices (${holdingsCount} Groww holdings)`
        : `Connected (${holdingsCount} Groww demat holdings found)`;
      const { storage, ok } = await writeStoreKey(GROWW_CONFIG_KEY, effectiveCfg);
      clearGrowwMemTokenCache();
      return NextResponse.json({
        ok: true,
        storage,
        saved: ok,
        liveVerified,
        holdingsCount,
        authMode: effectiveCfg.authMode,
        maskedKey: maskSecret(
          effectiveCfg.authMode === "access_token"
            ? effectiveCfg.accessToken
            : effectiveCfg.apiKey
        ),
      });
    }

    // Default action: "sync" — fetch Executed Orders + Demat Holdings and merge into portfolio
    const syncOrders = body?.syncOrders !== false;
    const reconcileHoldings = body?.reconcileHoldings !== false;
    const replaceWithGrowwHoldings = body?.replaceWithGrowwHoldings === true;
    const saveCredentials = body?.saveCredentials === true;

    const [executedTrades, growwHoldings] = await Promise.all([
      syncOrders ? fetchGrowwExecutedTrades(token) : Promise.resolve([]),
      reconcileHoldings || replaceWithGrowwHoldings
        ? fetchGrowwHoldings(token)
        : Promise.resolve([]),
    ]);

    const { value: existingPort } = await readStoreKey<PortfolioData | null>(PORTFOLIO_KEY, null);
    const current = existingPort
      ? normalizePortfolio(existingPort)
      : normalizePortfolio(INITIAL_PORTFOLIO_DATA);

    let nextTransactions: PortfolioTransaction[] = replaceWithGrowwHoldings
      ? []
      : [...current.transactions];
    const nextManualPrices: Record<string, number> = { ...current.manualPrices };

    const seenIds = new Set(nextTransactions.map((t) => t.id));
    const seenFingerprints = new Set(nextTransactions.map((t) => transactionFingerprint(t)));

    let addedOrdersCount = 0;
    let skippedDuplicatesCount = 0;
    let addedHoldingsCount = 0;

    // 1. Merge executed Buy/Sell orders from Groww
    for (const tr of executedTrades) {
      const candidate: PortfolioTransaction = {
        id: tr.id,
        symbol: tr.symbol,
        name: tr.symbol,
        date: tr.date,
        action: tr.action,
        shares: tr.shares,
        price: tr.price,
        notes: tr.notes,
      };
      const fp = transactionFingerprint(candidate);
      if (seenIds.has(candidate.id) || seenFingerprints.has(fp)) {
        skippedDuplicatesCount += 1;
        continue;
      }
      seenIds.add(candidate.id);
      seenFingerprints.add(fp);
      nextTransactions.push(candidate);
      if (!nextManualPrices[tr.symbol]) nextManualPrices[tr.symbol] = tr.price;
      addedOrdersCount += 1;
    }

    // 2. Reconcile Groww Demat Holdings (adds missing held stocks, or replaces entire ledger if requested)
    if (reconcileHoldings || replaceWithGrowwHoldings) {
      // Compute net shares currently held per symbol in our ledger
      const netSharesBySymbol = new Map<string, number>();
      for (const tx of nextTransactions) {
        const sym = tx.symbol.trim().toUpperCase();
        const prev = netSharesBySymbol.get(sym) || 0;
        netSharesBySymbol.set(sym, tx.action === "Buy" ? prev + tx.shares : prev - tx.shares);
      }

      const todayIst = getTodayIstDate();
      for (const h of growwHoldings) {
        if (h.totalQuantity <= 0 || h.averagePrice <= 0) continue;
        const alreadyInLedger = netSharesBySymbol.has(h.symbol);

        if (replaceWithGrowwHoldings || !alreadyInLedger) {
          const holdingTx: PortfolioTransaction = {
            id: `groww_holding_${h.symbol}`,
            symbol: h.symbol,
            name: h.symbol,
            date: todayIst,
            action: "Buy",
            shares: h.totalQuantity,
            price: Number(h.averagePrice.toFixed(2)),
            notes: "Synced from Groww Demat Holdings",
          };
          if (!seenIds.has(holdingTx.id)) {
            seenIds.add(holdingTx.id);
            nextTransactions.push(holdingTx);
            if (!nextManualPrices[h.symbol]) {
              nextManualPrices[h.symbol] = Number(h.averagePrice.toFixed(2));
            }
            addedHoldingsCount += 1;
          }
        }
      }
    }

    const nextPortfolio: PortfolioData = {
      ...current,
      transactions: nextTransactions,
      manualPrices: nextManualPrices,
    };

    const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, nextPortfolio);

    const summaryText = `Synced ${addedOrdersCount} Buy/Sell order${addedOrdersCount === 1 ? "" : "s"} & ${addedHoldingsCount} new holding${addedHoldingsCount === 1 ? "" : "s"} (${growwHoldings.length} Groww holdings found, ${skippedDuplicatesCount} duplicates skipped)`;

    if (saveCredentials || savedCfg) {
      await writeStoreKey(GROWW_CONFIG_KEY, {
        ...effectiveCfg,
        lastSyncedAt: new Date().toISOString(),
        lastSummary: summaryText,
      });
    }

    return NextResponse.json({
      ok: true,
      storage,
      persisted: ok,
      summary: summaryText,
      stats: {
        executedOrdersFound: executedTrades.length,
        addedOrdersCount,
        skippedDuplicatesCount,
        growwHoldingsFound: growwHoldings.length,
        addedHoldingsCount,
      },
      growwHoldings,
      portfolio: nextPortfolio,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Groww sync failed" },
      { status: 500 }
    );
  }
}

