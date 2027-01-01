export interface IndicatorLiveContext {
  /** Wilder RSI(14) state from bar N-2 (used when updating bar N-1 in place) */
  prevRsiState: { avgGain: number; avgLoss: number; close: number } | null;
  /** Wilder RSI(14) state from bar N-1 (used when appending a new today bar N) */
  lastRsiState: { avgGain: number; avgLoss: number; close: number } | null;
  /** Close 25 bars before bar N-1 (index N-26, used when updating bar N-1 in place) */
  roc25BaseForLast: number | null;
  /** Close 24 bars before bar N-1 (index N-25, used when appending a new today bar N) */
  roc25BaseForNext: number | null;
}

export interface TechnicalBarLike {
  date: string;
  close: number | null;
  rsi_14?: number | null;
  roc_25?: number | null;
}

interface WilderState {
  avgGain: number;
  avgLoss: number;
  close: number;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function rsiFromAverages(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) {
    return avgGain === 0 ? 50 : 100;
  }
  const rs = avgGain / avgLoss;
  return round2(100 - 100 / (1 + rs));
}

function stepWilderRsi(
  prevState: WilderState,
  close: number,
  period = 14
): { rsi: number; state: WilderState } {
  const delta = close - prevState.close;
  const gain = delta > 0 ? delta : 0;
  const loss = delta < 0 ? -delta : 0;
  const avgGain = (prevState.avgGain * (period - 1) + gain) / period;
  const avgLoss = (prevState.avgLoss * (period - 1) + loss) / period;
  return {
    rsi: rsiFromAverages(avgGain, avgLoss),
    state: { avgGain, avgLoss, close },
  };
}

/**
 * Computes Wilder's RSI(period) across a series of closing prices.
 * Matches standard TradingView / Groww / Chartink RMA-based RSI.
 */
export function computeWilderRsi(
  closes: Array<number | null | undefined>,
  period = 14
): { values: Array<number | null>; states: Array<WilderState | null> } {
  const n = closes.length;
  const values: Array<number | null> = new Array(n).fill(null);
  const states: Array<WilderState | null> = new Array(n).fill(null);

  const validIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const c = closes[i];
    if (typeof c === "number" && Number.isFinite(c)) {
      validIndices.push(i);
    }
  }

  if (validIndices.length <= period) {
    return { values, states };
  }

  let gainSum = 0;
  let lossSum = 0;
  for (let k = 1; k <= period; k += 1) {
    const prev = closes[validIndices[k - 1]] as number;
    const curr = closes[validIndices[k]] as number;
    const delta = curr - prev;
    if (delta > 0) gainSum += delta;
    else if (delta < 0) lossSum += -delta;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  const seedIdx = validIndices[period];
  const seedClose = closes[seedIdx] as number;
  values[seedIdx] = rsiFromAverages(avgGain, avgLoss);
  states[seedIdx] = { avgGain, avgLoss, close: seedClose };

  let prevClose = seedClose;
  for (let k = period + 1; k < validIndices.length; k += 1) {
    const idx = validIndices[k];
    const curr = closes[idx] as number;
    const delta = curr - prevClose;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    values[idx] = rsiFromAverages(avgGain, avgLoss);
    states[idx] = { avgGain, avgLoss, close: curr };
    prevClose = curr;
  }

  return { values, states };
}

/**
 * Computes Rate of Change (%) over `period` trading sessions:
 *   ROC(n)_t = ((Close_t - Close_{t-n}) / Close_{t-n}) * 100
 */
export function computeRoc(
  closes: Array<number | null | undefined>,
  period = 25
): Array<number | null> {
  const n = closes.length;
  const values: Array<number | null> = new Array(n).fill(null);

  const validIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const c = closes[i];
    if (typeof c === "number" && Number.isFinite(c)) {
      validIndices.push(i);
    }
  }

  for (let k = period; k < validIndices.length; k += 1) {
    const idx = validIndices[k];
    const baseIdx = validIndices[k - period];
    const curr = closes[idx] as number;
    const base = closes[baseIdx] as number;
    if (base > 0) {
      values[idx] = round2(((curr - base) / base) * 100);
    }
  }

  return values;
}

