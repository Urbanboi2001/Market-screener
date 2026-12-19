import { NextRequest, NextResponse } from "next/server";
import { readStoreKey } from "@/lib/cloudStore";

export const dynamic = "force-dynamic";

const JOURNAL_IMG_PREFIX = "marketpulse:journal:img:";

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id || !/^[a-zA-Z0-9_-]{4,80}$/.test(id)) {
    return NextResponse.json({ error: "Valid screenshot id is required" }, { status: 400 });
  }
  const { storage, value } = await readStoreKey<string | null>(`${JOURNAL_IMG_PREFIX}${id}`, null);
  if (!value) {
    return NextResponse.json({ error: "Screenshot not found", storage }, { status: 404 });
  }
  return NextResponse.json(
    { id, storage, dataUrl: value },
    {
      headers: {
        "Cache-Control": "private, max-age=3600",
      },
    }
  );
}
