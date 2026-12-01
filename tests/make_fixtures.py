"""Generate reference values from scipy so tests/run.js can check js/stats.js against an independent implementation.

    python3 tests/make_fixtures.py          # writes tests/fixtures/stats-expected.json
"""
import json
import pathlib

import numpy as np
from scipy import stats

rng = np.random.default_rng(7)
out = {}

a = rng.normal(5.0, 1.0, 7).round(3)
b = rng.normal(6.2, 2.2, 12).round(3)
r = stats.ttest_ind(a, b, equal_var=False)
ci = r.confidence_interval(0.95)
sp = np.sqrt(((len(a) - 1) * a.var(ddof=1) + (len(b) - 1) * b.var(ddof=1)) / (len(a) + len(b) - 2))
d = (a.mean() - b.mean()) / sp
out["welch"] = {"a": a.tolist(), "b": b.tolist(), "t": r.statistic, "df": r.df, "p": r.pvalue,
                "ci": [ci.low, ci.high], "d": d, "g": d * (1 - 3 / (4 * (len(a) + len(b)) - 9))}

# integers force ties
c = rng.integers(1, 9, 10).astype(float)
e = rng.integers(3, 12, 13).astype(float)
mw = stats.mannwhitneyu(c, e, method="asymptotic", use_continuity=True, alternative="two-sided")
out["mannwhitney"] = {"a": c.tolist(), "b": e.tolist(), "U": mw.statistic, "p": mw.pvalue}

g1 = rng.normal(10, 2, 6).round(2)
g2 = rng.normal(12, 2.5, 8).round(2)
g3 = rng.normal(11, 1.5, 5).round(2)
fo = stats.f_oneway(g1, g2, g3)
allv = np.concatenate([g1, g2, g3])
ssb = sum(len(g) * (g.mean() - allv.mean()) ** 2 for g in (g1, g2, g3))
sst = ((allv - allv.mean()) ** 2).sum()
lv = stats.levene(g1, g2, g3, center="median")
out["anova"] = {"groups": [g1.tolist(), g2.tolist(), g3.tolist()], "F": fo.statistic, "p": fo.pvalue,
                "etaSq": ssb / sst, "levene_W": lv.statistic, "levene_p": lv.pvalue}

k1 = rng.integers(1, 7, 8).astype(float)
k2 = rng.integers(2, 9, 9).astype(float)
k3 = rng.integers(4, 12, 7).astype(float)
kw = stats.kruskal(k1, k2, k3)
out["kruskal"] = {"groups": [k1.tolist(), k2.tolist(), k3.tolist()], "H": kw.statistic, "p": kw.pvalue}

x = np.sort(rng.uniform(0, 10, 15)).round(3)
y = (2.5 * x + 1 + rng.normal(0, 3, 15)).round(3)
pr = stats.pearsonr(x, y)
pci = pr.confidence_interval(0.95)
lr = stats.linregress(x, y)
sr = stats.spearmanr(x, y)
out["pearson"] = {"x": x.tolist(), "y": y.tolist(), "r": pr.statistic, "p": pr.pvalue, "ci": [pci.low, pci.high],
                  "slope": lr.slope, "intercept": lr.intercept, "slopeSE": lr.stderr, "rho": sr.statistic, "rho_p": sr.pvalue}

z = np.concatenate([rng.normal(0, 1, 40), [4.5, 5.1]]).round(4)
jb = stats.jarque_bera(z)
out["jarque_bera"] = {"x": z.tolist(), "JB": jb.statistic, "p": jb.pvalue}

ps = [0.001, 0.04, 0.03, 0.2, 0.011]
order = sorted(range(len(ps)), key=lambda i: ps[i])
adj, prev = [0] * len(ps), 0
for j, i in enumerate(order):
    prev = max(prev, min(1, (len(ps) - j) * ps[i]))
    adj[i] = prev
out["holm"] = {"p": ps, "adj": adj}

out["t_quantile"] = [{"p": 0.975, "df": df_, "q": float(stats.t.ppf(0.975, df_))} for df_ in (1, 2, 5, 12.7, 30, 200)]

path = pathlib.Path(__file__).parent / "fixtures" / "stats-expected.json"
path.write_text(json.dumps(out, indent=1))
print("wrote", path)
