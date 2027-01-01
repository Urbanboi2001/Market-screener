import { readStoreKey, writeStoreKey } from "@/lib/cloudStore";
import {
  getEnvGrowwConfig,
  getGrowwTokenDayKeyIst,
  GROWW_CONFIG_KEY,
  obtainGrowwAccessToken,
  type GrowwStoredConfig,
} from "@/lib/groww";

interface MemTokenCache {
  token: string;
  dayKey: string;
  sourceKey: string;
}

let memTokenCache: MemTokenCache | null = null;
let growwLiveDataForbiddenUntil = 0;

const FORBIDDEN_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes when Groww Free Tier returns 403

function configFingerprint(cfg: GrowwStoredConfig): string {
  return [cfg.authMode, cfg.apiKey || "", cfg.accessToken || ""].join("|");
}

/**
 * Resolves a valid Groww daily access token from saved cloudStore config or Vercel env vars.
 * Caches both in-memory (per warm serverless instance) and in cloudStore (for saved configs)
 * until 6:00 AM IST next day so Groww's 150/day token endpoint limit is never hit.
 */
export async function resolveGrowwSession(): Promise<{
  configured: boolean;
  source: "saved" | "env" | "none";
  token: string | null;
  error?: string;
}> {
  const envCfg = getEnvGrowwConfig();
  const { value: savedCfg } = await readStoreKey<GrowwStoredConfig | null>(GROWW_CONFIG_KEY, null);
  const activeCfg = savedCfg || envCfg;
  const source: "saved" | "env" | "none" = savedCfg ? "saved" : envCfg ? "env" : "none";

  if (!activeCfg) {
    return { configured: false, source: "none", token: null };
  }

  const todayKey = getGrowwTokenDayKeyIst();
  const fp = configFingerprint(activeCfg);

  if (memTokenCache && memTokenCache.dayKey === todayKey && memTokenCache.sourceKey === fp) {
    return { configured: true, source, token: memTokenCache.token };
  }

  try {
    const { token, freshlyGenerated } = await obtainGrowwAccessToken(activeCfg);
    memTokenCache = { token, dayKey: todayKey, sourceKey: fp };

    if (freshlyGenerated && savedCfg) {
      await writeStoreKey(GROWW_CONFIG_KEY, {
        ...savedCfg,
        cachedToken: token,
        cachedTokenDayIst: todayKey,
      }).catch(() => {});
    }

    return { configured: true, source, token };
  } catch (err) {
    return {
      configured: true,
      source,
      token: null,
      error: err instanceof Error ? err.message : "Failed to authenticate with Groww API",
    };
  }
}

export function isGrowwLiveDataInCooldown(): boolean {
  return Date.now() < growwLiveDataForbiddenUntil;
}

export function markGrowwLiveDataForbidden(): void {
  growwLiveDataForbiddenUntil = Date.now() + FORBIDDEN_COOLDOWN_MS;
}

export function clearGrowwMemTokenCache(): void {
  memTokenCache = null;
  growwLiveDataForbiddenUntil = 0;
}
