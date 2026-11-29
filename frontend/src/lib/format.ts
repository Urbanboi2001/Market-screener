export function formatInr(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function formatCrores(val: number | null | undefined, digits = 0): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} Cr`;
}

export function formatPct(val: number | null | undefined, digits = 2, showSign = true): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  const sign = showSign && val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}%`;
}

export function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function formatFullDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function getRsBadgeClass(rs: number | null | undefined): string {
  if (rs === null || rs === undefined) {
    return "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";
  }
  if (rs >= 85) {
    return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800";
  }
  if (rs >= 70) {
    return "bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800";
  }
  if (rs >= 45) {
    return "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
  }
  return "bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800";
}

export function getRegimeTextClass(status: string): string {
  const s = status.toLowerCase();
  if (s.includes("stretched") || s.includes("strong") || s.includes("more highs") || s.includes("healthy")) {
    return "text-emerald-700 dark:text-emerald-400";
  }
  if (s.includes("washed") || s.includes("weak") || s.includes("more lows") || s.includes("declining")) {
    return "text-rose-700 dark:text-rose-400";
  }
  return "text-amber-700 dark:text-amber-400";
}

