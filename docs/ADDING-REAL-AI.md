# Adding real AI to the Lab Data Analyzer

The demo contains **no AI model**. Four tasks are done by rule-based placeholders, and all four are called through one file, `js/ai-adapter.js`. Replacing a placeholder means implementing the same function; no UI code changes.

| Task | Placeholder (today) | Real AI (examples) | Adapter function |
|---|---|---|---|
| Outlier detection | Hampel filter, robust z-score, IQR fences (`js/analyze.js`) | Isolation Forest, autoencoder, instrument-specific anomaly model | `detectOutliers(table, roles, opts)` |
| Plain-language summary | Sentence templates filled with computed numbers (`js/report.js` → `explain`) | LLM given the findings object | `explain(ctx)` |
| Ask a question | Keyword match to pre-written analyses (`js/report.js` → `answer`) | LLM with tool access to the data | `answer(question, ctx)` |
| Image counting | Otsu threshold + connected components (`js/images.js`) | Cellpose, StarDist, fine-tuned U-Net | `segmentImage(img, opts)` |

Things that are **not** AI and should stay as they are: file parsing, cleaning rules, the statistical tests and effect sizes (checked against SciPy), charts, the Python export. An AI should *choose and explain*; the numbers should keep coming from tested code.

## Option A: point the app at your own server (no code changes)

1. Run a server that accepts `POST` JSON (see contract below). A runnable stand-in is in `tools/mock-ai-server.js`:
   ```bash
   node tools/mock-ai-server.js 8787
   ```
2. In the app click **Engine** (top right) → **Custom endpoint** → enter `http://localhost:8787/analyze` → **Test connection**.
3. Use the app as normal. Chips switch from “placeholder” to “custom endpoint”. If a call fails, the app falls back to the placeholder and says so.

Browsers block calls from an `https://` page (GitHub Pages) to an `http://` server on another machine. For a hosted demo, serve your endpoint over HTTPS and send CORS headers (`Access-Control-Allow-Origin`, `Access-Control-Allow-Headers: Content-Type, Authorization`), as the mock server does. `http://localhost` is allowed from an HTTPS page in most browsers.

**Privacy:** with the custom endpoint selected, the data each task needs leaves the browser (a table for outliers, a findings summary for text, the image for segmentation). Never send unpublished or sensitive data to a service you have not vetted. The default placeholder engine sends nothing anywhere. Do not hard-code API keys in this static site; anything in client-side JavaScript is public. Put keys in your server.

### Request / response contract

Every request is `POST` with `Content-Type: application/json` and body `{ "task": "...", "version": 1, "payload": { ... } }`. An optional `Authorization: Bearer <key>` header is sent if a key is entered.

**`ping`** → `{ "name": "my-server" }` (used by *Test connection*)

**`outliers`**
```jsonc
// payload
{ "table": { "columns": [{"name":"od600","type":"numeric","unit":null}, ...],
             "roles": {"time":"time_h","series":"well","group":"treatment","values":["od600"]},
             "rowIds": [0,1,2], "rows": [["A1","Control",0,0.039], ...], "truncated": false },
  "options": { "method": "auto", "threshold": 4 } }
// response
{ "method": "isolation forest", "threshold": 0.6,
  "flags": [ { "rowId": 37, "column": "od600", "score": 6.0, "reason": "spike far above neighbouring readings" } ] }
```
`rowId` is the 0-based row position in the original file (`rowIds` in the payload).

**`explain`**: payload `{ "findings": {...} }` (built by `Report.findingsSummary`, which lists the file, columns, cleaning steps, outliers, change point, clusters, group test, relationship) → `{ "paragraphs": ["...", "..."] }`

**`answer`**: payload `{ "question": "...", "findings": {...} }` → `{ "text": "...", "table": {"columns":[...],"rows":[[...]]} /* optional */, "followups": ["..."] /* optional */ }`

**`segment_image`**: payload `{ "width": 640, "height": 480, "png": "data:image/png;base64,...", "options": {...} }` → `{ "objects": [ { "cx": 10, "cy": 20, "area": 310, "flag": "clump" /* optional */, "estimate": 2 /* optional */, "reason": "..." } ] }`

## Option B: write an engine in JavaScript

Register a new engine in `js/ai-adapter.js` (or in your own script loaded after it):

```js
Adapter.register({
  id: 'my-model',
  name: 'My model',
  kind: 'remote',
  async detectOutliers(table, roles, opts) { /* return { method, threshold, flags:[{row,rowId,col,value,score,expected,reason}] } */ },
  async explain(ctx)          { return { paragraphs: [ /* ... */ ] }; },
  async answer(question, ctx) { return { text: '...' }; },
  async segmentImage(img, opts) { /* return the same shape as Images.analyze() */ },
});
Adapter.setEngine('my-model');
```
An engine can implement only some tasks; `Adapter.run` falls back to the placeholder if a function is missing or throws.

## Worked example: an LLM for the summary and Q&A

Your server receives `findings` and returns prose. A minimal Python sketch (any framework and any provider works; swap in your own client):

```python
# server.py — sketch only: add your provider's client, authentication and rate limiting
from flask import Flask, request, jsonify
from flask_cors import CORS
app = Flask(__name__); CORS(app)

@app.post("/analyze")
def analyze():
    body = request.get_json(); task, p = body["task"], body.get("payload", {})
    if task == "ping":
        return jsonify(name="my-llm-server")
    if task == "explain":
        text = call_your_llm(f"Write a short, neutral summary of these lab-data findings. "
                             f"Use only the numbers given; do not invent any.\n{p['findings']}")
        return jsonify(paragraphs=text.split("\n\n"))
    if task == "answer":
        text = call_your_llm(f"Question: {p['question']}\nFindings: {p['findings']}\nAnswer using only these findings.")
        return jsonify(text=text)
    return jsonify(error="task not implemented"), 400   # the app falls back to the placeholder
```

Guardrails worth keeping when you swap in a model:
- Give the model the **computed findings**, not the job of computing statistics.
- Tell it to use only supplied numbers, and to report uncertainty and small samples.
- Keep the Python export and the cleaning log: they let a reader verify what the model summarised.
- Keep “flags are suggestions, never auto-removed”.

## Where things live

```
js/ai-adapter.js   engine interface, placeholder engine, endpoint engine, fallback   ← the swap point
js/analyze.js      placeholder outlier detection + advisor rules + clustering
js/report.js       placeholder summary / Q&A + exports (Python script, CSV, report)
js/images.js       placeholder image segmentation
tools/mock-ai-server.js   runnable stand-in for a model server
```
