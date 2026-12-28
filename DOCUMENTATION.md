# MMT Review Prioritizer — Complete Project Guide

> **Prototype Notice:** Prototype. Live analysis uses keyword matching and Gemini, not the Python TF-IDF, KNN and VADER pipeline. Accuracy is not human-validated.

---

## 1. Project Overview & Academic Brief Alignment

**MMT Review Prioritizer** is a full-stack web prototype built for a student NLP project addressing:

> **7. Generative AI-Based Customer Complaint Intelligence and Service Recovery Optimization**
> Analyse 400–1,200 textual complaints using NLP, sentiment analysis, topic modeling, and generative AI to identify recurring problems, assess complaint severity, and prioritize corrective actions — delivering root-cause insights and prioritized managerial actions.

It also fulfills the **common academic Decision Agent requirement**:
- Evaluates roadmap options with a **full SWOT analysis (Strengths, Weaknesses, Opportunities, Threats) for every option considered**.
- Delivers a **data-driven recommendation** citing exact dataset figures.
- Gives **humans a legitimate opportunity to Accept or Reject** the AI recommendation with a **required written argument** explaining why.
- Records all human decisions and feedback in a persistent, exportable **Human Decision Log**.

*(Presentation note: Prepare a 13-slide deck — 10 content slides + Title, Thank You, and Student Contributions — demonstrating the live **Decision Agent** tab.)*

---

## 2. Attached Data Sources

All data is loaded directly from `public/assets/aistudio/` at runtime:

| File | Scope | Role in App |
| :--- | :--- | :--- |
| `category_summary_94a2d48b.csv` | **10,000 reviews** (12 categories) | Tab 1 KPI cards, bar chart, bubble chart, metrics table, CSV export & Decision Agent grounding. |
| `sample_reviews_300_8dbc3168.csv` | **300-review sample** (38 app versions) | Tab 2 Review Explorer, Dashboard recurring root-cause themes & Tab 3 quick-sample buttons. |
| `category_keywords_ee92e08d.json` | **10 named categories** | Step 1 deterministic keyword matching in `server.ts` + `src/lib/keywordMatcher.ts`. |
| `action_roadmap_2d7bf7b6.csv` | **5 initiatives** (`2 P0 · 2 P1 · 1 P2`) | Tab 5 Action Roadmap, Tab 3 owner routing & Tab 4 Decision Agent options. |

### Exact Category Summary (`category_summary_94a2d48b.csv`)

| Category | Reviews | Share | Avg Sentiment | Avg Upvotes | Total Upvotes | Avg Severity | Avg Words | Cosine Core | KNN Imputed |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| General Dissatisfaction / Unspecified | 3,277 | 32.77% | -0.360 | 2.87 | 9,417 | 26.4 | 31.0 | 0 | 0 |
| Customer Support & AI Bots | 1,202 | 12.02% | -0.305 | 1.98 | 2,375 | 25.6 | 31.3 | 549 | 653 |
| Refunds & Cancellations | 1,049 | 10.49% | -0.436 | 2.70 | 2,834 | 31.6 | 44.5 | 493 | 556 |
| Buses, Cabs & Ground Transport | 861 | 8.61% | -0.475 | 2.52 | 2,172 | 32.3 | 53.1 | 401 | 460 |
| Hotels & Property Quality | 808 | 8.08% | -0.447 | 3.90 | 3,152 | 33.1 | 54.1 | 365 | 443 |
| Trains & Trip Guarantee (RAC) | 804 | 8.04% | -0.330 | 2.20 | 1,772 | 26.2 | 44.5 | 474 | 330 |
| Pricing, Hidden Fees & Fraud | 574 | 5.74% | -0.496 | 1.61 | 923 | 31.4 | 25.4 | 328 | 246 |
| Coupons, Offers & Add-ons | 452 | 4.52% | -0.300 | 4.12 | 1,862 | 27.9 | 42.2 | 370 | 82 |
| App Tech, UI & AI Search | 441 | 4.41% | -0.221 | 1.40 | 617 | 18.1 | 21.8 | 299 | 142 |
| Flights & Airlines | 389 | 3.89% | -0.389 | 3.91 | 1,522 | 31.2 | 51.8 | 234 | 155 |
| Booking, Payment & OTP Failures | 121 | 1.21% | -0.250 | 4.30 | 520 | 25.7 | 42.5 | 107 | 14 |
| Accidental / Positive 1-Star | 22 | 0.22% | +0.439 | 0.14 | 3 | 0.7 | 1.0 | 0 | 0 |

---

## 3. All 5 Tabs & Their Functions

