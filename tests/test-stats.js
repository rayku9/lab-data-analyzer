// Checks js/stats.js against scipy reference values (tests/fixtures/stats-expected.json).
const assert = require('assert');
const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'stats.js'));
const E = require('./fixtures/stats-expected.json');

let failures = 0, checks = 0;
function close(name, got, want, tol) {
  checks++;
  tol = tol || 1e-6;
  const err = Math.abs(got - want) / Math.max(1, Math.abs(want));
  if (!(err <= tol)) { failures++; console.log(`FAIL ${name}: got ${got}, want ${want} (rel err ${err.toExponential(2)})`); }
}

const w = S.welch(E.welch.a, E.welch.b);
close('welch t', w.t, E.welch.t); close('welch df', w.df, E.welch.df); close('welch p', w.p, E.welch.p);
close('welch ci lo', w.ci[0], E.welch.ci[0]); close('welch ci hi', w.ci[1], E.welch.ci[1]);
close('cohen d', w.cohenD, E.welch.d); close('hedges g', w.hedgesG, E.welch.g);

const mw = S.mannWhitney(E.mannwhitney.a, E.mannwhitney.b);
close('MW U', mw.U, E.mannwhitney.U); close('MW p', mw.p, E.mannwhitney.p, 1e-6);

const an = S.anova(E.anova.groups);
close('anova F', an.F, E.anova.F); close('anova p', an.p, E.anova.p); close('anova eta2', an.etaSq, E.anova.etaSq);
const lv = S.levene(E.anova.groups);
close('levene W', lv.W, E.anova.levene_W); close('levene p', lv.p, E.anova.levene_p);

const kw = S.kruskal(E.kruskal.groups);
close('kruskal H', kw.H, E.kruskal.H); close('kruskal p', kw.p, E.kruskal.p);

const pr = S.pearson(E.pearson.x, E.pearson.y);
close('pearson r', pr.r, E.pearson.r); close('pearson p', pr.p, E.pearson.p);
close('pearson ci lo', pr.ci[0], E.pearson.ci[0]); close('pearson ci hi', pr.ci[1], E.pearson.ci[1]);
close('slope', pr.slope, E.pearson.slope); close('intercept', pr.intercept, E.pearson.intercept); close('slopeSE', pr.slopeSE, E.pearson.slopeSE);
const sp = S.spearman(E.pearson.x, E.pearson.y);
close('spearman rho', sp.rho, E.pearson.rho); close('spearman p', sp.p, E.pearson.rho_p);

const jb = S.jarqueBera(E.jarque_bera.x);
close('JB', jb.JB, E.jarque_bera.JB); close('JB p', jb.p, E.jarque_bera.p);

const h = S.holm(E.holm.p);
E.holm.adj.forEach((v, i) => close('holm ' + i, h[i], v));
E.t_quantile.forEach((q) => close(`t quantile df=${q.df}`, S.tQuantile(q.p, q.df), q.q, 1e-6));

// sanity: breakpoint finds an obvious kink
const xs = Array.from({ length: 40 }, (_, i) => i), ys = xs.map((x) => (x < 20 ? x : 20 + 3 * (x - 20)));
const bp = S.bestBreakpoint(xs, ys, 5);
checks++; if (!bp || Math.abs(bp.index - 20) > 1 || bp.reduction < 0.9) { failures++; console.log('FAIL breakpoint', bp); }

// sanity: k-means separates two obvious blobs
const pts = []; for (let i = 0; i < 20; i++) pts.push([i * 0.01, i * 0.01]); for (let i = 0; i < 20; i++) pts.push([5 + i * 0.01, 5]);
const km = S.kmeans(pts, 2, { seed: 1 });
checks++; if (new Set(km.labels.slice(0, 20)).size !== 1 || new Set(km.labels.slice(20)).size !== 1 || km.labels[0] === km.labels[39]) { failures++; console.log('FAIL kmeans'); }
checks++; if (S.silhouette(pts, km.labels) < 0.9) { failures++; console.log('FAIL silhouette'); }

console.log(`stats: ${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
