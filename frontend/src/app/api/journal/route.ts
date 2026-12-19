import { NextRequest, NextResponse } from "next/server";
import { deleteStoreKey, readStoreKey, writeStoreKey } from "@/lib/cloudStore";
import {
  EMPTY_JOURNAL_DATA,
  type JournalScreenshotMeta,
  type JournalStoreData,
  type ScreenshotKind,
  type TradeJournalEntry,
} from "@/lib/journal";

export const dynamic = "force-dynamic";

const JOURNAL_KEY = "marketpulse:journal:v1";
const JOURNAL_IMG_PREFIX = "marketpulse:journal:img:";
const MAX_IMAGE_DATA_URL_LEN = 450_000; // ~330 KB decoded; keeps Upstash Redis fast & well below 1 MB

function normalizeJournal(raw: unknown): JournalStoreData {
  if (!raw || typeof raw !== "object") {
    return { entries: {} };
  }
  const obj = raw as Partial<JournalStoreData>;
  if (!obj.entries || typeof obj.entries !== "object") {
    return { entries: {} };
  }
  return { entries: obj.entries };
}

function defaultEntry(tradeKey: string, symbol: string): TradeJournalEntry {
  return {
    tradeKey,
    symbol: symbol.trim().toUpperCase(),
    tags: [],
    entryNotes: "",
    exitNotes: "",
    lessons: "",
    screenshots: [],
    updatedAt: new Date().toISOString(),
  };
}

