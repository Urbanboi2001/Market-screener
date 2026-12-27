import { promises as fs } from "fs";
import path from "path";

export type StorageBackend = "cloud" | "local" | "none";

function getRedisConfig(): { url: string; token: string } | null {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    process.env.REDIS_REST_URL ||
    process.env.STORAGE_REST_API_URL ||
    ""
  ).trim();
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    process.env.REDIS_REST_TOKEN ||
    process.env.STORAGE_REST_API_TOKEN ||
    ""
  ).trim();

  if (url && token) {
    return { url: url.replace(/\/+$/, ""), token };
  }
  return null;
}

const LOCAL_STORE_PATH = path.resolve(process.cwd(), "..", "data", "user_prefs.json");
const IS_VERCEL = Boolean(process.env.VERCEL);

async function readLocalFile(): Promise<Record<string, unknown>> {
  try {
    const raw = await fs.readFile(LOCAL_STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeLocalFile(obj: Record<string, unknown>): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_STORE_PATH), { recursive: true });
  await fs.writeFile(LOCAL_STORE_PATH, JSON.stringify(obj, null, 2), "utf-8");
}

async function redisCommand(command: unknown[]): Promise<unknown> {
  const cfg = getRedisConfig();
  if (!cfg) throw new Error("Redis not configured");
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Upstash Redis ${res.status}: ${text}`);
  }
  const data = (await res.json()) as { result?: unknown; error?: string };
  if (data.error) throw new Error(`Upstash Redis error: ${data.error}`);
  return data.result;
}

export function getStorageMode(): StorageBackend {
  if (getRedisConfig()) return "cloud";
  if (!IS_VERCEL) return "local";
  return "none";
}

export async function readStoreKey<T>(key: string, fallback: T): Promise<{ storage: StorageBackend; value: T }> {
  const mode = getStorageMode();
  if (mode === "cloud") {
    try {
      const raw = await redisCommand(["GET", key]);
      if (typeof raw === "string" && raw.length > 0) {
        return { storage: "cloud", value: JSON.parse(raw) as T };
      }
      return { storage: "cloud", value: fallback };
    } catch (err) {
      console.error("Cloud Redis read failed:", err);
      return { storage: "none", value: fallback };
    }
  }

  if (mode === "local") {
    const all = await readLocalFile();
    if (key in all && all[key] !== undefined) {
      return { storage: "local", value: all[key] as T };
    }
    return { storage: "local", value: fallback };
  }

  return { storage: "none", value: fallback };
}

export async function writeStoreKey<T>(key: string, value: T): Promise<{ storage: StorageBackend; ok: boolean }> {
  const mode = getStorageMode();
  if (mode === "cloud") {
    try {
      await redisCommand(["SET", key, JSON.stringify(value)]);
      return { storage: "cloud", ok: true };
    } catch (err) {
      console.error("Cloud Redis write failed:", err);
      return { storage: "none", ok: false };
    }
  }

  if (mode === "local") {
    try {
      const all = await readLocalFile();
      all[key] = value;
      await writeLocalFile(all);
      return { storage: "local", ok: true };
    } catch (err) {
      console.error("Local disk write failed:", err);
      return { storage: "none", ok: false };
    }
  }

  return { storage: "none", ok: false };
}

export async function deleteStoreKey(key: string): Promise<{ storage: StorageBackend; ok: boolean }> {
  const mode = getStorageMode();
  if (mode === "cloud") {
    try {
      await redisCommand(["DEL", key]);
      return { storage: "cloud", ok: true };
    } catch (err) {
      console.error("Cloud Redis delete failed:", err);
      return { storage: "none", ok: false };
    }
  }

  if (mode === "local") {
    try {
      const all = await readLocalFile();
      if (key in all) {
        delete all[key];
        await writeLocalFile(all);
      }
      return { storage: "local", ok: true };
    } catch (err) {
      console.error("Local disk delete failed:", err);
      return { storage: "none", ok: false };
    }
  }

  return { storage: "none", ok: false };
}

