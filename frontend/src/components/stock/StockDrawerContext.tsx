"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { StockDetailDrawer } from "@/components/stock/StockDetailDrawer";

interface StockDrawerContextValue {
  openStock: (symbol: string) => void;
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

  const openStock = useCallback((symbol: string) => {
    setActiveSymbol(symbol.toUpperCase());
  }, []);

  const closeStock = useCallback(() => {
    setActiveSymbol(null);
  }, []);

  return (
    <StockDrawerContext.Provider value={{ openStock, closeStock, activeSymbol }}>
      {children}
      {activeSymbol && <StockDetailDrawer symbol={activeSymbol} onClose={closeStock} />}
    </StockDrawerContext.Provider>
  );
}

