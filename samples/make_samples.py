"""Regenerates the three demo datasets (samples/*.csv) and js/samples.js (the same files embedded for the "Load sample" buttons).

Every dataset has deliberate problems for the tool to find: missing values, text in numeric columns, sentinel codes,
impossible values, duplicate rows, a stuck sensor, spikes, drift and one bad replicate. Seeded, so output is reproducible.

    python3 samples/make_samples.py
"""
import json
import math
import pathlib

import numpy as np

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parent
rng = np.random.default_rng(2026)


def fmt(x, nd=3):
    return f"{x:.{nd}f}"


# ---------------------------------------------------------------- 1. growth curves (tidy plate-reader style)
def growth():
    treatments = {
        "Control": dict(K=1.20, r=0.90, t0=5.0, wells=["A1", "A2", "A3"]),
        "Drug A": dict(K=1.05, r=0.80, t0=5.5, wells=["B1", "B2", "B3"]),
        "Drug B": dict(K=0.80, r=0.60, t0=6.5, wells=["C1", "C2", "C3"]),
        "Drug C": dict(K=0.50, r=0.45, t0=7.5, wells=["D1", "D2", "D3"]),
    }
    times = [round(0.5 * i, 1) for i in range(25)]
    rows = []
    for tname, p in treatments.items():
        for w in p["wells"]:
            K = p["K"] * (1 + rng.normal(0, 0.04))
            t0 = p["t0"] + rng.normal(0, 0.2)
            if w == "B3":  # pipetting error: almost no growth in one replicate
                K = 0.30
            for t in times:
                od = 0.05 + K / (1 + math.exp(-p["r"] * (t - t0))) + rng.normal(0, 0.012)
                rows.append([w, tname, t, fmt(od)])
    idx = {(r[0], r[2]): i for i, r in enumerate(rows)}
    rows[idx[("A2", 6.0)]][3] = "2.850"      # bubble spike
    rows[idx[("C1", 3.5)]][3] = ""           # blank
    for t in (8.0, 8.5, 9.0, 9.5):           # 4-reading dropout
        rows[idx[("D2", t)]][3] = "NA"
    rows[idx[("D1", 11.0)]][3] = "OVRFLW"    # instrument overflow text
    rows[idx[("C2", 4.0)]][3] = "-999"       # sentinel
    rows[idx[("D3", 1.0)]][3] = "-0.310"     # impossible (negative OD)
    for key in (("B1", 2.0), ("C3", 10.0)):  # exact duplicate rows
        rows.insert(idx[key] + 1 + (0 if key[0] == "B1" else 1), list(rows[idx[key]]))
    lines = ["well,treatment,time_h,od600"] + [",".join(str(c) for c in r) for r in rows]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- 2. water-quality sensor log (single continuous record)
def water():
    n = 336
    rows = []
    for i in range(n):
        ts = np.datetime64("2026-09-14T00:00:00") + np.timedelta64(30 * i, "m")
        hour = (i % 48) / 2
        temp = 18 + 3 * math.sin(2 * math.pi * (hour - 9) / 24) + rng.normal(0, 0.15)
        ph = 7.40 + 0.5 * i / (n - 1) + 0.08 * math.sin(2 * math.pi * (hour - 14) / 24) + rng.normal(0, 0.02)
        turb = 4 + rng.normal(0, 0.4)
        if i >= 190:
            turb += 38 * math.exp(-(i - 190) / 18)   # storm event: abrupt rise, slow recovery
        rows.append([str(ts).replace("T", " "), fmt(temp, 2), fmt(ph, 2), fmt(max(turb, 0.1), 1)])
    for i in range(100, 106):
        rows[i][2] = "NA"              # pH dropout
    for i in range(140, 152):
        rows[i][1] = "21.37"           # stuck temperature sensor
    rows[60][3] = rows[250][3] = "-999"  # sentinel
    rows[20][3] = rows[300][3] = "ERR"   # text in numeric column
    rows[75][2] = "15.20"              # impossible pH
    rows[120][3] = "55.0"              # turbidity spike
    rows[45][1] = "35.20"              # temperature spike
    for i in sorted((200, 11, 10), reverse=True):  # exact duplicates
        rows.insert(i + 1, list(rows[i]))
    lines = ["timestamp,temp_C,pH,turbidity_NTU"] + [",".join(r) for r in rows]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- 3. instrument export: preamble, semicolons, decimal commas, footer
def instrument():
    times = list(range(0, 150, 10))
    conds = {"Control": dict(K=0.90, r=0.045, t0=70, wells=[f"A{i}" for i in range(1, 7)]),
             "Treated": dict(K=0.55, r=0.035, t0=80, wells=[f"B{i}" for i in range(1, 7)])}
    out = ["Plate Reader Export;;;;", "Instrument;Example Reader H1;;;", "Protocol;OD600 kinetic;;;",
           "Date;2026-10-05;;;", "Operator;demo;;;", ";;;;", "Time (min);Well;Condition;OD600 (AU);Temp (°C)"]
    body = []
    for cname, p in conds.items():
        for w in p["wells"]:
            K = p["K"] * (1 + rng.normal(0, 0.05))
            for t in times:
                od = 0.05 + K / (1 + math.exp(-p["r"] * (t - p["t0"]))) + rng.normal(0, 0.01)
                temp = 37.0 + rng.normal(0, 0.1)
                body.append([str(t), w, cname, fmt(od).replace(".", ","), fmt(temp, 1).replace(".", ",")])
    body[17][3] = "n/a"
    body[95][3] = "-"
    out += [";".join(r) for r in body] + ["End of export;;;;"]
    return "\n".join(out) + "\n"


files = {
    "growth_curves_plate_reader.csv": ("Growth curves (tidy plate-reader data)", growth()),
    "water_quality_sensor_log.csv": ("Water-quality sensor log (1 week, 30-min interval)", water()),
    "plate_reader_export.csv": ("Instrument export (preamble, ';' delimiter, decimal commas)", instrument()),
}
samples = {}
for fname, (label, text) in files.items():
    (HERE / fname).write_text(text, encoding="utf-8")
    samples[fname.split("_")[0]] = {"label": label, "filename": fname, "text": text}
js = "/* Generated by samples/make_samples.py — the same files as samples/*.csv, embedded so the demo works offline / from file:// */\nwindow.SAMPLES = " + json.dumps(samples, ensure_ascii=False, indent=1) + ";\n"
(ROOT / "js" / "samples.js").write_text(js, encoding="utf-8")
for fname in files:
    print(fname, len((HERE / fname).read_text().splitlines()), "lines")
