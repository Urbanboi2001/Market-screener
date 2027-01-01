import { NextRequest, NextResponse } from "next/server";
import { readStoreKey, writeStoreKey } from "@/lib/cloudStore";
import {
  DEFAULT_RISK_SETTINGS,
  INITIAL_PORTFOLIO_DATA,
  resolveCostSettings,
  sanitizeCostValue,
  type PortfolioData,
  type PortfolioTransaction,
} from "@/lib/portfolio";

export const dynamic = "force-dynamic";

const PORTFOLIO_KEY = "marketpulse:portfolio:v1";

function parseManualCostInput(raw: unknown): { valid: boolean; value: number | undefined } {
  if (raw === undefined || raw === null || raw === "") {
    return { valid: true, value: undefined };
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    return { valid: false, value: undefined };
  }
  return { valid: true, value: Number(n.toFixed(2)) };
}

function normalizePortfolio(raw: unknown): PortfolioData {
  if (!raw || typeof raw !== "object") {
    return INITIAL_PORTFOLIO_DATA;
  }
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
    costSettings: resolveCostSettings(
      obj.costSettings && typeof obj.costSettings === "object" ? obj.costSettings : undefined
    ),
  };
}

export async function GET() {
  const { storage, value } = await readStoreKey<PortfolioData | null>(PORTFOLIO_KEY, null);
  const portfolio = value ? normalizePortfolio(value) : INITIAL_PORTFOLIO_DATA;
  return NextResponse.json({
    storage,
    seeded: value === null,
    portfolio,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { value: existing } = await readStoreKey<PortfolioData | null>(PORTFOLIO_KEY, null);
    const current = existing ? normalizePortfolio(existing) : normalizePortfolio(INITIAL_PORTFOLIO_DATA);

    const action = String(body?.action || "replace");

    if (action === "add_transaction") {
      const symbol = String(body?.symbol || "").trim().toUpperCase();
      const name = String(body?.name || symbol).trim();
      const txAction = body?.txAction === "Sell" ? "Sell" : "Buy";
      const shares = Number(body?.shares);
      const price = Number(body?.price);
      const date = String(body?.date || new Date().toISOString().slice(0, 10));
      const notes = body?.notes ? String(body.notes).trim() : undefined;
      const commParsed = parseManualCostInput(body?.commission);
      const slipParsed = parseManualCostInput(body?.slippage);

      if (!symbol || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(price) || price <= 0) {
        return NextResponse.json({ error: "Valid symbol, shares (>0), and price (>0) are required" }, { status: 400 });
      }
      if (!commParsed.valid) {
        return NextResponse.json({ error: "Commission must be a non-negative number" }, { status: 400 });
      }
      if (!slipParsed.valid) {
        return NextResponse.json({ error: "Slippage must be a non-negative number" }, { status: 400 });
      }

      const newTx: PortfolioTransaction = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        symbol,
        name,
        date,
        action: txAction,
        shares,
        price,
        ...(commParsed.value !== undefined ? { commission: commParsed.value } : {}),
        ...(slipParsed.value !== undefined ? { slippage: slipParsed.value } : {}),
        ...(notes ? { notes } : {}),
      };

      const next: PortfolioData = {
        ...current,
        transactions: [...current.transactions, newTx],
        manualPrices: {
          ...current.manualPrices,
          [symbol]: current.manualPrices[symbol] || price,
        },
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, transaction: newTx, portfolio: next });
    }

    if (action === "update_transaction") {
      const id = String(body?.id || "");
      const idx = current.transactions.findIndex((t) => t.id === id);
      if (!id || idx < 0) {
        return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
      }
      const existingTx = current.transactions[idx];
      const symbol = String(body?.symbol ?? existingTx.symbol).trim().toUpperCase();
      const name = String(body?.name ?? existingTx.name ?? symbol).trim();
      const txAction = (body?.txAction ?? existingTx.action) === "Sell" ? "Sell" : "Buy";
      const shares = Number(body?.shares ?? existingTx.shares);
      const price = Number(body?.price ?? existingTx.price);
      const date = String(body?.date ?? existingTx.date);
      const notes =
        body?.notes !== undefined
          ? String(body.notes || "").trim() || undefined
          : existingTx.notes;
      const commParsed =
        body?.commission !== undefined
          ? parseManualCostInput(body.commission)
          : { valid: true, value: existingTx.commission };
      const slipParsed =
        body?.slippage !== undefined
          ? parseManualCostInput(body.slippage)
          : { valid: true, value: existingTx.slippage };

      if (!symbol || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(price) || price <= 0) {
        return NextResponse.json({ error: "Valid symbol, shares (>0), and price (>0) are required" }, { status: 400 });
      }
      if (!commParsed.valid) {
        return NextResponse.json({ error: "Commission must be a non-negative number" }, { status: 400 });
      }
      if (!slipParsed.valid) {
        return NextResponse.json({ error: "Slippage must be a non-negative number" }, { status: 400 });
      }

      const updatedTx: PortfolioTransaction = {
        id: existingTx.id,
        symbol,
        name,
        date,
        action: txAction,
        shares,
        price,
        ...(commParsed.value !== undefined ? { commission: commParsed.value } : {}),
        ...(slipParsed.value !== undefined ? { slippage: slipParsed.value } : {}),
        ...(notes ? { notes } : {}),
      };

      const nextTransactions = [...current.transactions];
      nextTransactions[idx] = updatedTx;
      const next: PortfolioData = {
        ...current,
        transactions: nextTransactions,
        manualPrices: {
          ...current.manualPrices,
          [symbol]: current.manualPrices[symbol] || price,
        },
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, transaction: updatedTx, portfolio: next });
    }

    if (action === "delete_transaction") {
      const id = String(body?.id || "");
      const next: PortfolioData = {
        ...current,
        transactions: current.transactions.filter((t) => t.id !== id),
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, portfolio: next });
    }

    if (action === "update_risk_settings") {
      const next: PortfolioData = {
        ...current,
        riskSettings: {
          ...current.riskSettings,
          ...(body?.riskSettings || {}),
        },
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, portfolio: next });
    }

    if (action === "update_cost_settings") {
      const next: PortfolioData = {
        ...current,
        costSettings: resolveCostSettings({
          ...resolveCostSettings(current.costSettings),
          ...(body?.costSettings && typeof body.costSettings === "object" ? body.costSettings : {}),
        }),
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, portfolio: next });
    }

    if (action === "update_manual_price") {
      const symbol = String(body?.symbol || "").trim().toUpperCase();
      const price = Number(body?.price);
      if (!symbol || !Number.isFinite(price) || price <= 0) {
        return NextResponse.json({ error: "Valid symbol and price required" }, { status: 400 });
      }
      const next: PortfolioData = {
        ...current,
        manualPrices: { ...current.manualPrices, [symbol]: price },
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, portfolio: next });
    }

    if (action === "import_transactions" && Array.isArray(body?.transactions)) {
      const incoming = body.transactions as PortfolioTransaction[];
      const replaceExisting = body?.replaceExisting === true;
      const nextTransactions = replaceExisting ? [] : [...current.transactions];
      const nextManualPrices = replaceExisting ? {} : { ...current.manualPrices };
      const seenIds = new Set(nextTransactions.map((t) => t.id));
      const seenFp = new Set(
        nextTransactions.map(
          (t) =>
            `${t.symbol.trim().toUpperCase()}|${t.date}|${t.action}|${t.shares}|${Number(t.price).toFixed(2)}`
        )
      );

      let added = 0;
      let skipped = 0;
      for (const rawTx of incoming) {
        const symbol = String(rawTx?.symbol || "").trim().toUpperCase();
        const shares = Number(rawTx?.shares);
        const price = Number(rawTx?.price);
        if (!symbol || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(price) || price <= 0) {
          skipped++;
          continue;
        }
        const txAction = rawTx.action === "Sell" ? "Sell" : "Buy";
        const date = String(rawTx.date || new Date().toISOString().slice(0, 10));
        const id = String(rawTx.id || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
        const fp = `${symbol}|${date}|${txAction}|${shares}|${price.toFixed(2)}`;
        // Also match same symbol+date+action+shares within 1% price tolerance (handles minor paise rounding between manual & Groww value/qty)
        const nearDuplicate = nextTransactions.some(
          (t) =>
            t.symbol.trim().toUpperCase() === symbol &&
            t.date === date &&
            t.action === txAction &&
            Math.abs(t.shares - shares) < 0.001 &&
            Math.abs(t.price - price) / Math.max(price, 1) < 0.01
        );
        if (seenIds.has(id) || seenFp.has(fp) || nearDuplicate) {
          skipped++;
          continue;
        }
        seenIds.add(id);
        seenFp.add(fp);
        const commission = sanitizeCostValue(rawTx.commission);
        const slippage = sanitizeCostValue(rawTx.slippage);
        nextTransactions.push({
          id,
          symbol,
          name: String(rawTx.name || symbol).trim(),
          date,
          action: txAction,
          shares,
          price: Number(price.toFixed(2)),
          ...(commission > 0 ? { commission } : {}),
          ...(slippage > 0 ? { slippage } : {}),
          ...(rawTx.notes ? { notes: String(rawTx.notes).trim() } : {}),
        });
        if (!nextManualPrices[symbol]) nextManualPrices[symbol] = Number(price.toFixed(2));
        added++;
      }

      const next: PortfolioData = {
        ...current,
        transactions: nextTransactions,
        manualPrices: nextManualPrices,
      };
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, added, skipped, portfolio: next });
    }

    if (action === "reset_seed") {
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, INITIAL_PORTFOLIO_DATA);
      return NextResponse.json({ storage, ok, portfolio: INITIAL_PORTFOLIO_DATA });
    }

    if (action === "replace" && body?.portfolio) {
      const next = normalizePortfolio(body.portfolio);
      const { storage, ok } = await writeStoreKey(PORTFOLIO_KEY, next);
      return NextResponse.json({ storage, ok, portfolio: next });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update portfolio" },
      { status: 500 }
    );
  }
}