### Tab 1 — Dashboard (`category_summary.csv`, 10,000 reviews)
- **KPI cards**: Total reviews (`10,000`), `% Unspecified` (`32.77%`), and largest named category (`Customer Support & AI Bots`, `1,202` reviews).
- **Problem brief alignment strip**: Maps real metrics directly to brief #7 (NLP & topic modeling, sentiment & severity, generative AI & recovery, prioritized actions).
- **Bar chart**: Horizontal volume chart across all 12 categories (muted bars for Unspecified & Accidental). Click any bar to filter Tab 2.
- **Bubble chart**: X = `reviews`, Y = `avg_thumbs_up`, Size = `total_thumbs_up`, Colour = `avg_severity` (blue → amber → crimson). Excludes Unspecified and Accidental rows.
- **Sortable category metrics table**: All exact numeric columns from `category_summary.csv`.
- **Recurring root-cause themes**: Exact theme counts tallied from `all_themes` in the 300-review sample (excludes `none`). Click any theme to inspect matching reviews in Tab 2.

### Tab 2 — Review Explorer (`sample_reviews_300.csv`, 300-review sample)
- Clearly labelled as a **300-review sample** (separate from the 10,000-review Dashboard totals).
- Live text search, category dropdown, app version dropdown (38 values incl. `Unknown`), sort selector, pagination (20/page), and inline row expansion with **Re-analyse in Tab 3**.

### Tab 3 — Analyse Review (Live Hybrid Pipeline + Service Recovery)
- **Step 1 (Keyword matching)**: Matches review against `category_keywords.json` (including spaced/hyphenated compounds). Strict word-boundary checks prevent false matches on short terms (`ac`, `ui`, `ux`, `ivr`, `upi`, `otp`, `rac`, `3x`). If one category clearly leads, it wins and matched words are highlighted inline.
- **Step 2 (Gemini fallback)**: If zero keywords match or top categories tie, `POST /api/analyze-review` calls Gemini (`gemini-helium`) to choose one of the 10 categories or `"Unspecified"`.
- **Enrichment & service recovery**: Always returns estimated sentiment (`-1.00` to `+1.00`), complaint severity (`0–100` + `High`/`Medium`/`Low` tier), probable root cause, all issues mentioned, suggested owner team from `action_roadmap.csv`, recommended immediate recovery action, and a copyable draft customer recovery reply.
- Explicitly displays whether **Keyword matching** or **Gemini** decided the category. Validates empty input and reports API errors honestly.

### Tab 4 — Decision Agent (Where to Find the SWOT Analysis!)
To view the **SWOT analysis**:
1. Open the **Decision Agent** tab in the top navigation bar.
2. Pick a preset (*Compare P0 initiatives*, *Compare P1 initiatives*, or *All 5 roadmap options*) or select 2–5 roadmap initiatives manually, choose an objective, and click **Run Decision Agent**.
3. Scroll down to **SWOT analysis for every option considered** — each option displays its exact CSV baseline, 90-day KPI, and a 2×2 matrix of **Strengths, Weaknesses, Opportunities, and Threats**.
4. Below the SWOT cards, use **3. Human review: accept or reject AI decision** to **Accept** or **Reject** the AI recommendation (choosing an alternative if rejecting), write your supporting argument (minimum 20 characters), and click **Save Human Decision**.
5. Logged decisions appear in the **Human decision log** (saved in `localStorage`) with **Export CSV** for your slides and report.

### Tab 5 — Action Roadmap (`action_roadmap.csv`)
Lists all 5 initiatives ordered **P0 → P1 → P2** with interactive priority filters (`All`, `P0`, `P1`, `P2`), owner team, effort, impact, baseline metric, and 90-day target KPI.

---

## 4. Requirements (`package.json`) & Setup

Requires **Node.js 22+** and (for Gemini features in Tabs 3 and 4) a `.env` file containing `GEMINI_API_KEY="your_real_gemini_api_key"`.

**Windows Command Prompt (`cmd`):**
```cmd
set NODE_ENV=
npm install
npm run build
set NODE_ENV=production && npm start
```

**Windows PowerShell:**
```powershell
$env:NODE_ENV=""
npm install
npm run build
$env:NODE_ENV="production"; npm start
```

**macOS / Linux:**
```bash
npm install
npm run build
NODE_ENV=production npm start
```

Open `http://localhost:3000` on the host PC, or `http://<IPv4>:3000` from another device on the same Wi-Fi/LAN (run `ipconfig` on Windows to find your IPv4 Address; allow TCP port `3000` in your firewall if blocked).

---

## 5. Troubleshooting

| Issue | Fix |
| :--- | :--- |
| Browser cannot open downloaded PDF (`Cookie check` HTML page) | Use the **Download PDF Guide** button in the app footer (which fetches the binary PDF with your authenticated session and verifies `%PDF` headers before saving). |
| `'npm' is not recognized` | Install Node.js 22 LTS from `nodejs.org`, close & reopen `cmd`, verify `node -v` and `npm -v`. |
| `'vite' is not recognized` | Run `set NODE_ENV=`, then `npm install`, verify `dir node_modules\.bin\vite*`, then `npm run build`. |
| `Cannot resolve 'react-is'` | Run `npm install react-is --legacy-peer-deps`, then `npm run build`. (Already listed in updated `package.json`.) |
| `GEMINI_API_KEY is not configured` | Add `GEMINI_API_KEY="your_key"` to `.env` in project root and restart the server. |
