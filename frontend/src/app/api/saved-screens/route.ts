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
  scanMode?: "live" | "backtest";
  histStartDate?: string;
  histEndDate?: string;
  histSortBy?: string;
  histSortDir?: "asc" | "desc";
  savedAt: string;
}

function sanitizeScreens(raw: unknown): StoredSavedScreen[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredSavedScreen[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<StoredSavedScreen>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) continue;
    out.push({
      id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `scr_${out.length}_${Date.now()}`,
      name,
      filters: obj.filters && typeof obj.filters === "object" ? (obj.filters as Record<string, unknown>) : {},
      sortBy: typeof obj.sortBy === "string" && obj.sortBy ? obj.sortBy : "rs_rating",
      sortDir: obj.sortDir === "asc" ? "asc" : "desc",
      groupByIndustry: obj.groupByIndustry !== undefined ? Boolean(obj.groupByIndustry) : true,
      groupSortBy: obj.groupSortBy === "count" ? "count" : "avg_rs",
      ...(obj.scanMode === "backtest" || obj.scanMode === "live" ? { scanMode: obj.scanMode } : {}),
      ...(typeof obj.histStartDate === "string" && obj.histStartDate ? { histStartDate: obj.histStartDate } : {}),
      ...(typeof obj.histEndDate === "string" && obj.histEndDate ? { histEndDate: obj.histEndDate } : {}),
      ...(typeof obj.histSortBy === "string" && obj.histSortBy ? { histSortBy: obj.histSortBy } : {}),
      ...(obj.histSortDir === "asc" || obj.histSortDir === "desc" ? { histSortDir: obj.histSortDir } : {}),
      savedAt: typeof obj.savedAt === "string" && obj.savedAt ? obj.savedAt : new Date().toISOString(),
    });
  }
  return out;
}

export async function GET() {
  const { storage, value } = await readStoreKey<StoredSavedScreen[]>(SCREENS_KEY, []);
  return NextResponse.json({
    storage,
    screens: sanitizeScreens(value),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // Support bulk migration/merge from localStorage on cloud sync
    if (Array.isArray(body?.screens)) {
      const incoming = sanitizeScreens(body.screens);
      const { value: existing } = await readStoreKey<StoredSavedScreen[]>(SCREENS_KEY, []);
      const existingList = sanitizeScreens(existing);
      const byLowerName = new Map(existingList.map((s) => [s.name.toLowerCase(), s]));
      for (const sc of incoming) {
        const key = sc.name.toLowerCase();
        if (!byLowerName.has(key)) {
          byLowerName.set(key, sc);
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
    const list = sanitizeScreens(existing);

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
      ...(body?.scanMode === "backtest" || body?.scanMode === "live" ? { scanMode: body.scanMode } : {}),
      ...(typeof body?.histStartDate === "string" && body.histStartDate ? { histStartDate: body.histStartDate } : {}),
      ...(typeof body?.histEndDate === "string" && body.histEndDate ? { histEndDate: body.histEndDate } : {}),
      ...(typeof body?.histSortBy === "string" && body.histSortBy ? { histSortBy: body.histSortBy } : {}),
      ...(body?.histSortDir === "asc" || body?.histSortDir === "desc" ? { histSortDir: body.histSortDir } : {}),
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
  const list = sanitizeScreens(existing);
  const next = list.filter((s) => s.id !== id);
  const { storage, ok } = await writeStoreKey(SCREENS_KEY, next);
  return NextResponse.json({ storage, ok, screens: next });
}

