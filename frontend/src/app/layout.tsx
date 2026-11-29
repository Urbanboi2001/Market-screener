import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/layout/AppShell";
import { StockDrawerProvider } from "@/components/stock/StockDrawerContext";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "MarketPulse NSE — Market Health & Quantitative Stock Screener",
  description:
    "NSE market internals (Participation, New Highs-Lows, Advance/Decline) and quantitative screener for Relative Strength, Market Cap, 200 DMA, and Average Turnover.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans">
        <StockDrawerProvider>
          <AppShell>{children}</AppShell>
        </StockDrawerProvider>
      </body>
    </html>
  );
}