export async function GET() {
  const { storage, value } = await readStoreKey<JournalStoreData | null>(JOURNAL_KEY, null);
  const journal = value ? normalizeJournal(value) : EMPTY_JOURNAL_DATA;
  return NextResponse.json({
    storage,
    journal,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { value: existing } = await readStoreKey<JournalStoreData | null>(JOURNAL_KEY, null);
    const current = existing ? normalizeJournal(existing) : { entries: {} };

    const action = String(body?.action || "");

    if (action === "upsert_entry") {
      const tradeKey = String(body?.tradeKey || "").trim();
      const symbol = String(body?.symbol || "").trim().toUpperCase();
      if (!tradeKey || !symbol) {
        return NextResponse.json({ error: "tradeKey and symbol are required" }, { status: 400 });
      }

      const prev = current.entries[tradeKey] || defaultEntry(tradeKey, symbol);
      const rawSl = body?.plannedStopLoss;
      const plannedStopLoss =
        rawSl === null || rawSl === "" || rawSl === undefined
          ? null
          : Number.isFinite(Number(rawSl)) && Number(rawSl) > 0
            ? Number(rawSl)
            : null;
      const rawTarget = body?.targetPrice;
      const targetPrice =
        rawTarget === null || rawTarget === "" || rawTarget === undefined
          ? null
          : Number.isFinite(Number(rawTarget)) && Number(rawTarget) > 0
            ? Number(rawTarget)
            : null;
      const rawRating = body?.rating;
      const rating =
        rawRating === null || rawRating === undefined || rawRating === ""
          ? null
          : Math.min(5, Math.max(1, Math.round(Number(rawRating))));

      const updated: TradeJournalEntry = {
        ...prev,
        tradeKey,
        symbol,
        setup: body?.setup !== undefined ? String(body.setup).trim() : prev.setup,
        exitReason: body?.exitReason !== undefined ? String(body.exitReason).trim() : prev.exitReason,
        plannedStopLoss: body?.plannedStopLoss !== undefined ? plannedStopLoss : prev.plannedStopLoss,
        targetPrice: body?.targetPrice !== undefined ? targetPrice : prev.targetPrice,
        rating: body?.rating !== undefined ? rating : prev.rating,
        tags: Array.isArray(body?.tags)
          ? Array.from(
              new Set<string>(
                body.tags.map((t: unknown) => String(t).trim()).filter((t: string) => Boolean(t))
              )
            ).slice(0, 12)
          : prev.tags,
        entryNotes: body?.entryNotes !== undefined ? String(body.entryNotes) : prev.entryNotes,
        exitNotes: body?.exitNotes !== undefined ? String(body.exitNotes) : prev.exitNotes,
        lessons: body?.lessons !== undefined ? String(body.lessons) : prev.lessons,
        updatedAt: new Date().toISOString(),
      };

      const next: JournalStoreData = {
        entries: {
          ...current.entries,
          [tradeKey]: updated,
        },
      };
      const { storage, ok } = await writeStoreKey(JOURNAL_KEY, next);
      return NextResponse.json({ storage, ok, entry: updated, journal: next });
    }

    if (action === "add_screenshot") {
      const tradeKey = String(body?.tradeKey || "").trim();
      const symbol = String(body?.symbol || "").trim().toUpperCase();
      const dataUrl = String(body?.dataUrl || "");
      const kind = (["entry", "exit", "full", "custom"].includes(body?.kind)
        ? body.kind
        : "full") as ScreenshotKind;
      const source = body?.source === "upload" ? "upload" : "auto-chart";
      const label = String(body?.label || "Chart Snapshot").trim().slice(0, 80);

      if (!tradeKey || !symbol) {
        return NextResponse.json({ error: "tradeKey and symbol are required" }, { status: 400 });
      }
      if (!dataUrl.startsWith("data:image/")) {
        return NextResponse.json({ error: "Valid image data URL is required" }, { status: 400 });
      }
      if (dataUrl.length > MAX_IMAGE_DATA_URL_LEN) {
        return NextResponse.json(
          { error: "Screenshot is too large after compression. Please try a smaller image." },
          { status: 413 }
        );
      }

      const shotId = `shot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const imgWrite = await writeStoreKey(`${JOURNAL_IMG_PREFIX}${shotId}`, dataUrl);
      if (!imgWrite.ok) {
        return NextResponse.json(
          { error: "Failed to persist screenshot image", storage: imgWrite.storage },
          { status: 500 }
        );
      }

      const prev = current.entries[tradeKey] || defaultEntry(tradeKey, symbol);
      const shotMeta: JournalScreenshotMeta = {
        id: shotId,
        kind,
        label,
        capturedAt: new Date().toISOString(),
        source,
      };
      const updated: TradeJournalEntry = {
        ...prev,
        screenshots: [...(prev.screenshots || []), shotMeta],
        updatedAt: new Date().toISOString(),
      };
      const next: JournalStoreData = {
        entries: {
          ...current.entries,
          [tradeKey]: updated,
        },
      };
      const { storage, ok } = await writeStoreKey(JOURNAL_KEY, next);
      return NextResponse.json({
        storage,
        ok,
        screenshot: shotMeta,
        entry: updated,
        journal: next,
      });
    }

    if (action === "delete_screenshot") {
      const tradeKey = String(body?.tradeKey || "").trim();
      const shotId = String(body?.screenshotId || "").trim();
      if (!tradeKey || !shotId) {
        return NextResponse.json({ error: "tradeKey and screenshotId are required" }, { status: 400 });
      }
      await deleteStoreKey(`${JOURNAL_IMG_PREFIX}${shotId}`);
      const prev = current.entries[tradeKey];
      if (!prev) {
        return NextResponse.json({ storage: "cloud", ok: true, journal: current });
      }
      const updated: TradeJournalEntry = {
        ...prev,
        screenshots: (prev.screenshots || []).filter((s) => s.id !== shotId),
        updatedAt: new Date().toISOString(),
      };
      const next: JournalStoreData = {
        entries: {
          ...current.entries,
          [tradeKey]: updated,
        },
      };
      const { storage, ok } = await writeStoreKey(JOURNAL_KEY, next);
      return NextResponse.json({ storage, ok, entry: updated, journal: next });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update trading journal" },
      { status: 500 }
    );
  }
}
