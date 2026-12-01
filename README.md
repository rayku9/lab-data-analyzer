# Lab Data Analyzer (prototype)

A browser demo of an "AI lab data analyzer": load instrument data, clean it transparently, flag outliers, run statistics with guardrails, count cells in a microscopy image, ask questions, and export a reproducible analysis.

**The demo contains no AI model.** The four "smart" steps (outlier flags, plain-language summary, Q&A, image counting) are rule-based placeholders behind one adapter (`js/ai-adapter.js`), and every one is labelled `placeholder` in the interface. Plugging in a real model means implementing the same four functions. See [docs/ADDING-REAL-AI.md](docs/ADDING-REAL-AI.md).

Made for USC ENGR 102 (Grand Challenges: *Engineering the tools for scientific discovery*). A class prototype, not validated for research or clinical use.

## What is real and what is a placeholder

| Real computation (tested) | Placeholder (swap for AI) |
|---|---|
| File import: CSV/TSV/semicolon, Excel, JSON, instrument headers and footers, decimal commas, dates | Outlier detection (Hampel / robust z / IQR) |
| Cleaning rules with undo and a change log | Plain-language summary (templates + computed numbers) |
| Welch, Mann–Whitney, ANOVA, Kruskal–Wallis, Holm, effect sizes, CIs, correlation (checked against SciPy) | Question answering (keyword matching) |
| Charts (SVG/PNG export), cleaned CSV, Markdown report, Python script, methods paragraph | Image counting (Otsu threshold + connected components) |

The choice of test (the "advisor") is rule-based too; the test statistics themselves are exact.

## Run it

No build step and no server code. Either:

- open `index.html` in a browser (works from `file://`), or
- `python3 -m http.server 8000` in this folder, then visit <http://localhost:8000>.

Try the three samples on the first tab (each has deliberate problems), or add `#sample=growth` to the URL to load one directly.

## Host it on GitHub Pages

1. Create a new repository on GitHub (for example `lab-data-analyzer`). Leave it empty.
2. In this folder:
   ```bash
   git init
   git add .
   git commit -m "Lab Data Analyzer prototype"
   git branch -M main
   git remote add origin https://github.com/<your-username>/lab-data-analyzer.git
   git push -u origin main
   ```
3. On GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main`, folder `/ (root)` → Save**.
4. After a minute the site is live at `https://<your-username>.github.io/lab-data-analyzer/`.

Everything runs in the visitor's browser; there is nothing to configure. `.nojekyll` is included so GitHub serves the files as they are.

If you ever select the custom endpoint engine on the hosted (HTTPS) page, that endpoint must also be HTTPS with CORS enabled; see the docs. Do not put API keys in this repository.

## Tests

```bash
node tests/test-stats.js   # statistics vs SciPy reference values (41 checks)
node tests/run.js          # end-to-end: samples, cleaning undo, advisor rules, adapter fallback, image analysis,
                           # and (if python3 with pandas + scipy is installed) the exported script vs the app
```
`npm test` runs both. Regenerate the reference values with `python3 tests/make_fixtures.py` and the sample data with `python3 samples/make_samples.py` (then re-embed into `js/samples.js`).

## Files

```
index.html            page shell
css/style.css
js/stats.js           statistics toolkit (no dependencies)
js/parse.js           file parsing, type/unit inference, column-role guessing
js/clean.js           cleaning steps (reversible, rebuilt from the raw table)
js/analyze.js         placeholder outliers, trend change, clustering, test advisor
js/images.js          placeholder image analysis
js/report.js          placeholder summary / Q&A; exports (Python, CSV, Markdown)
js/ai-adapter.js      engine interface + custom-endpoint engine + fallback   <- where AI plugs in
js/session.js         application state (DOM-free, used by the tests)
js/charts.js          hand-written SVG charts
js/ui.js, js/tab-*.js interface
js/samples.js         the three sample files, embedded so the demo works offline
vendor/               SheetJS 0.18.5 (Apache-2.0), loaded only when an Excel file is opened
tools/mock-ai-server.js   stand-in model server for trying the custom endpoint
docs/ADDING-REAL-AI.md
```

## Limitations to state honestly

- Cleaning and flagging rules are heuristics. They are conservative, but they can miss problems or flag valid data; every flag is a suggestion and nothing is removed automatically.
- Change-point and clustering results are exploratory (the break position and number of clusters are searched for).
- Small samples (a few wells per group) give low-powered tests; the app warns, but the warning is not a substitute for experimental design.
- Excel support uses SheetJS 0.18.5 (the last version published on npm). Newer SheetJS releases are distributed from cdn.sheetjs.com; update `vendor/` from there if you need them. Only open Excel files you trust.
- The synthetic sample data and image are made up for demonstration.

## Licence

Add a licence file before making the repository public (MIT is a common choice for class projects). `vendor/xlsx.full.min.js` is Apache-2.0; its licence is in `vendor/xlsx-LICENSE.txt`.
