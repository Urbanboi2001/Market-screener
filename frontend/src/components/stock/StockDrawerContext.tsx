"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { StockDetailDrawer } from "@/components/stock/StockDetailDrawer";

export type StockChartRange = "1M" | "3M" | "6M" | "1Y" | "2Y";

export interface OpenStockOptions {
  range?: StockChartRange;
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

export function StockDrawerProvider({ children }: { children: React.ReactNode }) {
  const [activeSymbol, setActiveSymbol] = useState<string | null>(null);
  const [initialRange, setInitialRange] = useState<StockChartRange | undefined>(undefined);

  const openStock = useCallback((symbol: string, options?: OpenStockOptions) => {
    setInitialRange(options?.range);
    setActiveSymbol(symbol.toUpperCase());
  }, []);

  const closeStock = useCallback(() => {
    setActiveSymbol(null);
    setInitialRange(undefined);
  }, []);

  return (
    <StockDrawerContext.Provider value={{ openStock, closeStock, activeSymbol }}>
      {children}
      {activeSymbol && (
        <StockDetailDrawer
          symbol={activeSymbol}
          initialRange={initialRange}
          onClose={closeStock}
        />
      )}
    </StockDrawerContext.Provider>
  );
}