/**
 * Computes RSI(14) and ROC(25) across the full available history BEFORE slicing
 * to the requested display window, preserving full warmup accuracy on short ranges
 * (1M / 3M / 6M) and capturing minimal state for O(1) real-time live tick updates.
 */
export function enrichSeriesWithTechnicals<T extends TechnicalBarLike>(
  fullSeries: T[],
  sliceDays?: number
): {
  series: Array<T & { rsi_14: number | null; roc_25: number | null }>;
  latestRsi14: number | null;
  latestRoc25: number | null;
  liveContext: IndicatorLiveContext;
} {
  const closes = fullSeries.map((b) => b.close);
  const { values: rsiValues, states: rsiStates } = computeWilderRsi(closes, 14);
  const rocValues = computeRoc(closes, 25);

  const enriched = fullSeries.map((bar, idx) => ({
    ...bar,
    rsi_14:
      typeof bar.rsi_14 === "number" && Number.isFinite(bar.rsi_14)
        ? bar.rsi_14
        : rsiValues[idx],
    roc_25:
      typeof bar.roc_25 === "number" && Number.isFinite(bar.roc_25)
        ? bar.roc_25
        : rocValues[idx],
  }));

  // Capture trailing state from valid close positions for live LTP updates
  const validIndices: number[] = [];
  for (let i = 0; i < closes.length; i += 1) {
    const c = closes[i];
    if (typeof c === "number" && Number.isFinite(c)) {
      validIndices.push(i);
    }
  }
  const vLen = validIndices.length;
  const lastValidIdx = vLen >= 1 ? validIndices[vLen - 1] : -1;
  const prevValidIdx = vLen >= 2 ? validIndices[vLen - 2] : -1;
  const baseForLastIdx = vLen >= 26 ? validIndices[vLen - 26] : -1;
  const baseForNextIdx = vLen >= 25 ? validIndices[vLen - 25] : -1;

  const liveContext: IndicatorLiveContext = {
    prevRsiState: prevValidIdx >= 0 ? rsiStates[prevValidIdx] : null,
    lastRsiState: lastValidIdx >= 0 ? rsiStates[lastValidIdx] : null,
    roc25BaseForLast: baseForLastIdx >= 0 ? (closes[baseForLastIdx] as number) : null,
    roc25BaseForNext: baseForNextIdx >= 0 ? (closes[baseForNextIdx] as number) : null,
  };

  const sliced =
    sliceDays && sliceDays > 0 && enriched.length > sliceDays
      ? enriched.slice(-sliceDays)
      : enriched;

  const lastBar = sliced[sliced.length - 1];
  return {
    series: sliced,
    latestRsi14: lastBar?.rsi_14 ?? null,
    latestRoc25: lastBar?.roc_25 ?? null,
    liveContext,
  };
}

/**
 * Updates the latest bar's RSI(14) and ROC(25) when a real-time LTP tick updates
 * today's candle or appends a new intraday candle.
 */
export function computeLivePointTechnicals(
  ltp: number,
  isAppendedBar: boolean,
  liveContext?: IndicatorLiveContext | null
): { rsi_14: number | null; roc_25: number | null } | null {
  if (!liveContext || !Number.isFinite(ltp) || ltp <= 0) return null;

  const baseRsiState = isAppendedBar ? liveContext.lastRsiState : liveContext.prevRsiState;
  const rsi_14 = baseRsiState ? stepWilderRsi(baseRsiState, ltp, 14).rsi : null;

  const rocBase = isAppendedBar ? liveContext.roc25BaseForNext : liveContext.roc25BaseForLast;
  const roc_25 =
    rocBase !== null && Number.isFinite(rocBase) && rocBase > 0
      ? round2(((ltp - rocBase) / rocBase) * 100)
      : null;

  return { rsi_14, roc_25 };
}
