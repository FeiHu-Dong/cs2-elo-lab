/* =========================================================================
 * ELO LAB · CS2 完美世界天梯分析引擎
 * 纯函数、零依赖，可在浏览器与 Node 中运行。
 *
 * 核心模型（均为"可解释的近似模型"，不是官方公式）：
 *  1. 赛前实力模型：把 ELO、阵容纸面、近期状态、经济表现、地图因素分别转成
 *     logit，再合成"预期得分 ES"，并用 12:12 判平规则换算为 胜/平/负 概率。
 *  2. ELO 机制回归：ΔELO = b0 + K·(S-E) + β·(Rating-1) + γ·连胜 + ε
 *  3. 实时胜率：贝叶斯更新每回合胜率 + 剩余回合 DP；12:12 判平。
 *  4. 下一局预测：对对手 ELO、下一局 Rating 做蒙特卡洛模拟。
 * ========================================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EloEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TARGET = 13;

  var MODEL = {
    eloDivisor: 400,
    lineupRatingW: 1.8,
    lineupAdrW: 0.006,
    formRatingW: 0.7,
    momentumW: 0.35,
    econW: 0.65,
    econLogitMax: 1.0,
    mapW: 0.8,
    mapShrinkK: 4,
    live: {
      priorRounds: 18,
      econLogitMax: 0.35,
      sideLogit: 0.08,
      perfW: 0.4,
      perfMax: 0.28,
      rosterPerfW: 0.8,
      rosterPerfMax: 0.5,
      momentumMax: 0.12
    },
    defaults: { K: 30, beta: 14, gamma: 2.5, intercept: 0 },
    labels: {
      elo: 'ELO 基础',
      lineup: '阵容纸面',
      form: '近期状态',
      econ: '经济表现',
      map: '地图因素',
      score: '比分与回合表现',
      side: '当前阵营',
      perf: '选手状态',
      momentum: '近5回合势头'
    }
  };

  /* ------------------------------------------------------------------ 数学 */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function sigmoid(x) {
    if (x >= 0) { var z = Math.exp(-x); return 1 / (1 + z); }
    var z2 = Math.exp(x); return z2 / (1 + z2);
  }
  function logit(p) { p = clamp(p, 1e-6, 1 - 1e-6); return Math.log(p / (1 - p)); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) { if (v === null || v === undefined || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; }
  function sum(arr) { var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i]; return s; }
  function mean(arr) { return arr.length ? sum(arr) / arr.length : null; }
  function std(arr) {
    if (arr.length < 2) return 0;
    var m = mean(arr), s = 0;
    for (var i = 0; i < arr.length; i++) s += (arr[i] - m) * (arr[i] - m);
    return Math.sqrt(s / (arr.length - 1));
  }
  function quantile(sortedAsc, q) {
    if (!sortedAsc.length) return null;
    var pos = (sortedAsc.length - 1) * q, base = Math.floor(pos), rest = pos - base;
    if (base + 1 < sortedAsc.length) return sortedAsc[base] + rest * (sortedAsc[base + 1] - sortedAsc[base]);
    return sortedAsc[base];
  }
  function popcount(x) { var c = 0; while (x) { x &= x - 1; c++; } return c; }
  function round(v, d) { var f = Math.pow(10, d || 0); return Math.round(v * f) / f; }

  /* 可复现随机数（mulberry32） */
  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gaussFrom(rng) {
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* ---------------------------------------------------------- 比分/胜率 DP
   * 完美世界天梯：先到 13 胜；12:12 判平（不进入加时）。
   * outcomeAt(a,b,p) -> [win, draw, loss]
   * ---------------------------------------------------------- */
  function outcomeAt(a, b, p) {
    if (a >= TARGET) return [1, 0, 0];
    if (b >= TARGET) return [0, 0, 1];
    var W = 13, D = 13, L = 13;
    var w = new Array(W + 1), d = new Array(D + 1), l = new Array(L + 1);
    var i, j;
    for (i = 0; i <= W; i++) { w[i] = new Float64Array(L + 1); d[i] = new Float64Array(L + 1); l[i] = new Float64Array(L + 1); }
    // 边界
    for (j = 0; j <= 12; j++) { w[13][j] = 1; }
    for (i = 0; i <= 12; i++) { l[i][13] = 1; }
    // 12:12 平局
    w[12][12] = 0; d[12][12] = 1; l[12][12] = 0;
    for (i = 12; i >= 0; i--) {
      for (j = 12; j >= 0; j--) {
        if (i === 12 && j === 12) continue;
        w[i][j] = p * w[i + 1][j] + (1 - p) * w[i][j + 1];
        d[i][j] = p * d[i + 1][j] + (1 - p) * d[i][j + 1];
        l[i][j] = p * l[i + 1][j] + (1 - p) * l[i][j + 1];
      }
    }
    return [w[a][b], d[a][b], l[a][b]];
  }

  function expectedScoreAt(a, b, p) {
    var o = outcomeAt(a, b, p);
    return o[0] + 0.5 * o[1];
  }

  /* 通用二分：fn(p) 在 p∈(0,1) 单调递增 */
  function solveP(fn, target) {
    var lo = 1e-5, hi = 1 - 1e-5, t = clamp(target, 1e-4, 1 - 1e-4);
    for (var it = 0; it < 38; it++) {
      var mid = (lo + hi) / 2;
      if (fn(mid) < t) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /* 由"预期得分"（胜=1 平=0.5 负=0）反推每回合胜率及胜/平/负概率 */
  function outcomeFromES(es) {
    es = clamp(es, 1e-4, 1 - 1e-4);
    var p = solveP(function (pv) { return expectedScoreAt(0, 0, pv); }, es);
    var o = outcomeAt(0, 0, p);
    return { p: p, win: o[0], draw: o[1], loss: o[2], es: o[0] + 0.5 * o[1] };
  }

  /* 由赛前"胜率"（不含平局的一半）反推每回合胜率 */
  function pFromWinProb(pwin) {
    pwin = clamp(pwin, 1e-4, 1 - 1e-4);
    return solveP(function (pv) { return outcomeAt(0, 0, pv)[0]; }, pwin);
  }

  /* 胜率速查表：logit -> 胜率（含 12:12 判平），加速 Shapley 计算 */
  var WIN_TABLE = (function () {
    var arr = new Float64Array(801);
    for (var i = 0; i <= 800; i++) {
      arr[i] = outcomeFromES(sigmoid(-4 + i * 0.01)).win;
    }
    return arr;
  })();
  function winFromLogit(lg) {
    if (lg <= -4) return 0;
    if (lg >= 4) return 1;
    var x = (lg + 4) * 100, i = Math.floor(x), f = x - i;
    return WIN_TABLE[i] * (1 - f) + WIN_TABLE[Math.min(800, i + 1)] * f;
  }
  var BASE_WIN = winFromLogit(0); // 均势局胜率（约 0.4194，因 12:12 判平）

  /* 终局比分分布 */
  function finalScoreDistribution(a, b, p) {
    var memo = {};
    function rec(x, y) {
      if (x >= TARGET) { var o1 = {}; o1['W' + y] = 1; return o1; }
      if (y >= TARGET) { var o2 = {}; o2['L' + x] = 1; return o2; }
      if (x === 12 && y === 12) { return { 'D': 1 }; }
      var key = x + ',' + y;
      if (memo[key]) return memo[key];
      var rW = rec(x + 1, y), rL = rec(x, y + 1), out = {}, k;
      for (k in rW) out[k] = (out[k] || 0) + p * rW[k];
      for (k in rL) out[k] = (out[k] || 0) + (1 - p) * rL[k];
      memo[key] = out;
      return out;
    }
    var raw = rec(a, b), list = [];
    for (var k in raw) {
      if (k === 'D') { list.push({ key: k, label: '12 : 12 平', us: 12, them: 12, outcome: 'D', prob: raw[k] }); continue; }
      var isW = k.charAt(0) === 'W';
      var oppScore = parseInt(k.slice(1), 10);
      var us = isW ? 13 : oppScore, them = isW ? oppScore : 13;
      list.push({ key: k, label: us + ' : ' + them, us: us, them: them, outcome: isW ? 'W' : 'L', prob: raw[k] });
    }
    list.sort(function (x, y) { return y.prob - x.prob; });
    return list;
  }

  /* ------------------------------------------------------------ 数据整理 */
  function sortMatches(matches) {
    return (matches || []).slice().sort(function (a, b) {
      var ta = String(a.date || ''), tb = String(b.date || '');
      if (ta < tb) return -1;
      if (ta > tb) return 1;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }
  function resultOf(m) { return m.result === 'W' || m.result === 'L' || m.result === 'D' ? m.result : 'L'; }
  function scoreOf(m) { return { us: num(m.scoreUs) || 0, them: num(m.scoreThem) || 0 }; }
  function sValue(result) { return result === 'W' ? 1 : result === 'D' ? 0.5 : 0; }
  function resultFromScore(us, them) {
    us = Number(us); them = Number(them);
    if (us === them) return 'D';
    return us > them ? 'W' : 'L';
  }

  function teamAverages(team) {
    if (!team || !Array.isArray(team.players) || !team.players.length) return null;
    var elos = [], ratings = [], adrs = [];
    team.players.forEach(function (p) {
      if (isNum(p.elo)) elos.push(p.elo);
      if (isNum(p.rating)) ratings.push(p.rating);
      if (isNum(p.adr)) adrs.push(p.adr);
    });
    var sortedR = ratings.slice().sort(function (a, b) { return b - a; });
    return {
      count: team.players.length,
      elo: mean(elos), rating: mean(ratings), adr: mean(adrs),
      top2: mean(sortedR.slice(0, 2)),
      top: sortedR.length ? sortedR[0] : null,
      ratingSd: std(ratings), eloSpread: std(elos)
    };
  }

  /* 历史上下文（某场比赛之前） */
  function contextBefore(sorted, index) {
    var prev = sorted.slice(0, Math.max(0, index));
    var n = prev.length;
    var ratings = [], adrs = [];
    prev.forEach(function (m) { if (isNum(m.rating)) ratings.push(m.rating); if (isNum(m.adr)) adrs.push(m.adr); });
    var recent = prev.slice(-5).reverse(); // 最近在前
    var rw = 0, rv = 0, aw = 0, av = 0;
    recent.forEach(function (m, i) {
      var w = Math.pow(0.8, i);
      if (isNum(m.rating)) { rw += w; rv += w * m.rating; }
      if (isNum(m.adr)) { aw += w; av += w * m.adr; }
    });
    var recentChron = prev.slice(-5);
    var mw = 0, mv = 0;
    recentChron.forEach(function (m, i) {
      var w = 0.2 + 0.2 * i; // 越近权重越大
      var s = resultOf(m) === 'W' ? 1 : resultOf(m) === 'D' ? 0 : -1;
      mw += w; mv += w * s;
    });
    return {
      n: n,
      seasonAvgRating: mean(ratings),
      seasonAvgAdr: mean(adrs),
      rollingRating: rw ? rv / rw : null,
      rollingAdr: aw ? av / aw : null,
      momentum: mw ? mv / mw : 0,
      lastResults: recentChron.map(function (m) { return resultOf(m); }),
      wins: prev.filter(function (m) { return resultOf(m) === 'W'; }).length,
      draws: prev.filter(function (m) { return resultOf(m) === 'D'; }).length
    };
  }

  function mapRecordBefore(sorted, index, map) {
    if (!map) return { n: 0, w: 0, d: 0, l: 0, rate: null };
    var key = String(map).trim().toLowerCase();
    var w = 0, d = 0, l = 0;
    sorted.slice(0, Math.max(0, index)).forEach(function (m) {
      if (String(m.map || '').trim().toLowerCase() !== key) return;
      var r = resultOf(m);
      if (r === 'W') w++; else if (r === 'D') d++; else l++;
    });
    var n = w + d + l;
    return { n: n, w: w, d: d, l: l, rate: n ? (w + 0.5 * d) / n : null };
  }

  /* 连胜场次（该场之前连续赢了多少场） */
  function streakBefore(sorted, index) {
    var c = 0;
    for (var i = index - 1; i >= 0; i--) {
      if (resultOf(sorted[i]) === 'W') c++; else break;
    }
    return c;
  }

  /* 经济指数 */
  function econIndex(e) {
    if (!e) return null;
    var pistolTotal = num(e.pistolTotal), pistolWon = num(e.pistolWon);
    var ecoRounds = num(e.ecoRounds), ecoWins = num(e.ecoWins);
    var forceRounds = num(e.forceRounds), forceWins = num(e.forceWins);
    var equip = num(e.avgEquip);
    var hasAny = (pistolTotal != null && pistolTotal > 0) || (ecoRounds != null && ecoRounds > 0) ||
      (forceRounds != null && forceRounds > 0) || equip != null;
    if (!hasAny) return null;
    var pistolRate = (pistolTotal && pistolTotal > 0 && pistolWon != null) ? pistolWon / pistolTotal : 0.5;
    var ecoConv = (ecoRounds && ecoRounds > 0 && ecoWins != null) ? ecoWins / ecoRounds : 0.25;
    var forceConv = (forceRounds && forceRounds > 0 && forceWins != null) ? forceWins / forceRounds : 0.35;
    var equipV = equip != null ? equip : 4000;
    var parts = {
      pistol: clamp((pistolRate - 0.5) / 0.5, -1.5, 1.5) * 0.35,
      eco: clamp((ecoConv - 0.25) / 0.35, -1.5, 1.5) * 0.25,
      force: clamp((forceConv - 0.35) / 0.4, -1.5, 1.5) * 0.20,
      equip: clamp((equipV - 4000) / 600, -1.5, 1.5) * 0.20
    };
    return {
      score: parts.pistol + parts.eco + parts.force + parts.equip,
      parts: parts,
      pistolRate: pistolRate, ecoConv: ecoConv, forceConv: forceConv, equip: equipV,
      raw: {
        pistolWon: pistolWon, pistolTotal: pistolTotal,
        ecoWins: ecoWins, ecoRounds: ecoRounds,
        forceWins: forceWins, forceRounds: forceRounds
      }
    };
  }

  /* ------------------------------------------------------- 赛前实力模型 */
  function priorComponents(match, sorted, index) {
    var ctx = contextBefore(sorted, index);
    var usAvg = teamAverages(match.us), themAvg = teamAverages(match.them);
    var eloUs = (usAvg && usAvg.elo != null) ? usAvg.elo : (num(match.eloBefore) != null ? num(match.eloBefore) : 1200);
    var eloThem = (themAvg && themAvg.elo != null) ? themAvg.elo : num(match.oppAvgElo);
    var hasOppElo = eloThem != null;
    var eloDiff = hasOppElo ? (eloUs - eloThem) : 0;
    var logitElo = eloDiff * Math.LN10 / MODEL.eloDivisor;

    var ratingUs = (usAvg && usAvg.rating != null) ? usAvg.rating : (num(match.usAvgRating) != null ? num(match.usAvgRating) : (ctx.seasonAvgRating != null ? ctx.seasonAvgRating : 1.0));
    var ratingThem = (themAvg && themAvg.rating != null) ? themAvg.rating : (num(match.themAvgRating) != null ? num(match.themAvgRating) : 1.0);
    var adrUs = (usAvg && usAvg.adr != null) ? usAvg.adr : (num(match.usAvgAdr) != null ? num(match.usAvgAdr) : (ctx.seasonAvgAdr != null ? ctx.seasonAvgAdr : 70));
    var adrThem = (themAvg && themAvg.adr != null) ? themAvg.adr : (num(match.themAvgAdr) != null ? num(match.themAvgAdr) : 70);
    var logitLineup = MODEL.lineupRatingW * (ratingUs - ratingThem) + MODEL.lineupAdrW * (adrUs - adrThem);

    var hasHistory = ctx.n > 0;
    var formRatingUs = (ctx.rollingRating != null ? ctx.rollingRating : (ctx.seasonAvgRating != null ? ctx.seasonAvgRating : 1.0)) - 1.0;
    var formRatingThem = 0;
    var momentumUs = ctx.momentum || 0;
    var logitForm = hasHistory ? (MODEL.formRatingW * (formRatingUs - formRatingThem) + MODEL.momentumW * momentumUs) : 0;

    var econUs = econIndex(match.us && match.us.econ), econThem = econIndex(match.them && match.them.econ);
    var hasEcon = !!(econUs && econThem);
    var logitEcon = hasEcon ? clamp(MODEL.econW * (econUs.score - econThem.score), -MODEL.econLogitMax, MODEL.econLogitMax) : 0;

    var mapRec = mapRecordBefore(sorted, index, match.map);
    var hasMap = mapRec.n > 0;
    var logitMap = hasMap ? MODEL.mapW * (mapRec.rate - 0.5) * (mapRec.n / (mapRec.n + MODEL.mapShrinkK)) : 0;

    var components = [
      {
        key: 'elo', label: MODEL.labels.elo, logit: logitElo, available: hasOppElo,
        data: { eloUs: eloUs, eloThem: eloThem, diff: eloDiff },
        detail: hasOppElo ? ('我方 ' + Math.round(eloUs) + ' vs 对手 ' + Math.round(eloThem) + '（' + (eloDiff >= 0 ? '+' : '') + Math.round(eloDiff) + '）') : '对手 ELO 未录入，按同分处理'
      },
      {
        key: 'lineup', label: MODEL.labels.lineup, logit: logitLineup, available: true,
        data: { ratingUs: ratingUs, ratingThem: ratingThem, adrUs: adrUs, adrThem: adrThem },
        detail: 'Rating ' + ratingUs.toFixed(2) + ' vs ' + ratingThem.toFixed(2) + ' · ADR ' + Math.round(adrUs) + ' vs ' + Math.round(adrThem)
      },
      {
        key: 'form', label: MODEL.labels.form, logit: logitForm, available: hasHistory,
        data: { formRatingUs: formRatingUs, momentum: momentumUs, rollingRating: ctx.rollingRating },
        detail: hasHistory ? ('近5局 Rating ' + (ctx.rollingRating != null ? ctx.rollingRating.toFixed(2) : '--') + ' · 势头 ' + (momentumUs >= 0 ? '+' : '') + momentumUs.toFixed(2)) : '暂无历史样本，按中性处理'
      },
      {
        key: 'econ', label: MODEL.labels.econ, logit: logitEcon, available: hasEcon,
        data: { us: econUs, them: econThem },
        detail: hasEcon ? ('手枪 ' + (econUs.raw.pistolWon || 0) + '/' + (econUs.raw.pistolTotal || 0) + ' vs ' + (econThem.raw.pistolWon || 0) + '/' + (econThem.raw.pistolTotal || 0) + ' · 装备 $' + Math.round(econUs.equip) + ' vs $' + Math.round(econThem.equip)) : '经济数据未录入，按中性处理'
      },
      {
        key: 'map', label: MODEL.labels.map, logit: logitMap, available: hasMap,
        data: { map: match.map, record: mapRec },
        detail: hasMap ? ((match.map || '该地图') + ' 赛前 ' + mapRec.w + '胜' + mapRec.d + '平' + mapRec.l + '负') : ((match.map || '该地图') + ' 赛前无样本')
      }
    ];
    var totalLogit = sum(components.map(function (c) { return c.logit; }));
    var preLogit = totalLogit - logitEcon;
    return {
      components: components,
      totalLogit: totalLogit,
      preLogit: preLogit,
      ctx: ctx,
      usAvg: usAvg,
      themAvg: themAvg,
      eloUs: eloUs,
      eloThem: eloThem,
      hasOppElo: hasOppElo,
      hasEcon: hasEcon,
      hasHistory: hasHistory
    };
  }

  /* Shapley 归因（对胜率 Pwin）：返回每个分量的百分点贡献 */
  function shapleyWin(logits) {
    var n = logits.length, N = 1 << n, fact = [1, 1, 2, 6, 24, 120, 720];
    var v = new Float64Array(N), mask, i, s;
    for (mask = 0; mask < N; mask++) {
      s = 0;
      for (i = 0; i < n; i++) if (mask & (1 << i)) s += logits[i];
      v[mask] = winFromLogit(s);
    }
    var phi = new Array(n);
    for (i = 0; i < n; i++) {
      var acc = 0;
      for (mask = 0; mask < N; mask++) {
        if (mask & (1 << i)) continue;
        var sz = popcount(mask);
        acc += (fact[sz] * fact[n - sz - 1] / fact[n]) * (v[mask | (1 << i)] - v[mask]);
      }
      phi[i] = acc;
    }
    return phi;
  }

  /* ----------------------------------------------------------- 线性回归 */
  function solveLinear(A, b) {
    // 高斯消元（部分主元），A 为 n×n 数组的数组
    var n = b.length, M = A.map(function (row, i) { return row.slice().concat([b[i]]); });
    for (var col = 0; col < n; col++) {
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-10) return null;
      var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      for (var r2 = col + 1; r2 < n; r2++) {
        var f = M[r2][col] / M[col][col];
        for (var c = col; c <= n; c++) M[r2][c] -= f * M[col][c];
      }
    }
    var x = new Array(n).fill(0);
    for (var i = n - 1; i >= 0; i--) {
      var acc = M[i][n];
      for (var j = i + 1; j < n; j++) acc -= M[i][j] * x[j];
      x[i] = acc / M[i][i];
    }
    return x;
  }
  function invertMatrix(A) {
    var n = A.length, M = A.map(function (row, i) {
      var id = new Array(n).fill(0); id[i] = 1; return row.concat(id);
    });
    for (var col = 0; col < n; col++) {
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-10) return null;
      var tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      var dv = M[col][col];
      for (var c = 0; c < 2 * n; c++) M[col][c] /= dv;
      for (var r2 = 0; r2 < n; r2++) {
        if (r2 === col) continue;
        var f = M[r2][col];
        for (var c2 = 0; c2 < 2 * n; c2++) M[r2][c2] -= f * M[col][c2];
      }
    }
    return M.map(function (row) { return row.slice(n); });
  }
  function corr(xs, ys) {
    if (xs.length < 3 || xs.length !== ys.length) return null;
    var mx = mean(xs), my = mean(ys), sxy = 0, sxx = 0, syy = 0;
    for (var i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) * (xs[i] - mx); syy += (ys[i] - my) * (ys[i] - my); }
    if (sxx < 1e-12 || syy < 1e-12) return null;
    return sxy / Math.sqrt(sxx * syy);
  }

  /* 为每场比赛生成回归特征 */
  function regressionRows(sorted) {
    return sorted.map(function (m, i) {
      var ctx = contextBefore(sorted, i);
      var usAvg = teamAverages(m.us), themAvg = teamAverages(m.them);
      var eloUs = (usAvg && usAvg.elo != null) ? usAvg.elo : (num(m.eloBefore) != null ? num(m.eloBefore) : 1200);
      var eloThem = (themAvg && themAvg.elo != null) ? themAvg.elo : num(m.oppAvgElo);
      var hasOpp = eloThem != null;
      var E = hasOpp ? 1 / (1 + Math.pow(10, -(eloUs - eloThem) / MODEL.eloDivisor)) : 0.5;
      var res = resultOf(m);
      var S = sValue(res);
      var delta = (num(m.eloAfter) != null && num(m.eloBefore) != null) ? num(m.eloAfter) - num(m.eloBefore) : null;
      var streak = res === 'W' ? Math.min(3, streakBefore(sorted, i)) : 0;
      return {
        id: m.id, result: res, S: S, E: E, hasOpp: hasOpp, delta: delta,
        x1: S - E, x2: (num(m.rating) != null ? num(m.rating) : 1.0) - 1.0, x3: streak,
        rating: num(m.rating), we: num(m.we), map: m.map, party: m.party, date: m.date
      };
    });
  }

  /* ELO 机制回归：Δ = b0 + K(S-E) + β(Rating-1) + γ·连胜 */
  function fitEloModel(matches) {
    var sorted = sortMatches(matches);
    var rows = regressionRows(sorted).filter(function (r) { return r.delta != null; });
    var n = rows.length;
    var hasOppRatio = n ? rows.filter(function (r) { return r.hasOpp; }).length / n : 0;
    var fallback = {
      available: false, n: n, K: MODEL.defaults.K, beta: MODEL.defaults.beta, gamma: MODEL.defaults.gamma,
      intercept: MODEL.defaults.intercept, r2: null, residSd: null, se: null,
      hasOppRatio: hasOppRatio, rows: rows, usedDefault: true
    };
    if (n < 8) return fallback;

    var p = 4;
    var XtX = [], Xty = [], i, j, k;
    for (i = 0; i < p; i++) { XtX.push(new Array(p).fill(0)); Xty.push(0); }
    rows.forEach(function (r) {
      var x = [1, r.x1, r.x2, r.x3], y = r.delta;
      for (i = 0; i < p; i++) {
        Xty[i] += x[i] * y;
        for (j = 0; j < p; j++) XtX[i][j] += x[i] * x[j];
      }
    });
    var coef = solveLinear(XtX, Xty);
    if (!coef) return fallback;
    // 防止共线性导致荒谬系数
    if (!isFinite(coef[1]) || Math.abs(coef[1]) > 120 || !isFinite(coef[2]) || Math.abs(coef[2]) > 80) return fallback;

    var ybar = mean(rows.map(function (r) { return r.delta; }));
    var sse = 0, sst = 0;
    rows.forEach(function (r) {
      var pred = coef[0] + coef[1] * r.x1 + coef[2] * r.x2 + coef[3] * r.x3;
      sse += (r.delta - pred) * (r.delta - pred);
      sst += (r.delta - ybar) * (r.delta - ybar);
    });
    var r2 = sst > 1e-9 ? 1 - sse / sst : null;
    var sigma2 = n > p ? sse / (n - p) : 0;
    var inv = invertMatrix(XtX);
    var se = null;
    if (inv) se = [0, 1, 2, 3].map(function (idx) { return Math.sqrt(Math.max(0, sigma2 * inv[idx][idx])); });

    return {
      available: true, n: n, K: coef[1], beta: coef[2], gamma: coef[3], intercept: coef[0],
      r2: r2, residSd: Math.sqrt(sigma2), se: se, hasOppRatio: hasOppRatio, rows: rows, usedDefault: false,
      corrDeltaX1: corr(rows.map(function (r) { return r.x1; }), rows.map(function (r) { return r.delta; })),
      corrDeltaX2: corr(rows.map(function (r) { return r.x2; }), rows.map(function (r) { return r.delta; })),
      corrRatingWE: corr(rows.filter(function (r) { return r.rating != null && r.we != null; }).map(function (r) { return r.rating; }), rows.filter(function (r) { return r.rating != null && r.we != null; }).map(function (r) { return r.we; }))
    };
  }

  /* ----------------------------------------------------------- 单局复盘 */
  function analyzeMatch(match, allMatches) {
    var sorted = sortMatches(allMatches);
    var index = -1;
    for (var i = 0; i < sorted.length; i++) if (sorted[i].id === match.id) { index = i; break; }
    if (index < 0) { sorted.push(match); sorted = sortMatches(sorted); index = sorted.length - 1; }

    var prior = priorComponents(match, sorted, index);
    var logits = prior.components.map(function (c) { return c.logit; });
    var phi = shapleyWin(logits);
    var total = outcomeFromES(sigmoid(prior.totalLogit));
    var preOnly = outcomeFromES(sigmoid(prior.preLogit));
    var breakdown = prior.components.map(function (c, idx) {
      return {
        key: c.key, label: c.label, logit: c.logit, detail: c.detail, available: c.available,
        pp: phi[idx] * 100
      };
    });

    var res = resultOf(match);
    var actualS = sValue(res);
    var baseWin = preOnly.win;
    var upset = actualS - preOnly.es; // >0 超预期，<0 低于预期
    var verdict;
    if (res === 'W' && baseWin < 0.35) verdict = { key: 'upset', title: '以弱胜强', text: '赛前基础胜率仅 ' + (baseWin * 100).toFixed(1) + '%，属于低概率取胜。' };
    else if (res === 'L' && baseWin > 0.55) verdict = { key: 'choke', title: '被对手爆冷', text: '赛前基础胜率 ' + (baseWin * 100).toFixed(1) + '%，纸面占优但未能兑现。' };
    else if (res === 'D') verdict = { key: 'draw', title: '势均力敌', text: '双方 12:12 战平，ELO 未发生变化。' };
    else if (res === 'W') verdict = { key: 'expected', title: '符合预期', text: '赛前基础胜率 ' + (baseWin * 100).toFixed(1) + '%，顺利拿下。' };
    else verdict = { key: 'expected', title: '符合预期', text: '赛前基础胜率 ' + (baseWin * 100).toFixed(1) + '%，失利在模型预期之内。' };

    // 个人表现 vs 赛前赛季均值
    var ctx = prior.ctx;
    var perf = {
      kda: [num(match.kills) || 0, num(match.deaths) || 0, num(match.assists) || 0],
      kd: (num(match.deaths) || 0) > 0 ? (num(match.kills) || 0) / num(match.deaths) : (num(match.kills) || 0),
      adr: num(match.adr), rating: num(match.rating), rws: num(match.rws), we: num(match.we),
      season: { rating: ctx.seasonAvgRating, adr: ctx.seasonAvgAdr }
    };

    // ELO 结算复盘（用排除本局后的数据拟合，避免自证）
    var others = sorted.filter(function (m) { return m.id !== match.id; });
    var fit = fitEloModel(others);
    var streak = res === 'W' ? Math.min(3, streakBefore(sorted, index)) : 0;
    var row = null;
    for (var r = 0; r < fit.rows.length; r++) if (fit.rows[r].id === match.id) row = fit.rows[r];
    if (!row) row = regressionRows(sorted)[index];
    var E = row.E, rating = row.rating != null ? row.rating : 1.0;
    var actualDelta = (num(match.eloAfter) != null && num(match.eloBefore) != null) ? num(match.eloAfter) - num(match.eloBefore) : null;
    var parts = {
      base: fit.K * (actualS - E),
      perf: fit.beta * (rating - 1.0),
      streak: fit.gamma * streak,
      other: 0
    };
    var expectedDelta = parts.base + parts.perf + parts.streak + fit.intercept;
    parts.other = actualDelta != null ? actualDelta - expectedDelta : 0;
    var eloReview = {
      available: actualDelta != null,
      fit: fit, E: E, actualDelta: actualDelta, expectedDelta: expectedDelta,
      parts: parts, intercept: fit.intercept,
      deltaIfWin: fit.intercept + fit.K * (1 - E) + fit.beta * (rating - 1.0) + fit.gamma * Math.min(3, streakBefore(sorted, index)),
      deltaIfLoss: fit.intercept + fit.K * (0 - E) + fit.beta * (rating - 1.0),
      streakUnits: streak,
      hasOpp: row.hasOpp
    };

    return {
      match: match, index: index,
      prior: prior, breakdown: breakdown, baseRate: BASE_WIN,
      outcome: total, preOnly: preOnly,
      verdict: verdict, upset: upset,
      perf: perf, eloReview: eloReview,
      econ: { us: econIndex(match.us && match.us.econ), them: econIndex(match.them && match.them.econ) },
      teams: {
        us: { avg: prior.usAvg, players: (match.us && match.us.players) || [], econ: match.us && match.us.econ },
        them: { avg: prior.themAvg, players: (match.them && match.them.players) || [], econ: match.them && match.them.econ }
      }
    };
  }

  /* ------------------------------------------------- 选手级实时数据聚合
   * 每名选手：rating（本局 Rating Pro，默认 1.00）、adr（可选）、kills/deaths（可选）、elo（可选）
   * 选手表现分 = 0.60×Rating + 0.25×ADR 折算 + 0.15×K/D 折算（缺项自动回退到 Rating）
   * 队伍状态指数 = 0.65×全队平均 + 0.35×队内前二平均（体现"大腿"效应）
   * ------------------------------------------------- */
  function playerPerf(p) {
    p = p || {};
    var rating = isNum(p.rating) ? clamp(p.rating, 0.2, 3.0) : 1.0;
    var hasAdr = isNum(p.adr);
    var hasKd = isNum(p.kills) && isNum(p.deaths);
    var kd = null;
    if (hasKd) kd = p.deaths > 0 ? p.kills / p.deaths : clamp(p.kills, 0, 5);
    var adrPart = hasAdr ? clamp(1 + (p.adr - 70) * 0.008, 0.5, 2.0) : rating;
    var kdProxy = hasKd ? clamp(0.55 + 0.55 * kd, 0.4, 2.2) : rating;
    var wR = 0.60, wA = hasAdr ? 0.25 : 0, wK = hasKd ? 0.15 : 0;
    var total = wR + wA + wK;
    var perf = clamp((wR * rating + wA * adrPart + wK * kdProxy) / total, 0.3, 2.5);
    return { rating: rating, adrPart: adrPart, kd: kd, kdProxy: kdProxy, perf: perf, hasAdr: hasAdr, hasKd: hasKd };
  }

  function aggregateRoster(players) {
    var arr = Array.isArray(players) ? players.slice(0, 5) : [];
    var perfs = [], elos = [], ratings = [], adrs = [], kds = [], detail = [];
    for (var i = 0; i < 5; i++) {
      var p = arr[i] || {};
      var pp = playerPerf(p);
      detail.push(pp);
      perfs.push(pp.perf);
      if (isNum(p.elo)) elos.push(p.elo);
      if (isNum(p.rating)) ratings.push(p.rating);
      if (isNum(p.adr)) adrs.push(p.adr);
      if (pp.kd != null) kds.push(pp.kd);
    }
    var sorted = perfs.slice().sort(function (a, b) { return b - a; });
    var meanPerf = sum(perfs) / 5;
    var top2 = (sorted[0] + sorted[1]) / 2;
    return {
      count: arr.length,
      eloCount: elos.length, eloAvg: elos.length ? mean(elos) : null,
      ratingCount: ratings.length, ratingAvg: ratings.length ? mean(ratings) : null,
      adrCount: adrs.length, adrAvg: adrs.length ? mean(adrs) : null,
      kdAvg: kds.length ? mean(kds) : null,
      perfAvg: meanPerf, top2Perf: top2, bestPerf: sorted[0], worstPerf: sorted[4],
      perfIndex: 0.65 * meanPerf + 0.35 * top2,
      detail: detail
    };
  }

  /* 选手级实时状态：状态指数差、选手状态 logit、以及"按双方选手平均 ELO 估算的赛前基准" */
  function rosterLiveState(usPlayers, themPlayers) {
    var us = aggregateRoster(usPlayers), them = aggregateRoster(themPlayers);
    var perfDiff = us.perfIndex - them.perfIndex;
    var perfShift = clamp(perfDiff * MODEL.live.rosterPerfW, -MODEL.live.rosterPerfMax, MODEL.live.rosterPerfMax);
    var prior;
    if (us.eloCount >= 3 && them.eloCount >= 3 && us.eloAvg != null && them.eloAvg != null) {
      var diff = us.eloAvg - them.eloAvg;
      var es = 1 / (1 + Math.pow(10, -diff / MODEL.eloDivisor));
      var out = outcomeFromES(es);
      prior = { available: true, eloUs: us.eloAvg, eloThem: them.eloAvg, diff: diff, es: es, outcome: out, eloCountUs: us.eloCount, eloCountThem: them.eloCount };
    } else {
      prior = { available: false, eloCountUs: us.eloCount, eloCountThem: them.eloCount };
    }
    return { us: us, them: them, perfDiff: perfDiff, perfShift: perfShift, prior: prior };
  }

  /* ------------------------------------------------- 赛前预测（基于 10 名选手总数据）
   * 只使用个人主页的赛季总数据（完美战力 / 赛季 Rating / WE / ADR / 爆头率 / 赛季胜率 / 火力）。
   * 注意：观将台每行的 KDA / 胜负平 / Rating Pro / WE 是"本局实时数据"，不属于赛前信息，绝不进入本模型。
   * 每名选手先算综合评分 ovr（0-100，50 为平均），再算队伍综合指数（65% 全队平均 + 35% 队内前二），
   * 双方指数差经 logit 映射为赛前预期得分 ES，再按 12:12 判平换算 胜/平/负 与最可能比分。
   * ------------------------------------------------- */
  var PRE_DEFAULT_WEIGHTS = { score: 26, seasonRating: 23, we: 14, adr: 14, fire: 10, hs: 6, winRate: 7 };
  var PRE_LABELS = { score: '平均战力', seasonRating: '赛季 Rating', we: 'WE', adr: 'ADR', hs: '爆头率', winRate: '赛季胜率', fire: '火力' };
  var PRE_RANGES = { score: 200, seasonRating: 0.3, we: 1.5, adr: 15, hs: 12, winRate: 20, fire: 20 };

  function normalizePreSettings(settings) {
    settings = settings || {};
    var w = {}, sum = 0;
    for (var k in PRE_DEFAULT_WEIGHTS) {
      var raw = (settings.weights && settings.weights[k] != null && isFinite(Number(settings.weights[k]))) ? Number(settings.weights[k]) : PRE_DEFAULT_WEIGHTS[k];
      w[k] = Math.max(0, raw);
      sum += w[k];
    }
    if (sum <= 0) {
      w = {}; sum = 0;
      for (var k2 in PRE_DEFAULT_WEIGHTS) { w[k2] = PRE_DEFAULT_WEIGHTS[k2]; sum += w[k2]; }
    }
    return {
      weights: w, weightSum: sum,
      avgW: isNum(settings.avgW) ? clamp(settings.avgW, 0.5, 1) : 0.65,
      scale: isNum(settings.scale) ? clamp(settings.scale, 4, 20) : 9,
      shrinkK: isNum(settings.shrinkK) ? clamp(settings.shrinkK, 0, 60) : 0,
      showSubs: !!settings.showSubs
    };
  }

  function playerOverall(p, cfg) {
    cfg = cfg || normalizePreSettings(null);
    p = p || {};
    var ex = (p.extra && typeof p.extra === 'object') ? p.extra : {};
    var raw = {
      score: isNum(p.elo) ? p.elo : null,
      seasonRating: isNum(ex.seasonRating) ? ex.seasonRating : (isNum(p.seasonRating) ? p.seasonRating : null),
      we: isNum(ex.we) ? ex.we : null,
      adr: isNum(p.adr) ? p.adr : null,
      hs: isNum(ex.hs) ? ex.hs : null,
      winRate: isNum(ex.winRate) ? ex.winRate : null,
      fire: isNum(ex.fire) ? ex.fire : null,
      matches: isNum(ex.matches) ? ex.matches : null
    };
    var subs = {};
    if (raw.score != null) subs.score = clamp(50 + (raw.score - 2000) / 4, 5, 95);
    if (raw.seasonRating != null) subs.seasonRating = clamp(50 + (raw.seasonRating - 1.08) * 100, 5, 95);
    if (raw.we != null) subs.we = clamp(50 + (raw.we - 9.2) * 30, 5, 95);
    if (raw.adr != null) subs.adr = clamp(50 + (raw.adr - 78) * 1.2, 5, 95);
    if (raw.hs != null) subs.hs = clamp(50 + (raw.hs - 48) * 1.0, 5, 95);
    if (raw.winRate != null) subs.winRate = clamp(50 + (raw.winRate - 56) * 1.0, 5, 95);
    if (raw.fire != null) subs.fire = clamp(50 + (raw.fire - 62) * 0.9, 5, 95);
    var wsum = 0, acc = 0, used = {};
    for (var k in cfg.weights) {
      if (subs[k] != null && cfg.weights[k] > 0) { wsum += cfg.weights[k]; acc += cfg.weights[k] * subs[k]; used[k] = cfg.weights[k]; }
    }
    var ovr = wsum > 0 ? acc / wsum : 50;
    // 低场次收缩：赛季场次越少，综合评分越向 50 中性收缩（K=0 时关闭）
    var shrinkConf = 1;
    if (cfg.shrinkK > 0 && raw.matches != null) {
      shrinkConf = raw.matches / (raw.matches + cfg.shrinkK);
      ovr = 50 + (ovr - 50) * shrinkConf;
    }
    var hasProfile = raw.seasonRating != null || raw.we != null || raw.adr != null || raw.hs != null || raw.winRate != null || raw.fire != null;
    return {
      name: p.name || '', ovr: clamp(ovr, 5, 95), subs: subs, used: used, raw: raw,
      hasProfile: hasProfile, tags: (ex.tags && ex.tags.length) ? ex.tags.slice() : [],
      present: !!(p.name || isNum(p.elo) || (p.extra && Object.keys(p.extra).length)),
      shrinkConf: shrinkConf
    };
  }

  function teamPreAggregate(players, cfg) {
    cfg = cfg || normalizePreSettings(null);
    var arr = Array.isArray(players) ? players.slice(0, 5) : [];
    var rows = [];
    for (var i = 0; i < 5; i++) rows.push(playerOverall(arr[i] || {}, cfg));
    var present = rows.filter(function (r) { return r.present; });
    var ovrs = rows.map(function (r) { return r.present ? r.ovr : 50; });
    var sorted = ovrs.slice().sort(function (a, b) { return b - a; });
    var meanOvr = mean(ovrs);
    var top2 = (sorted[0] + sorted[1]) / 2;
    var teamIndex = cfg.avgW * meanOvr + (1 - cfg.avgW) * top2;
    function avgRaw(key) {
      var vals = [];
      present.forEach(function (r) { if (r.raw[key] != null) vals.push(r.raw[key]); });
      return vals.length ? mean(vals) : null;
    }
    var byOvr = present.slice().sort(function (a, b) { return b.ovr - a.ovr; });
    return {
      players: rows, presentCount: present.length,
      profileCount: present.filter(function (r) { return r.hasProfile; }).length,
      avgOvr: meanOvr, top2Ovr: top2, teamIndex: teamIndex,
      avgScore: avgRaw('score'), avgSeasonRating: avgRaw('seasonRating'), avgWe: avgRaw('we'),
      avgAdr: avgRaw('adr'), avgHs: avgRaw('hs'), avgWinRate: avgRaw('winRate'), avgFire: avgRaw('fire'),
      avgMatches: avgRaw('matches'), minMatches: present.reduce(function (m, r) { return r.raw.matches != null ? Math.min(m, r.raw.matches) : m; }, Infinity),
      maxMatches: present.reduce(function (m, r) { return r.raw.matches != null ? Math.max(m, r.raw.matches) : m; }, 0),
      best: byOvr[0] || null, worst: byOvr.length ? byOvr[byOvr.length - 1] : null
    };
  }

  function preMatchAnalysis(usPlayers, themPlayers, settings) {
    var cfg = normalizePreSettings(settings);
    var us = teamPreAggregate(usPlayers, cfg), them = teamPreAggregate(themPlayers, cfg);
    var diff = us.teamIndex - them.teamIndex;
    var logit = clamp(diff / cfg.scale, -1.3, 1.3);
    var es = sigmoid(logit);
    var outcome = outcomeFromES(es);
    var pRound = pFromWinProb(outcome.win);
    var dist = finalScoreDistribution(0, 0, pRound);
    var expRounds = 0;
    dist.forEach(function (d) { expRounds += d.prob * (d.us + d.them); });
    var topScores = dist.slice(0, 5);
    var bestWin = null;
    for (var i = 0; i < topScores.length; i++) if (topScores[i].outcome === 'W') { bestWin = topScores[i]; break; }
    var verdict, verdictKey;
    if (es >= 0.62) { verdict = '我方明显占优'; verdictKey = 'us-strong'; }
    else if (es >= 0.54) { verdict = '我方略占上风'; verdictKey = 'us'; }
    else if (es > 0.46) { verdict = '势均力敌'; verdictKey = 'even'; }
    else if (es > 0.38) { verdict = '对方略占上风'; verdictKey = 'them'; }
    else { verdict = '对方明显占优'; verdictKey = 'them-strong'; }
    var factors = [
      { key: 'ovr', label: '综合评分', us: us.teamIndex, them: them.teamIndex, fmt: 1, range: 10 },
      { key: 'score', label: PRE_LABELS.score, us: us.avgScore, them: them.avgScore, fmt: 0, range: PRE_RANGES.score },
      { key: 'seasonRating', label: PRE_LABELS.seasonRating, us: us.avgSeasonRating, them: them.avgSeasonRating, fmt: 2, range: PRE_RANGES.seasonRating },
      { key: 'we', label: PRE_LABELS.we, us: us.avgWe, them: them.avgWe, fmt: 1, range: PRE_RANGES.we },
      { key: 'adr', label: PRE_LABELS.adr, us: us.avgAdr, them: them.avgAdr, fmt: 0, range: PRE_RANGES.adr },
      { key: 'hs', label: PRE_LABELS.hs, us: us.avgHs, them: them.avgHs, fmt: 1, range: PRE_RANGES.hs, unit: '%' },
      { key: 'winRate', label: PRE_LABELS.winRate, us: us.avgWinRate, them: them.avgWinRate, fmt: 0, range: PRE_RANGES.winRate, unit: '%' },
      { key: 'fire', label: PRE_LABELS.fire, us: us.avgFire, them: them.avgFire, fmt: 0, range: PRE_RANGES.fire }
    ];
    factors.forEach(function (f) {
      f.diff = (f.us != null && f.them != null) ? f.us - f.them : null;
    });
    return {
      us: us, them: them, settings: cfg,
      diff: { teamIndex: diff, logit: logit, es: es },
      outcome: outcome, pRound: pRound, topScores: topScores, bestWinScore: bestWin, expectedRounds: expRounds,
      verdict: verdict, verdictKey: verdictKey, factors: factors
    };
  }

  /* ----------------------------------------------------------- 实时胜率 */
  function liveAnalysis(state) {
    var a = clamp(Math.round(Number(state.a) || 0), 0, 12);
    var b = clamp(Math.round(Number(state.b) || 0), 0, 12);
    var p0 = clamp(Number(state.p0) || 0.42, 0.005, 0.995);
    var pBase0 = pFromWinProb(p0);
    var k = MODEL.live.priorRounds;
    var pBayes = (k * pBase0 + a) / (k + a + b);
    var baseShift = logit(pBayes) - logit(pBase0);

    var econDiff = Number(state.econDiff) || 0;
    var econShift = clamp(econDiff / 10000, -1, 1) * MODEL.live.econLogitMax;
    var side = state.side === 'CT' || state.side === 'T' ? state.side : 'none';
    var sideShift = side === 'CT' ? MODEL.live.sideLogit : side === 'T' ? -MODEL.live.sideLogit : 0;
    // 选手状态：优先使用由 10 名选手聚合得到的 perfShift；否则回退到旧的双方 Rating 差值
    var perfShift = 0;
    if (isNum(state.perfShift)) {
      perfShift = clamp(state.perfShift, -MODEL.live.rosterPerfMax, MODEL.live.rosterPerfMax);
    } else {
      var myR = num(state.myRating), oppR = num(state.oppRating);
      if (myR != null || oppR != null) {
        var dr = (myR != null ? myR : 1.0) - (oppR != null ? oppR : 1.0);
        perfShift = clamp(dr * MODEL.live.perfW, -MODEL.live.perfMax, MODEL.live.perfMax);
      }
    }
    var mom = Array.isArray(state.momentum) ? state.momentum.slice(-5) : [];
    var mw = 0, mv = 0;
    mom.forEach(function (v, i) { var w = 0.2 + 0.2 * i; mw += w; mv += w * clamp(Number(v) || 0, -1, 1); });
    var momentumShift = mw ? (mv / mw) * MODEL.live.momentumMax : 0;

    var adj = [
      { key: 'econ', label: MODEL.labels.econ, shift: econShift },
      { key: 'side', label: MODEL.labels.side, shift: sideShift },
      { key: 'perf', label: MODEL.labels.perf, shift: perfShift },
      { key: 'momentum', label: MODEL.labels.momentum, shift: momentumShift }
    ];
    var logitBayes = logit(pBayes);
    var totalLogit = logitBayes + econShift + sideShift + perfShift + momentumShift;
    var pRound = clamp(sigmoid(totalLogit), 0.04, 0.94);
    var o = outcomeAt(a, b, pRound);
    var liveWin = o[0];
    var baseAtScore = outcomeAt(a, b, pBayes)[0];
    var scoreEffect = baseAtScore - p0;

    // 其他四项的 Shapley（以"仅按比分更新"为基准）
    var nAdj = adj.length, N = 1 << nAdj, fact = [1, 1, 2, 6, 24];
    function vAt(mask) {
      var s = logitBayes;
      for (var i = 0; i < nAdj; i++) if (mask & (1 << i)) s += adj[i].shift;
      return outcomeAt(a, b, sigmoid(s))[0];
    }
    var vv = new Float64Array(N);
    for (var mask = 0; mask < N; mask++) vv[mask] = vAt(mask);
    var adjPhi = new Array(nAdj);
    for (var i2 = 0; i2 < nAdj; i2++) {
      var acc = 0;
      for (var m2 = 0; m2 < N; m2++) {
        if (m2 & (1 << i2)) continue;
        var sz = popcount(m2);
        acc += (fact[sz] * fact[nAdj - sz - 1] / fact[nAdj]) * (vv[m2 | (1 << i2)] - vv[m2]);
      }
      adjPhi[i2] = acc;
    }
    var breakdown = [{ key: 'score', label: MODEL.labels.score, pp: scoreEffect * 100, shift: baseShift, available: true, detail: '比分 ' + a + ':' + b }];
    adj.forEach(function (x, idx) {
      breakdown.push({ key: x.key, label: x.label, pp: adjPhi[idx] * 100, shift: x.shift, available: true, detail: '' });
    });

    var nextIfWin = a >= 12 ? outcomeAt(13, b, pRound)[0] : outcomeAt(a + 1, b, pRound)[0];
    var nextIfLose = outcomeAt(a, b + 1, pRound)[0];
    var dist = finalScoreDistribution(a, b, pRound);
    var isDraw = a === 12 && b === 12;

    return {
      a: a, b: b, p0: p0, pBase0: pBase0, pBayes: pBayes, pRound: pRound,
      logitBayes: logitBayes, totalLogit: totalLogit,
      outcome: { win: o[0], draw: o[1], loss: o[2] },
      liveWin: liveWin, delta: liveWin - p0,
      baseAtScore: baseAtScore,
      breakdown: breakdown,
      shifts: { base: baseShift, econ: econShift, side: sideShift, perf: perfShift, momentum: momentumShift },
      nextIfWin: nextIfWin, nextIfLoss: nextIfLose,
      scoreDist: dist.slice(0, 6),
      isDraw: isDraw,
      toWin: Math.max(0, TARGET - a), oppToWin: Math.max(0, TARGET - b)
    };
  }

  /* 赛前胜率（无经济/地图的简化先验，用于实时页与下一局预测） */
  function nextPrior(sorted, opts) {
    opts = opts || {};
    var n = sorted.length;
    var lastElo = n && num(sorted[n - 1].eloAfter) != null ? num(sorted[n - 1].eloAfter) : 1200;
    var ctx = contextBefore(sorted, n);
    var ratings = sorted.map(function (m) { return num(m.rating); }).filter(function (v) { return v != null; });
    var adrs = sorted.map(function (m) { return num(m.adr); }).filter(function (v) { return v != null; });
    var seasonRating = ratings.length ? mean(ratings) : 1.0;
    var seasonAdr = adrs.length ? mean(adrs) : 70;
    var recentRating = ctx.rollingRating != null ? ctx.rollingRating : seasonRating;
    var oppElo = opts.oppElo != null ? Number(opts.oppElo) : lastElo;
    var myLineupRating = opts.myLineupRating != null ? Number(opts.myLineupRating) : seasonRating;
    var oppLineupRating = opts.oppLineupRating != null ? Number(opts.oppLineupRating) : 1.0;
    var myAdr = opts.myAdr != null ? Number(opts.myAdr) : seasonAdr;
    var oppAdr = opts.oppAdr != null ? Number(opts.oppAdr) : 70;
    var formRating = recentRating - 1.0;
    var momentum = ctx.momentum || 0;

    var logitElo = (lastElo - oppElo) * Math.LN10 / MODEL.eloDivisor;
    var logitLineup = MODEL.lineupRatingW * (myLineupRating - oppLineupRating) + MODEL.lineupAdrW * (myAdr - oppAdr);
    var logitForm = n ? (MODEL.formRatingW * formRating + MODEL.momentumW * momentum) : 0;
    var total = logitElo + logitLineup + logitForm;
    var out = outcomeFromES(sigmoid(total));
    var streak = 0;
    for (var i = n - 1; i >= 0; i--) { if (resultOf(sorted[i]) === 'W') streak++; else break; }
    return {
      elo: lastElo, oppElo: oppElo, seasonRating: seasonRating, seasonAdr: seasonAdr,
      recentRating: recentRating, formRating: formRating, momentum: momentum,
      streak: streak, streakUnits: Math.min(3, streak),
      logitElo: logitElo, logitLineup: logitLineup, logitForm: logitForm, totalLogit: total,
      outcome: out
    };
  }

  /* ------------------------------------------------------- 全局分析 */
  function globalAnalysis(matches) {
    var sorted = sortMatches(matches);
    var n = sorted.length;
    var fit = fitEloModel(sorted);
    var ctx = contextBefore(sorted, n);
    var rows = regressionRows(sorted);

    var wins = sorted.filter(function (m) { return resultOf(m) === 'W'; }).length;
    var draws = sorted.filter(function (m) { return resultOf(m) === 'D'; }).length;
    var losses = sorted.filter(function (m) { return resultOf(m) === 'L'; }).length;
    var ratings = sorted.map(function (m) { return num(m.rating); }).filter(function (v) { return v != null; });
    var adrs = sorted.map(function (m) { return num(m.adr); }).filter(function (v) { return v != null; });
    var rwss = sorted.map(function (m) { return num(m.rws); }).filter(function (v) { return v != null; });
    var wes = sorted.map(function (m) { return num(m.we); }).filter(function (v) { return v != null; });
    var kills = sum(sorted.map(function (m) { return num(m.kills) || 0; }));
    var deaths = sum(sorted.map(function (m) { return num(m.deaths) || 0; }));

    var eloSeries = rows.map(function (r, i) {
      var m = sorted[i];
      return {
        id: m.id, date: m.date, result: r.result, delta: r.delta,
        elo: num(m.eloAfter) != null ? num(m.eloAfter) : (num(m.eloBefore) || 0),
        eloBefore: num(m.eloBefore), score: scoreOf(m), map: m.map, rating: num(m.rating),
        label: (m.map || '') + ' ' + (m.scoreUs != null ? (m.scoreUs + ':' + m.scoreThem) : '')
      };
    });
    var elos = eloSeries.map(function (p) { return p.elo; }).filter(function (v) { return v > 0; });
    var currentElo = elos.length ? elos[elos.length - 1] : null;
    var peak = elos.length ? Math.max.apply(null, elos) : null;
    var low = elos.length ? Math.min.apply(null, elos) : null;
    var last10 = eloSeries.slice(-10);
    var last10Delta = last10.length >= 2 ? last10[last10.length - 1].elo - last10[0].eloBefore : (last10.length === 1 ? last10[0].delta : 0);
    var last10Record = { w: 0, d: 0, l: 0 };
    last10.forEach(function (p) { if (p.result === 'W') last10Record.w++; else if (p.result === 'D') last10Record.d++; else last10Record.l++; });

    // 分地图 / 组排
    function splitBy(keyFn) {
      var map = {};
      sorted.forEach(function (m, i) {
        var k = keyFn(m) || '未知';
        if (!map[k]) map[k] = { key: k, n: 0, w: 0, d: 0, l: 0, deltaSum: 0, deltaN: 0 };
        var g = map[k], r = resultOf(m), row = rows[i];
        g.n++; if (r === 'W') g.w++; else if (r === 'D') g.d++; else g.l++;
        if (row.delta != null) { g.deltaSum += row.delta; g.deltaN++; }
      });
      return Object.keys(map).map(function (k) {
        var g = map[k];
        g.winRate = g.n ? g.w / g.n : 0;
        g.scoreRate = g.n ? (g.w + 0.5 * g.d) / g.n : 0;
        g.avgDelta = g.deltaN ? g.deltaSum / g.deltaN : null;
        return g;
      }).sort(function (a, b) { return b.n - a.n || b.winRate - a.winRate; });
    }
    var byMap = splitBy(function (m) { return m.map; });
    var byParty = splitBy(function (m) { return m.party || '单排'; });
    var byHour = splitBy(function (m) {
      var d = new Date(String(m.date || '').replace(' ', 'T'));
      var h = isNaN(d.getTime()) ? null : d.getHours();
      if (h == null) return '未知';
      if (h >= 6 && h < 12) return '上午 6–12 点';
      if (h >= 12 && h < 18) return '下午 12–18 点';
      if (h >= 18 && h < 24) return '晚间 18–24 点';
      return '深夜 0–6 点';
    });

    // 表现分组
    function groupStats(filterFn) {
      var g = sorted.filter(filterFn);
      var ds = g.map(function (m) { return (num(m.eloAfter) != null && num(m.eloBefore) != null) ? num(m.eloAfter) - num(m.eloBefore) : null; }).filter(function (v) { return v != null; });
      return { n: g.length, avgDelta: ds.length ? mean(ds) : null };
    }
    var perfGroups = {
      lossHigh: groupStats(function (m) { return resultOf(m) === 'L' && num(m.rating) != null && num(m.rating) >= 1.25; }),
      lossLow: groupStats(function (m) { return resultOf(m) === 'L' && num(m.rating) != null && num(m.rating) < 1.0; }),
      winHigh: groupStats(function (m) { return resultOf(m) === 'W' && num(m.rating) != null && num(m.rating) >= 1.3; }),
      winLow: groupStats(function (m) { return resultOf(m) === 'W' && num(m.rating) != null && num(m.rating) < 1.1; })
    };

    // 匹配质量
    var oppDiffs = [], preEsList = [];
    rows.forEach(function (r, i) {
      if (!r.hasOpp) return;
      var usAvg = teamAverages(sorted[i].us), themAvg = teamAverages(sorted[i].them);
      var eloUs = (usAvg && usAvg.elo != null) ? usAvg.elo : (num(sorted[i].eloBefore) || 1200);
      var eloThem = (themAvg && themAvg.elo != null) ? themAvg.elo : num(sorted[i].oppAvgElo);
      if (eloThem != null) oppDiffs.push(eloThem - eloUs);
    });
    var quality = {
      n: oppDiffs.length,
      meanDiff: oppDiffs.length ? mean(oppDiffs) : null,
      sdDiff: oppDiffs.length >= 2 ? std(oppDiffs) : null,
      minDiff: oppDiffs.length ? Math.min.apply(null, oppDiffs) : null,
      maxDiff: oppDiffs.length ? Math.max.apply(null, oppDiffs) : null,
      closeRatio: null, hardRatio: null, easyRatio: null
    };
    var closeN = 0, hardN = 0, easyN = 0;
    rows.forEach(function (r, i) {
      if (!r.hasOpp) return;
      if (r.E >= 0.45 && r.E <= 0.55) closeN++;
      if (r.E < 0.45) hardN++;
      if (r.E > 0.55) easyN++;
    });
    if (quality.n) {
      quality.closeRatio = closeN / quality.n;
      quality.hardRatio = hardN / quality.n;
      quality.easyRatio = easyN / quality.n;
    }

    // 爆冷统计（用不含经济的基础胜率）
    var underdogWin = 0, underdogLoss = 0, favoriteWin = 0, favoriteLoss = 0;
    var underdogWinDeltas = [], favoriteLossDeltas = [];
    sorted.forEach(function (m, i) {
      var pc = priorComponents(m, sorted, i);
      var base = outcomeFromES(sigmoid(pc.preLogit));
      var res = resultOf(m), d = rows[i].delta;
      if (base.win < 0.35) {
        if (res === 'W') { underdogWin++; if (d != null) underdogWinDeltas.push(d); } else if (res === 'L') underdogLoss++;
      } else if (base.win > 0.55) {
        if (res === 'W') favoriteWin++; else if (res === 'L') { favoriteLoss++; if (d != null) favoriteLossDeltas.push(d); }
      }
    });
    var upsets = {
      underdogWin: underdogWin, underdogLoss: underdogLoss, favoriteWin: favoriteWin, favoriteLoss: favoriteLoss,
      underdogWinAvgDelta: underdogWinDeltas.length ? mean(underdogWinDeltas) : null,
      favoriteLossAvgDelta: favoriteLossDeltas.length ? mean(favoriteLossDeltas) : null
    };

    // 规律洞察
    var insights = [];
    if (fit.available) {
      insights.push({
        key: 'k', title: '有效 K 值 ≈ ' + fit.K.toFixed(1),
        text: '控制表现分与连胜后，每 1 单位「胜负 − 预期」带来约 ' + fit.K.toFixed(1) + ' 分变化。均势局赢一场的基础收益约 +' + (fit.K / 2).toFixed(1) + ' 分，模型 R² = ' + (fit.r2 != null ? fit.r2.toFixed(2) : '--') + '。',
        n: fit.n, tone: 'info'
      });
      insights.push({
        key: 'beta', title: '表现修正 ' + (fit.beta >= 0 ? '+' : '') + fit.beta.toFixed(1) + ' 分 / Rating',
        text: 'Rating Pro 每高出 1.00，单局 ELO 净变化约 ' + (fit.beta >= 0 ? '+' : '') + fit.beta.toFixed(1) + ' 分。' + (perfGroups.lossHigh.n && perfGroups.lossLow.n ? ('高表现败局（Rating≥1.25，n=' + perfGroups.lossHigh.n + '）平均 ' + fmtSigned(perfGroups.lossHigh.avgDelta, 1) + ' 分，低表现败局（Rating<1.0，n=' + perfGroups.lossLow.n + '）平均 ' + fmtSigned(perfGroups.lossLow.avgDelta, 1) + ' 分。') : ''),
        n: fit.n, tone: 'good'
      });
      if (perfGroups.winHigh.n || perfGroups.winLow.n) {
        insights.push({
          key: 'wins', title: '胜局也看表现',
          text: '高表现胜局（Rating≥1.3，n=' + perfGroups.winHigh.n + '）平均 ' + fmtSigned(perfGroups.winHigh.avgDelta, 1) + ' 分' + (perfGroups.winLow.n ? '，低表现胜局（Rating<1.1，n=' + perfGroups.winLow.n + '）平均 ' + fmtSigned(perfGroups.winLow.avgDelta, 1) + ' 分' : '') + '。' + (fit.gamma > 0.2 ? '连胜中胜局另有约 +' + fit.gamma.toFixed(1) + ' 分/场的加成。' : ''),
          n: perfGroups.winHigh.n + perfGroups.winLow.n, tone: 'info'
        });
      }
    }
    if (quality.n) {
      var diffTxt = quality.meanDiff >= 0 ? '高 ' + Math.abs(quality.meanDiff).toFixed(0) + ' 分' : '低 ' + Math.abs(quality.meanDiff).toFixed(0) + ' 分';
      insights.push({
        key: 'match', title: '匹配整体略偏' + (Math.abs(quality.meanDiff) < 8 ? '均衡' : (quality.meanDiff > 0 ? '难' : '易')),
        text: '近 ' + quality.n + ' 局对手平均 ELO 比你' + diffTxt + '（范围 ' + fmtSigned(quality.minDiff, 0) + ' ~ ' + fmtSigned(quality.maxDiff, 0) + '）。' + (quality.closeRatio != null ? Math.round(quality.closeRatio * 100) + '% 的对局赛前预期得分在 45%–55% 之间。' : ''),
        n: quality.n, tone: 'info'
      });
    }
    if (upsets.underdogWin + upsets.underdogLoss + upsets.favoriteWin + upsets.favoriteLoss > 0) {
      insights.push({
        key: 'upset', title: '爆冷与守擂',
        text: '赛前胜率 <35% 的硬仗：' + upsets.underdogWin + ' 胜 ' + upsets.underdogLoss + ' 负' + (upsets.underdogWinAvgDelta != null ? '（爆冷场均 ' + fmtSigned(upsets.underdogWinAvgDelta, 1) + ' 分）' : '') + '；赛前胜率 >55% 的优势局：' + upsets.favoriteWin + ' 胜 ' + upsets.favoriteLoss + ' 负' + (upsets.favoriteLossAvgDelta != null ? '（被爆冷场均 ' + fmtSigned(upsets.favoriteLossAvgDelta, 1) + ' 分）' : '') + '。',
        n: quality.n, tone: 'warn'
      });
    }
    var partySingle = byParty.filter(function (g) { return g.key === '单排'; })[0];
    var partyTeam = byParty.filter(function (g) { return g.key !== '单排'; });
    if (partySingle && partyTeam.length && partySingle.n >= 3) {
      var teamN = sum(partyTeam.map(function (g) { return g.n; }));
      var teamW = sum(partyTeam.map(function (g) { return g.w; }));
      var teamD = sum(partyTeam.map(function (g) { return g.d; }));
      insights.push({
        key: 'party', title: '单排 vs 组排',
        text: '单排 ' + partySingle.n + ' 场，胜率 ' + Math.round(partySingle.winRate * 100) + '%（均分 ' + fmtSigned(partySingle.avgDelta, 1) + '）；双排/组排 ' + teamN + ' 场，胜率 ' + Math.round(teamW / teamN * 100) + '%（均分 ' + fmtSigned((sum(partyTeam.map(function (g) { return (g.avgDelta || 0) * g.n; })) / teamN), 1) + '）。',
        n: n, tone: 'info'
      });
    }
    var goodMaps = byMap.filter(function (g) { return g.n >= 2; });
    if (goodMaps.length) {
      var best = goodMaps.slice().sort(function (a, b) { return b.scoreRate - a.scoreRate; })[0];
      var worst = goodMaps.slice().sort(function (a, b) { return a.scoreRate - b.scoreRate; })[0];
      if (best.key !== worst.key) {
        insights.push({
          key: 'map', title: '地图倾向',
          text: (best.key || '—') + ' 表现最好：' + best.n + ' 场 ' + best.w + '胜' + best.d + '平' + best.l + '负，场均 ' + fmtSigned(best.avgDelta, 1) + ' 分；' + (worst.key || '—') + ' 相对吃力：' + worst.n + ' 场 ' + worst.w + '胜' + worst.d + '平' + worst.l + '负，场均 ' + fmtSigned(worst.avgDelta, 1) + ' 分。',
          n: best.n + worst.n, tone: 'info'
        });
      }
    }
    if (fit.corrRatingWE != null && Math.abs(fit.corrRatingWE) > 0.5) {
      insights.push({
        key: 'we', title: 'Rating Pro 与 WE 高度同步',
        text: '两者相关系数 r = ' + fit.corrRatingWE.toFixed(2) + '，WE 评分基本可以视作 Rating Pro 的综合版；在回归中加入 WE 不会带来额外解释力。',
        n: n, tone: 'info'
      });
    }
    if (draws > 0) {
      insights.push({
        key: 'draw', title: '12:12 判平',
        text: '样本中有 ' + draws + ' 场 12:12 平局，ELO 变化 ' + (sorted.filter(function (m) { return resultOf(m) === 'D'; }).map(function (m) { return fmtSigned((num(m.eloAfter) || 0) - (num(m.eloBefore) || 0), 0); }).join(' / ')) + ' 分。由于存在平局，均势局的理论胜率约 ' + (BASE_WIN * 100).toFixed(1) + '%，平局约 ' + ((1 - 2 * BASE_WIN) * 100).toFixed(1) + '%。',
        n: draws, tone: 'info'
      });
    }

    return {
      n: n, sorted: sorted, rows: rows, wins: wins, draws: draws, losses: losses,
      winRate: n ? wins / n : 0,
      avgRating: mean(ratings), avgAdr: mean(adrs), avgRws: mean(rwss), avgWe: mean(wes),
      kd: deaths > 0 ? kills / deaths : null,
      currentElo: currentElo, peak: peak, low: low,
      eloSeries: eloSeries, last10Delta: last10Delta, last10Record: last10Record,
      streak: ctx.n ? (function () { var c = 0; for (var i = n - 1; i >= 0; i--) { if (resultOf(sorted[i]) === 'W') c++; else break; } return c; })() : 0,
      ctx: ctx, fit: fit, byMap: byMap, byParty: byParty, byHour: byHour,
      perfGroups: perfGroups, quality: quality, upsets: upsets, insights: insights
    };
  }
  function fmtSigned(v, d) {
    if (v == null || !isFinite(v)) return '--';
    return (v >= 0 ? '+' : '') + Number(v).toFixed(d == null ? 1 : d);
  }

  /* ------------------------------------------------------- 下一局预测 */
  function predictNext(matches, opts) {
    opts = opts || {};
    var sorted = sortMatches(matches);
    var n = sorted.length;
    var prior = nextPrior(sorted, opts);
    var fit = fitEloModel(sorted);
    var k = fit.K, beta = fit.beta, gamma = fit.gamma, b0 = fit.intercept;
    var residSd = fit.available && fit.residSd != null ? Math.max(1.5, Math.min(8, fit.residSd)) : 2.5;

    // 对手 ELO 分差分布
    var diffs = [];
    for (var i = 0; i < n; i++) {
      var usAvg = teamAverages(sorted[i].us), themAvg = teamAverages(sorted[i].them);
      var eu = (usAvg && usAvg.elo != null) ? usAvg.elo : num(sorted[i].eloBefore);
      var et = (themAvg && themAvg.elo != null) ? themAvg.elo : num(sorted[i].oppAvgElo);
      if (eu != null && et != null) diffs.push(et - eu);
    }
    var meanDiff = diffs.length ? mean(diffs) : 0;
    var sdDiff = diffs.length >= 3 ? Math.max(25, std(diffs)) : 55;
    var oppMedian = opts.oppElo != null ? Number(opts.oppElo) : Math.round(prior.elo + meanDiff);
    var oppLow = Math.round(prior.elo + meanDiff - 1.2816 * sdDiff);
    var oppHigh = Math.round(prior.elo + meanDiff + 1.2816 * sdDiff);

    var ratingSeries = sorted.map(function (m) { return num(m.rating); }).filter(function (v) { return v != null; }).slice(-8);
    var ratingMean = opts.nextRating != null ? Number(opts.nextRating) : prior.recentRating;
    var ratingSd = ratingSeries.length >= 3 ? Math.max(0.08, std(ratingSeries)) : 0.15;

    // 以对手中位数 ELO 计算解析先验
    var medPrior = nextPrior(sorted, Object.assign({}, opts, { oppElo: oppMedian }));
    var drawDeltas = sorted.filter(function (m) { return resultOf(m) === 'D' && num(m.eloAfter) != null && num(m.eloBefore) != null; })
      .map(function (m) { return num(m.eloAfter) - num(m.eloBefore); });
    var drawDelta = drawDeltas.length ? mean(drawDeltas) : null;

    var sims = opts.sims != null ? opts.sims : 4000;
    var rng = makeRng(opts.seed || 20261220);
    var E0 = 1 / (1 + Math.pow(10, -(prior.elo - oppMedian) / MODEL.eloDivisor));
    var deltaWin = b0 + k * (1 - E0) + beta * (ratingMean - 1.0) + gamma * prior.streakUnits;
    var deltaLoss = b0 + k * (0 - E0) + beta * (ratingMean - 1.0);
    var deltaDraw = drawDelta != null ? drawDelta : (b0 + k * (0.5 - E0) + beta * (ratingMean - 1.0));

    var countW = 0, countD = 0, countL = 0, scoreCount = {}, deltas = [], nextElos = [];
    var sumDelta = 0, sumDeltaW = 0, sumDeltaL = 0, sumDeltaD = 0;
    for (var s = 0; s < sims; s++) {
      // 对手 ELO 围绕"历史中位 / 用户设定值"波动，而不是固定围绕历史均值
      var oppElo = oppMedian + clamp(gaussFrom(rng) * sdDiff, -180, 180);
      var E = 1 / (1 + Math.pow(10, -(prior.elo - oppElo) / MODEL.eloDivisor));
      var lg = (prior.elo - oppElo) * Math.LN10 / MODEL.eloDivisor + prior.logitLineup + prior.logitForm;
      var out = outcomeFromES(sigmoid(lg));
      var u = rng(), res, prob;
      if (u < out.win) { res = 'W'; prob = out.win; }
      else if (u < out.win + out.draw) { res = 'D'; prob = out.draw; }
      else { res = 'L'; prob = out.loss; }
      // 比分抽样
      if (res !== 'D') {
        var dist = finalScoreDistribution(0, 0, out.p);
        var r2 = rng() * prob, acc = 0, pick = null;
        for (var di = 0; di < dist.length; di++) {
          if (dist[di].outcome !== res) continue;
          acc += dist[di].prob;
          if (r2 <= acc) { pick = dist[di]; break; }
        }
        if (!pick) { // 数值误差兜底
          for (var dj = dist.length - 1; dj >= 0; dj--) if (dist[dj].outcome === res) { pick = dist[dj]; break; }
        }
        scoreCount[pick.label] = (scoreCount[pick.label] || 0) + 1;
      } else {
        scoreCount['12 : 12 平'] = (scoreCount['12 : 12 平'] || 0) + 1;
      }
      var rNext = clamp(ratingMean + gaussFrom(rng) * ratingSd, 0.35, 2.3);
      var d;
      if (res === 'W') { d = b0 + k * (1 - E) + beta * (rNext - 1.0) + gamma * prior.streakUnits + gaussFrom(rng) * residSd * 0.6; countW++; sumDeltaW += d; }
      else if (res === 'D') { d = drawDelta != null ? drawDelta : (b0 + k * (0.5 - E) + beta * (rNext - 1.0)); countD++; sumDeltaD += d; }
      else { d = b0 + k * (0 - E) + beta * (rNext - 1.0) + gaussFrom(rng) * residSd * 0.6; countL++; sumDeltaL += d; }
      d = Math.round(d);
      deltas.push(d); nextElos.push(prior.elo + d); sumDelta += d;
    }
    deltas.sort(function (a, b) { return a - b; });
    nextElos.sort(function (a, b) { return a - b; });
    var topScores = Object.keys(scoreCount).map(function (key) { return { label: key, count: scoreCount[key], prob: scoreCount[key] / sims }; })
      .sort(function (a, b) { return b.count - a.count; }).slice(0, 5);

    return {
      prior: prior, fit: fit, sims: sims,
      oppMedian: oppMedian, oppLow: oppLow, oppHigh: oppHigh,
      oppMeanDiff: meanDiff, oppSdDiff: sdDiff, oppDiffN: diffs.length,
      ratingMean: ratingMean, ratingSd: ratingSd,
      // 概率用"对手中位 ELO / 设定 ELO"处的解析值，保证与实时页的赛前基准一致；
      // 蒙特卡洛只负责 ELO 区间与比分分布
      pWin: medPrior.outcome.win, pDraw: medPrior.outcome.draw, pLoss: medPrior.outcome.loss,
      simWin: countW / sims, simDraw: countD / sims, simLoss: countL / sims,
      medianOutcome: medPrior.outcome,
      deltaWin: deltaWin, deltaLoss: deltaLoss, deltaDraw: deltaDraw,
      avgDeltaWin: countW ? sumDeltaW / countW : null,
      avgDeltaLoss: countL ? sumDeltaL / countL : null,
      avgDeltaDraw: countD ? sumDeltaD / countD : null,
      expectedDelta: sumDelta / sims,
      eloP10: quantile(nextElos, 0.1), eloP50: quantile(nextElos, 0.5), eloP90: quantile(nextElos, 0.9),
      deltaP10: quantile(deltas, 0.1), deltaP90: quantile(deltas, 0.9),
      topScores: topScores,
      scoreCount: scoreCount
    };
  }

  return {
    MODEL: MODEL, TARGET: TARGET, BASE_WIN: BASE_WIN,
    clamp: clamp, sigmoid: sigmoid, logit: logit, mean: mean, std: std, quantile: quantile, round: round,
    makeRng: makeRng, gaussFrom: gaussFrom, solveP: solveP,
    outcomeAt: outcomeAt, expectedScoreAt: expectedScoreAt, outcomeFromES: outcomeFromES,
    pFromWinProb: pFromWinProb, winFromLogit: winFromLogit, finalScoreDistribution: finalScoreDistribution,
    sortMatches: sortMatches, resultOf: resultOf, resultFromScore: resultFromScore, sValue: sValue,
    teamAverages: teamAverages, contextBefore: contextBefore, mapRecordBefore: mapRecordBefore, streakBefore: streakBefore,
    econIndex: econIndex, priorComponents: priorComponents, shapleyWin: shapleyWin,
    regressionRows: regressionRows, fitEloModel: fitEloModel,
    analyzeMatch: analyzeMatch, liveAnalysis: liveAnalysis, nextPrior: nextPrior,
    playerPerf: playerPerf, aggregateRoster: aggregateRoster, rosterLiveState: rosterLiveState,
    PRE_DEFAULT_WEIGHTS: PRE_DEFAULT_WEIGHTS, normalizePreSettings: normalizePreSettings,
    playerOverall: playerOverall, teamPreAggregate: teamPreAggregate, preMatchAnalysis: preMatchAnalysis,
    globalAnalysis: globalAnalysis, predictNext: predictNext
  };
});
