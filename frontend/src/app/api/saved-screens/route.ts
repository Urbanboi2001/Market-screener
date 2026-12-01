import { NextRequest, NextResponse } from "next/server";
import { readStoreKey, writeStoreKey } from "@/lib/cloudStore";

export const dynamic = "force-dynamic";

const SCREENS_KEY = "marketpulse:saved_screens:v1";

export interface StoredSavedScreen {
  id: string;
  name: string;
  filters: Record<string, unknown>;
  sortBy: string;
  sortDir: "asc" | "desc";
  groupByIndustry?: boolean;
  groupSortBy?: "avg_rs" | "count";
  savedAt: string;
}

export async function GET() {
  const { storage, value } = await readStoreKey<StoredSavedScreen[]>(SCREENS_KEY, []);
  return NextResponse.json({
    storage,
    screens: Array.isArray(value) ? value : [],
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // Support bulk migration from localStorage on first cloud sync
    if (Array.isArray(body?.screens)) {
      const incoming = body.screens as StoredSavedScreen[];
      const { value: existing } = await readStoreKey<StoredSavedScreen[]>(SCREENS_KEY, []);
      const existingList = Array.isArray(existing) ? existing : [];
      const byLowerName = new Map(existingList.map((s) => [s.name.toLowerCase(), s]));
      for (const sc of incoming) {
        if (sc && typeof sc.name === "string" && sc.name.trim()) {
          const key = sc.name.trim().toLowerCase();
          if (!byLowerName.has(key)) {
            byLowerName.set(key, sc);
          }
        }
      }
      const merged = Array.from(byLowerName.values());
      const { storage, ok } = await writeStoreKey(SCREENS_KEY, merged);
      return NextResponse.json({ storage, ok, screens: merged });
    }

    const name = String(body?.name || "").trim();
    if (!name) {
      return NextResponse.json({ error: "Screen name is required" }, { status: 400 });
    }

    const { value: existing } = await readStoreKey<StoredSavedScreen[]>(SCREENS_KEY, []);
    const list = Array.isArray(existing) ? existing : [];

    const existingIdx = list.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    const id = existingIdx >= 0 ? list[existingIdx].id : String(body?.id || `scr_${Date.now()}`);
    const entry: StoredSavedScreen = {
      id,
      name,
      filters: (body?.filters && typeof body.filters === "object" ? body.filters : {}) as Record<string, unknown>,
      sortBy: String(body?.sortBy || "rs_rating"),
      sortDir: body?.sortDir === "asc" ? "asc" : "desc",
      groupByIndustry: body?.groupByIndustry !== undefined ? Boolean(body.groupByIndustry) : true,
      groupSortBy: body?.groupSortBy === "count" ? "count" : "avg_rs",
      savedAt: new Date().toISOString(),
    };

    const next = existingIdx >= 0 ? list.map((s, i) => (i === existingIdx ? entry : s)) : [entry, ...list];
    const { storage, ok } = await writeStoreKey(SCREENS_KEY, next);
    return NextResponse.json({ storage, ok, screen: entry, screens: next });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save screen" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing screen id" }, { status: 400 });
  }
  const { value: existing } = await readStoreKey<StoredSavedScreen[]>(SCREENS_KEY, []);
  const list = Array.isArray(existing) ? existing : [];
  const next = list.filter((s) => s.id !== id);
  const { storage, ok } = await writeStoreKey(SCREENS_KEY, next);
  return NextResponse.json({ storage, ok, screens: next });
}

