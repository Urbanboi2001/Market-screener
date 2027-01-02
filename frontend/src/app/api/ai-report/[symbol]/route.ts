import { NextRequest, NextResponse } from "next/server";
import { deleteStoreKey, readStoreKey, writeStoreKey } from "@/lib/cloudStore";
import {
  REPORT_INDEX_KEY,
  reportStorageKey,
  toReportIndexEntry,
  type AnalysisProgressEvent,
  type InstitutionalReport,
  type ReportIndexMap,
  type StockContextPayload,
} from "@/lib/aiReport";
import { generateInstitutionalReport, isGeminiConfigured } from "@/lib/geminiAnalyzer";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // Vercel Fluid Compute supports up to 300s on Hobby & Pro

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const { symbol: rawSym } = await context.params;
  const symbol = decodeURIComponent(rawSym || "").trim().toUpperCase();
  if (!symbol) {
    return NextResponse.json({ error: "Symbol is required" }, { status: 400 });
  }

  const { storage, value } = await readStoreKey<InstitutionalReport | null>(
    reportStorageKey(symbol),
    null
  );

  return NextResponse.json({
    storage,
    configured: isGeminiConfigured(),
    report: value && typeof value === "object" ? value : null,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const { symbol: rawSym } = await context.params;
  const symbol = decodeURIComponent(rawSym || "").trim().toUpperCase();
  if (!symbol) {
    return NextResponse.json({ error: "Symbol is required" }, { status: 400 });
  }

  let body: { force?: boolean; stockContext?: StockContextPayload } = {};
  try {
    body = (await req.json()) as { force?: boolean; stockContext?: StockContextPayload };
  } catch {
    // Allow empty body
  }

  const force = Boolean(body?.force);

  // Return cached report immediately if available and not forcing refresh
  if (!force) {
    const existing = await readStoreKey<InstitutionalReport | null>(
      reportStorageKey(symbol),
      null
    );
    if (existing.value && typeof existing.value === "object") {
      const cachedEvent: AnalysisProgressEvent = {
        type: "complete",
        report: existing.value,
        storage: existing.storage,
      };
      return new NextResponse(JSON.stringify(cachedEvent) + "\n", {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
  }

  if (!isGeminiConfigured()) {
    const errEvent: AnalysisProgressEvent = {
      type: "error",
      message:
        "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to Vercel Environment Variables (or frontend/.env.local) and redeploy/restart.",
    };
    return new NextResponse(JSON.stringify(errEvent) + "\n", {
      status: 503,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: AnalysisProgressEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
        } catch {
          // Stream closed by client
        }
      };

      try {
        const report = await generateInstitutionalReport({
          symbol,
          stockContext: body?.stockContext,
          onProgress: (step, total, label, detail) => {
            send({ type: "progress", step, total, label, detail });
          },
        });

        // Persist full report under per-symbol key + update lightweight report index
        const saved = await writeStoreKey(reportStorageKey(symbol), report);
        try {
          const { value: currentIndex } = await readStoreKey<ReportIndexMap>(
            REPORT_INDEX_KEY,
            {}
          );
          const nextIndex: ReportIndexMap = {
            ...(currentIndex && typeof currentIndex === "object" ? currentIndex : {}),
            [symbol]: toReportIndexEntry(report),
          };
          await writeStoreKey(REPORT_INDEX_KEY, nextIndex);
        } catch (idxErr) {
          console.warn("Failed to update AI report index:", idxErr);
        }

        send({
          type: "complete",
          report,
          storage: saved.storage,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to generate institutional report.";
        send({ type: "error", message });
      } finally {
        try {
          controller.close();
        } catch {
          // Ignore close errors
        }
      }
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ symbol: string }> }
) {
  const { symbol: rawSym } = await context.params;
  const symbol = decodeURIComponent(rawSym || "").trim().toUpperCase();
  if (!symbol) {
    return NextResponse.json({ error: "Symbol is required" }, { status: 400 });
  }

  await deleteStoreKey(reportStorageKey(symbol));
  const { value: currentIndex } = await readStoreKey<ReportIndexMap>(REPORT_INDEX_KEY, {});
  if (currentIndex && typeof currentIndex === "object" && symbol in currentIndex) {
    const nextIndex = { ...currentIndex };
    delete nextIndex[symbol];
    await writeStoreKey(REPORT_INDEX_KEY, nextIndex);
  }

  return NextResponse.json({ ok: true, symbol });
}
