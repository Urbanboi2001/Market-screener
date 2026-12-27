"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { StockDetailDrawer } from "@/components/stock/StockDetailDrawer";

export type StockChartRange = "1M" | "3M" | "6M" | "1Y" | "2Y";

export interface OpenStockOptions {
  range?: StockChartRange;
  symbols?: string[];
}

interface StockDrawerContextValue {
  openStock: (symbol: string, options?: OpenStockOptions) => void;
  closeStock: () => void;
  activeSymbol: string | null;
}

const StockDrawerContext = createContext<StockDrawerContextValue>({
  openStock: () => {},
  closeStock: () => {},
  activeSymbol: null,
});

export function useStockDrawer() {
  return useContext(StockDrawerContext);
}

function normalizeSymbolList(symbols?: string[]): string[] {
  if (!symbols || symbols.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of symbols) {
    const sym = s.trim().toUpperCase();
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
    }
  }
  return out;
}

export function StockDrawerProvider({ children }: { children: React.ReactNode }) {
  const [activeSymbol, setActiveSymbol] = useState<string | null>(null);
  const [initialRange, setInitialRange] = useState<StockChartRange | undefined>(undefined);
  const [symbolList, setSymbolList] = useState<string[]>([]);

  const openStock = useCallback((symbol: string, options?: OpenStockOptions) => {
    const normalized = symbol.trim().toUpperCase();
    const list = normalizeSymbolList(options?.symbols);
    setInitialRange(options?.range);
    setSymbolList(list.includes(normalized) ? list : []);
    setActiveSymbol(normalized);
  }, []);

  const selectSymbol = useCallback((symbol: string) => {
    setActiveSymbol(symbol.trim().toUpperCase());
  }, []);

  const closeStock = useCallback(() => {
    setActiveSymbol(null);
    setInitialRange(undefined);
    setSymbolList([]);
  }, []);

  return (
    <StockDrawerContext.Provider value={{ openStock, closeStock, activeSymbol }}>
      {children}
      {activeSymbol && (
        <StockDetailDrawer
          symbol={activeSymbol}
          initialRange={initialRange}
          symbols={symbolList}
          onSelectSymbol={selectSymbol}
          onClose={closeStock}
        />
      )}
    </StockDrawerContext.Provider>
  );
}

