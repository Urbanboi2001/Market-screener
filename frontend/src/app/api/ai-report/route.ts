import { NextResponse } from "next/server";
import { readStoreKey } from "@/lib/cloudStore";
import { REPORT_INDEX_KEY, type ReportIndexMap } from "@/lib/aiReport";
import { getConfiguredModels, isGeminiConfigured } from "@/lib/geminiAnalyzer";

export const dynamic = "force-dynamic";

export async function GET() {
  const { storage, value } = await readStoreKey<ReportIndexMap>(REPORT_INDEX_KEY, {});
  const reports = value && typeof value === "object" ? value : {};

  return NextResponse.json({
    storage,
    configured: isGeminiConfigured(),
    models: getConfiguredModels(),
    reports,
  });
}
