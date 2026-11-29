# MarketPulse NSE — Market Health & Stock Screener

A full-stack equity research and screening dashboard for NSE-listed Indian stocks.

## Features
- **Market Health ("Market Internals")** across `Nifty 500`, `Nifty 50`, `Nifty Midcap 150`, and `Nifty Smallcap 250` with synchronized crosshair hover across all three charts:
  - **Participation** (`20D`, `50D`, `100D`, `200D` SMA) with stretched (`>80%`) and washed-out (`<20%`) zones.
  - **New Highs – Lows** (`1M`, `3M`, `1Y`) daily bars + 9-session moving average line.
  - **Advance / Decline** (`20D`, `40D` rolling ratio + cumulative `A-D Line`).
- **Today's Action**: Daily scans for `Up 4%+ on Volume`, `Breakouts Today`, `New 52-Week Highs`, and `Leaders Slipping`.
- **Quantitative NSE Stock Screener**:
  - **IBD-style RS Rating (1–99)** & **Mansfield Relative Strength (vs Nifty 500)**
  - **Market Cap (₹ Cr)** with Large / Mid / Small quick presets
  - **200 DMA** (Above/Below, `% distance from 200 DMA`, `200 DMA Rising`, `Stage-2 Trend Template`)
  - **20D Average Turnover (₹ Cr)** & **Share Price (₹)**
  - Sortable table, CSV export, Industry strength leaderboard, Watchlists, interactive **Stock Detail Drawer**, and direct **Groww** + **Screener.in** links.

---

## Free Online Hosting (₹0/month — GitHub Actions + Vercel)

This project supports **Static EOD Mode** (`NEXT_PUBLIC_DATA_MODE=static`), allowing 100% free, always-online hosting with zero backend server costs and automatic weekday **6:30 PM IST** NSE data updates:

1. **Push this repository to GitHub**:
   ```powershell
   git init
   git add .
   git commit -m "Initial NSE Market Health & Screener app"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
2. **Import into Vercel (Free)**:
   - Go to https://vercel.com/new and select your GitHub repository.
   - Set **Root Directory** to `frontend`.
   - Under **Environment Variables**, add `NEXT_PUBLIC_DATA_MODE` = `static` (also pre-configured in `frontend/vercel.json`).
   - Click **Deploy** — your live HTTPS site is online in ~60 seconds!
3. **Automatic Daily Updates (GitHub Actions)**:
   - In your GitHub repo, open **Settings → Actions → General → Workflow permissions** and enable **Read and write permissions**.
   - `.github/workflows/daily-nse-sync.yml` automatically fetches fresh NSE EOD data every Mon–Fri at **6:30 PM IST**, exports updated JSONs to `frontend/public/data/`, and pushes them to `main` — triggering an automatic Vercel redeploy.
   - You can also trigger a manual refresh anytime from your repo's **Actions → Daily NSE EOD Data Sync → Run workflow** button.

---

## Local Development (Live FastAPI + DuckDB Mode)

### 1. Backend (FastAPI + DuckDB)
```powershell
cd backend
.\.venv\Scripts\python.exe sync_cli.py --mode auto   # Sync NSE EOD data
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 2. Frontend (Next.js)
```powershell
cd frontend
npm.cmd run dev
```
Open http://localhost:3000.

### 3. Export Static Data Locally (Optional)
```powershell
cd backend
.\.venv\Scripts\python.exe export_static_data.py
```

### 4. Run Backend Tests
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```
