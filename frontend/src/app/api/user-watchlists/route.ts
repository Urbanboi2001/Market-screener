import { NextRequest, NextResponse } from "next/server";
import { readStoreKey, writeStoreKey } from "@/lib/cloudStore";

export const dynamic = "force-dynamic";

const WATCHLISTS_KEY = "marketpulse:watchlists:v1";

export interface StoredWatchlist {
  id: number;
  name: string;
  created_at: string;
  symbols: string[];
}

function defaultWatchlists(): StoredWatchlist[] {
  return [{ id: 1, name: "Focus Leaders", created_at: new Date().toISOString(), symbols: [] }];
}

export async function GET() {
  const { storage, value } = await readStoreKey<StoredWatchlist[]>(WATCHLISTS_KEY, []);
  const lists = Array.isArray(value) && value.length > 0 ? value : defaultWatchlists();
  return NextResponse.json({ storage, watchlists: lists });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { value: existing } = await readStoreKey<StoredWatchlist[]>(WATCHLISTS_KEY, []);
    const lists = Array.isArray(existing) && existing.length > 0 ? [...existing] : defaultWatchlists();

    const action = String(body?.action || "");

    if (action === "create_list") {
      const name = String(body?.name || "").trim();
      if (!name) return NextResponse.json({ error: "Name required" }, { status: 400 });
      const nextId = lists.reduce((m, w) => Math.max(m, w.id), 0) + 1;
      const created: StoredWatchlist = {
        id: nextId,
        name,
        created_at: new Date().toISOString(),
        symbols: [],
      };
      lists.push(created);
      const { storage, ok } = await writeStoreKey(WATCHLISTS_KEY, lists);
      return NextResponse.json({ storage, ok, created, watchlists: lists });
    }

    if (action === "add_symbol") {
      const watchlistId = Number(body?.watchlistId || 1);
      const sym = String(body?.symbol || "").trim().toUpperCase();
      if (!sym) return NextResponse.json({ error: "Symbol required" }, { status: 400 });
      const target = lists.find((w) => w.id === watchlistId) || lists[0];
      if (target && !target.symbols.includes(sym)) {
        target.symbols.push(sym);
      }
      const { storage, ok } = await writeStoreKey(WATCHLISTS_KEY, lists);
      return NextResponse.json({ storage, ok, symbol: sym, watchlists: lists });
    }

    if (action === "remove_symbol") {
      const watchlistId = Number(body?.watchlistId || 1);
      const sym = String(body?.symbol || "").trim().toUpperCase();
      for (const wl of lists) {
        if (wl.id === watchlistId || watchlistId === 1) {
          wl.symbols = wl.symbols.filter((s) => s !== sym);
        }
      }
      const { storage, ok } = await writeStoreKey(WATCHLISTS_KEY, lists);
      return NextResponse.json({ storage, ok, symbol: sym, watchlists: lists });
    }

    if (action === "delete_list") {
      const id = Number(body?.id);
      const next = lists.filter((w) => w.id !== id);
      const finalLists = next.length > 0 ? next : defaultWatchlists();
      const { storage, ok } = await writeStoreKey(WATCHLISTS_KEY, finalLists);
      return NextResponse.json({ storage, ok, watchlists: finalLists });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update watchlists" },
      { status: 500 }
    );
  }
}

