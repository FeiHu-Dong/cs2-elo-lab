/* =========================================================================
 * ELO LAB · 赛前预测单页
 * 读取 roster（URL hash / localStorage / 示例）→ 调用 engine.preMatchAnalysis → 单页渲染
 * ========================================================================= */
(function () {
  'use strict';
  var E = window.EloEngine;
  var STORE_KEY = 'elolab:pre:roster';
  var SAMPLE_ROSTER = {"us":[{"name":"每晚都听黄家驹","elo":1987.0,"rating":0.97,"adr":98.0,"kills":14,"deaths":12,"extra":{"we":9.8,"hs":44.5,"winRate":44.0,"seasonRating":1.33,"matches":106.0,"fire":87.0,"tags":["A级枪法","A级道具"],"arenaWe":8.6,"wld":"3/7/0","kda":"14/12/1"}},{"name":"用户7196319","elo":2053.0,"rating":1.21,"adr":89.0,"kills":12,"deaths":13,"extra":{"we":9.1,"hs":44.4,"winRate":64.0,"seasonRating":1.2,"matches":11.0,"fire":70.0,"tags":["A级道具","B级枪法"],"arenaWe":9.2,"wld":"7/3/0","kda":"12/13/5"}},{"name":"瞬秒donk之人","elo":2049.0,"rating":0.96,"adr":82.0,"kills":8,"deaths":14,"extra":{"we":9.3,"hs":46.5,"winRate":49.0,"seasonRating":1.13,"matches":103.0,"fire":63.0,"tags":["A级枪法","S级残局"],"arenaWe":9.1,"wld":"4/5/1","kda":"8/14/4"}},{"name":"donk1ng0","elo":2035.0,"rating":1.21,"adr":86.0,"kills":7,"deaths":13,"extra":{"we":9.7,"hs":53.6,"winRate":78.0,"seasonRating":1.22,"matches":18.0,"fire":75.0,"tags":["A级枪法","A级补枪"],"arenaWe":9.8,"wld":"8/2/0","kda":"7/13/3"}},{"name":"能不秒我吗.","elo":2121.0,"rating":1.23,"adr":85.0,"kills":4,"deaths":14,"extra":{"we":9.1,"hs":41.9,"winRate":75.0,"seasonRating":1.16,"matches":12.0,"fire":66.0,"tags":["A级狙击","A级枪法"],"arenaWe":9.7,"wld":"8/2/0","kda":"4/14/4"}}],"them":[{"name":"宋亚轩中门狙坤","elo":2139.0,"rating":1.04,"adr":85.0,"kills":17,"deaths":9,"extra":{"we":9.9,"hs":50.3,"winRate":62.0,"seasonRating":1.21,"matches":39.0,"fire":70.0,"tags":["A级狙击","A级枪法"],"arenaWe":9.6,"wld":"6/3/1","kda":"17/9/3"}},{"name":"没队鸭","elo":1974.0,"rating":1.08,"adr":70.0,"kills":15,"deaths":6,"extra":{"we":8.7,"hs":50.5,"winRate":60.0,"seasonRating":1.02,"matches":30.0,"fire":43.0,"tags":["S级道具","A级补枪"],"arenaWe":9.1,"wld":"4/4/2","kda":"15/6/1"}},{"name":"⚡️姜姜大王⚡️","elo":2059.0,"rating":0.77,"adr":83.0,"kills":14,"deaths":12,"extra":{"we":9.0,"hs":59.6,"winRate":47.0,"seasonRating":1.13,"matches":40.0,"fire":70.0,"tags":["S级枪法","A级狙击"],"arenaWe":8.0,"wld":"3/6/1","kda":"14/12/4"}},{"name":"-莞安-","elo":2138.0,"rating":1.07,"adr":81.0,"kills":13,"deaths":7,"extra":{"we":9.2,"hs":44.1,"winRate":73.0,"seasonRating":1.17,"matches":22.0,"fire":65.0,"tags":["A级枪法","B级补枪"],"arenaWe":8.5,"wld":"7/2/1","kda":"13/7/2"}},{"name":"铱神天降","elo":2181.0,"rating":1.14,"adr":81.0,"kills":7,"deaths":11,"extra":{"we":8.6,"hs":50.6,"winRate":56.0,"seasonRating":1.1,"matches":18.0,"fire":58.0,"tags":["S级枪法","A级狙击"],"arenaWe":8.7,"wld":"5/3/2","kda":"7/11/7"}}]};

  var SETTINGS_KEY = 'elolab:pre:settings';
  var WEIGHT_KEYS = ['score', 'seasonRating', 'we', 'adr', 'fire', 'hs', 'winRate'];
  var WEIGHT_LABELS = { score: '战力', seasonRating: '赛季 Rating', we: 'WE', adr: 'ADR', fire: '火力', hs: '爆头率', winRate: '赛季胜率' };
  var DEFAULT_SETTINGS = { weights: { score: 26, seasonRating: 23, we: 14, adr: 14, fire: 10, hs: 6, winRate: 7 }, avgW: 0.65, scale: 9, shrinkK: 0, showSubs: false };
  var PRESETS = {
    default: { label: '默认均衡', weights: { score: 26, seasonRating: 23, we: 14, adr: 14, fire: 10, hs: 6, winRate: 7 } },
    rating: { label: '重战绩', weights: { score: 18, seasonRating: 32, we: 16, adr: 16, fire: 8, hs: 4, winRate: 6 } },
    fire: { label: '重火力', weights: { score: 18, seasonRating: 18, we: 10, adr: 12, fire: 24, hs: 12, winRate: 6 } },
    rank: { label: '重段位', weights: { score: 40, seasonRating: 20, we: 10, adr: 10, fire: 8, hs: 4, winRate: 8 } }
  };
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function loadSettings() {
    var s = clone(DEFAULT_SETTINGS);
    try {
      var raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && typeof d === 'object') {
          if (d.weights) WEIGHT_KEYS.forEach(function (k) { var v = Number(d.weights[k]); if (isFinite(v) && v >= 0) s.weights[k] = v; });
          if (isFinite(Number(d.avgW))) s.avgW = clamp(Number(d.avgW), 0.5, 1);
          if (isFinite(Number(d.scale))) s.scale = clamp(Number(d.scale), 4, 20);
          if (isFinite(Number(d.shrinkK))) s.shrinkK = clamp(Number(d.shrinkK), 0, 60);
          s.showSubs = !!d.showSubs;
        }
      }
    } catch (e) { /* 忽略 */ }
    var sum = WEIGHT_KEYS.reduce(function (a, k) { return a + (s.weights[k] || 0); }, 0);
    if (!(sum > 0)) s.weights = clone(DEFAULT_SETTINGS.weights);
    return s;
  }
  function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* 忽略 */ } }
  function rebalanceWeights(weights, key, value) {
    var val = clamp(Math.round(Number(value) || 0), 0, 100);
    var others = WEIGHT_KEYS.filter(function (k) { return k !== key; });
    var oldSum = others.reduce(function (a, k) { return a + (weights[k] || 0); }, 0);
    var remain = 100 - val;
    var out = {}; out[key] = val;
    others.forEach(function (k) { out[k] = oldSum > 0 ? (weights[k] || 0) / oldSum * remain : remain / others.length; });
    var rounded = {}; rounded[key] = val;
    var acc = 0;
    others.forEach(function (k) { rounded[k] = Math.round(out[k]); acc += rounded[k]; });
    var diff = 100 - (val + acc);
    if (diff !== 0 && others.length) {
      var maxK = others[0];
      others.forEach(function (k) { if (rounded[k] > rounded[maxK]) maxK = k; });
      rounded[maxK] = Math.max(0, rounded[maxK] + diff);
    }
    return rounded;
  }
  var settings = loadSettings();
  var currentRoster = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function signed(v, d) { if (!isNum(v)) return '--'; return (v > 0 ? '+' : '') + v.toFixed(d == null ? 1 : d); }
  var toastTimer = null;
  function toast(msg) {
    var el = $('#preToast'); if (!el) return;
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  /* ------------------------------------------------------------ 名单读取 */
  function num(v) { if (v === null || v === undefined || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; }
  function normalizeList(list) {
    var out = [];
    for (var i = 0; i < 5; i++) {
      var p = (Array.isArray(list) && list[i]) || {};
      var ex = (p.extra && typeof p.extra === 'object') ? p.extra : null;
      out.push({
        name: p.name ? String(p.name) : '',
        elo: num(p.elo),
        rating: num(p.rating) != null ? num(p.rating) : 1.0,
        adr: num(p.adr),
        kills: num(p.kills),
        deaths: num(p.deaths),
        extra: ex
      });
    }
    return out;
  }
  function normalizeRoster(data) {
    if (!data || typeof data !== 'object') return null;
    if (Array.isArray(data.players) && data.players.length && data.players[0] && data.players[0].arena) {
      var us = [], them = [];
      data.players.forEach(function (p) {
        var a = p.arena || {}, pr = p.profile || {};
        var kd = String(a.kda || '').split('/').map(Number);
        var item = {
          name: a.name || pr.name || '',
          elo: pr.score != null ? pr.score : null,
          rating: a.rating != null ? a.rating : 1.0,
          adr: pr.adr != null ? pr.adr : null,
          kills: isFinite(kd[0]) ? kd[0] : null,
          deaths: isFinite(kd[1]) ? kd[1] : null,
          extra: p.profile ? {
            we: pr.we, hs: pr.hs, winRate: pr.winRate, seasonRating: pr.rating, matches: pr.matches,
            fire: pr.fire, tags: pr.tags || [], arenaWe: a.we, wld: a.wld || '', kda: a.kda || ''
          } : null
        };
        (p.side === 'us' ? us : them).push(item);
      });
      return { us: normalizeList(us), them: normalizeList(them) };
    }
    if (Array.isArray(data.us) || Array.isArray(data.them)) {
      return { us: normalizeList(data.us), them: normalizeList(data.them) };
    }
    return null;
  }
  function decodeHash() {
    var m = String(location.hash || '').match(/roster=([A-Za-z0-9_\-]+)/);
    if (!m) return null;
    try {
      var b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return normalizeRoster(JSON.parse(new TextDecoder('utf-8').decode(bytes)));
    } catch (err) { return null; }
  }
  function loadRoster() {
    var fromHash = decodeHash();
    if (fromHash) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(fromHash)); } catch (e) { /* 忽略 */ }
      try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { /* 忽略 */ }
      return fromHash;
    }
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) { var r = normalizeRoster(JSON.parse(raw)); if (r) return r; }
    } catch (e) { /* 忽略 */ }
    return null;
  }
  function rosterHasData(r) {
    if (!r) return false;
    return r.us.concat(r.them).some(function (p) { return p.name || isNum(p.elo); });
  }

  /* ------------------------------------------------------------ 小部件 */
  var LOGO = '<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="preLogoGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2ee6c5"/><stop offset="1" stop-color="#4da3ff"/></linearGradient></defs><path d="M20 2.8l15 8.7v17L20 37.2 5 28.5v-17z" fill="rgba(46,230,197,.08)" stroke="url(#preLogoGrad)" stroke-width="1.6"/><path d="M11 25.5l6-7.2 4.2 4.2L29 13" fill="none" stroke="url(#preLogoGrad)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="29" cy="13" r="2.5" fill="#2ee6c5"/></svg>';

  function ringGauge(pct, label) {
    var r = 54, c = 2 * Math.PI * r, p = clamp(pct, 0, 100), off = c * (1 - p / 100);
    return '<svg class="gauge" viewBox="0 0 140 140" role="img" aria-label="' + esc(label) + ' ' + p.toFixed(1) + '%">' +
      '<defs><linearGradient id="preGaugeGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3cf2d5"/><stop offset="1" stop-color="#3f8cff"/></linearGradient></defs>' +
      '<circle class="gauge-track" cx="70" cy="70" r="' + r + '"></circle>' +
      '<circle class="gauge-fill" cx="70" cy="70" r="' + r + '" stroke="url(#preGaugeGrad)" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 70 70)"></circle>' +
      '<text class="gauge-num" x="70" y="69">' + p.toFixed(1) + '<tspan class="gauge-unit">%</tspan></text>' +
      '<text class="gauge-label" x="70" y="91">' + esc(label) + '</text></svg>';
  }
  function wldText(wld) {
    var m = String(wld || '').match(/^(\d+)\/(\d+)\/(\d+)$/);
    if (!m) return '--';
    var w = +m[1], l = +m[2], d = +m[3];
    if (w + l + d === 0) return '--';
    return w + '胜' + l + '负' + (d ? d + '平' : '');
  }
  function ovrClass(v) { return v >= 62 ? '' : (v >= 52 ? 'mid' : 'low'); }

  /* ------------------------------------------------------------ 分析文本 */
  function factorEdgeText(f) {
    var d = f.diff; if (d == null) return '';
    return f.label + '（' + (d > 0 ? '+' : '') + d.toFixed(f.fmt) + (f.unit || '') + '）';
  }
  function topEdges(a, sign) {
    var fs = a.factors.filter(function (f) { return f.key !== 'ovr' && f.diff != null; });
    fs = fs.filter(function (f) { return sign > 0 ? f.diff / f.range > 0.06 : f.diff / f.range < -0.06; });
    fs.sort(function (x, y) { return Math.abs(y.diff / y.range) - Math.abs(x.diff / x.range); });
    return fs.slice(0, 3);
  }
  function buildConclusion(a) {
    var o = a.outcome;
    var pos = topEdges(a, 1).map(function (f) { return f.label; });
    var neg = topEdges(a, -1).map(function (f) { return f.label; });
    var s = '模型判定「<strong>' + a.verdict + '</strong>」：我方胜率 <strong>' + (o.win * 100).toFixed(1) + '%</strong>，平局 ' + (o.draw * 100).toFixed(1) + '%，对方 ' + (o.loss * 100).toFixed(1) + '%。';
    if (pos.length) s += ' 我方优势集中在 <span class="pos">' + pos.join('、') + '</span>；';
    if (neg.length) s += ' 对方在 <span class="neg">' + neg.join('、') + '</span> 上更好；';
    s += ' 最可能胜局 <strong>' + (a.bestWinScore ? a.bestWinScore.label : '--') + '</strong>。';
    return s;
  }
  function buildNotes(a) {
    var us = a.us, them = a.them, o = a.outcome;
    var notes = [];
    notes.push('团队综合评分：我方 <strong>' + us.teamIndex.toFixed(1) + '</strong> vs 对方 <strong>' + them.teamIndex.toFixed(1) + '</strong>（' + signed(a.diff.teamIndex, 1) + '）；全队平均 ' + us.avgOvr.toFixed(1) + ' vs ' + them.avgOvr.toFixed(1) + '，前二平均 ' + us.top2Ovr.toFixed(1) + ' vs ' + them.top2Ovr.toFixed(1) + '，模型判定「' + a.verdict + '」。');
    var pos = topEdges(a, 1), neg = topEdges(a, -1);
    notes.push('数据面占优：' + (pos.length ? '<span class="pos">' + pos.map(factorEdgeText).join('、') + '</span>' : '没有明显占优项') + '；对方占优：' + (neg.length ? '<span class="neg">' + neg.map(factorEdgeText).join('、') + '</span>' : '没有明显占优项') + '。');
    function star(p) {
      return p.name + '（综合 ' + p.ovr.toFixed(0) + '，战力 ' + (p.raw.score != null ? Math.round(p.raw.score) : '--') + '，赛季 Rating ' + (p.raw.seasonRating != null ? p.raw.seasonRating.toFixed(2) : '--') + '，ADR ' + (p.raw.adr != null ? Math.round(p.raw.adr) : '--') + '）';
    }
    if (us.best && them.best) notes.push('双方核心：我方 <strong>' + esc(star(us.best)) + '</strong>；对方 <strong>' + esc(star(them.best)) + '</strong>。');
    if (us.worst && them.worst && us.presentCount >= 3 && them.presentCount >= 3) {
      function low(p) {
        var bits = [];
        if (p.raw.winRate != null) bits.push('赛季胜率 ' + Math.round(p.raw.winRate) + '%');
        if (p.raw.fire != null) bits.push('火力 ' + Math.round(p.raw.fire));
        if (p.raw.matches != null) bits.push('赛季 ' + Math.round(p.raw.matches) + ' 场');
        return p.name + '（综合 ' + p.ovr.toFixed(0) + (bits.length ? '，' + bits.join('，') : '') + '）';
      }
      notes.push('短板对比：我方 <strong>' + esc(low(us.worst)) + '</strong>；对方 <strong>' + esc(low(them.worst)) + '</strong>。');
    }
    function sampleRange(team) {
      if (team.minMatches === Infinity || team.maxMatches === 0) return '--';
      return team.minMatches === team.maxMatches ? (team.minMatches + ' 场') : (team.minMatches + '–' + team.maxMatches + ' 场');
    }
    notes.push('样本与口径：赛季场次 我方 ' + sampleRange(us) + '、对方 ' + sampleRange(them) + '，场次较少的选手数据波动更大；预测只使用个人主页的赛季总数据，观将台里的 K/D/A、胜负平、Rating Pro、WE 是本局实时数据，<strong>不参与</strong>赛前预测。');
    notes.push('模型预测：胜 <strong>' + (o.win * 100).toFixed(1) + '%</strong> / 平 <strong>' + (o.draw * 100).toFixed(1) + '%</strong> / 负 <strong>' + (o.loss * 100).toFixed(1) + '%</strong>，预期得分 <strong>' + (o.es * 100).toFixed(1) + '%</strong>；最可能胜局 <strong>' + (a.bestWinScore ? a.bestWinScore.label + '（' + (a.bestWinScore.prob * 100).toFixed(1) + '%）' : '--') + '</strong>，预计总回合 <strong>' + a.expectedRounds.toFixed(1) + '</strong>。');
    return notes;
  }

  /* ------------------------------------------------------------ 渲染片段 */
  function headerHtml() {
    return '<header class="pre-top"><div class="pre-brand">' + LOGO + '<div><strong>ELO LAB</strong><span>赛前预测</span></div></div><div class="pre-top-actions"><button class="btn ghost sm" id="btnSettings" type="button">设置</button><button class="btn ghost sm" id="btnArena" type="button">去观将台</button></div></header>';
  }
  function paramsText(a) {
    var s = a.settings;
    var w = WEIGHT_KEYS.map(function (k) { return WEIGHT_LABELS[k] + ' ' + Math.round(s.weights[k] / s.weightSum * 100) + '%'; }).join(' · ');
    return '当前模型参数：权重 ' + w + ' ｜ 队伍指数 ' + Math.round(s.avgW * 100) + '% 平均 + ' + Math.round((1 - s.avgW) * 100) + '% 前二 ｜ 指数差 ÷' + s.scale + ' ｜ 低场次收缩 ' + (s.shrinkK > 0 ? ('K=' + s.shrinkK) : '关闭') + '。可在右上角「设置」中调整。';
  }
  function factorRow(f) {
    var usTxt = f.us == null ? '--' : f.us.toFixed(f.fmt) + (f.unit || '');
    var themTxt = f.them == null ? '--' : f.them.toFixed(f.fmt) + (f.unit || '');
    var d = f.diff;
    var cls = (d == null || Math.abs(d) < 0.005) ? 'zero' : (d > 0 ? 'pos' : 'neg');
    var diffTxt = d == null ? '数据不足' : (d > 0 ? '+' : '') + d.toFixed(f.fmt) + (f.unit || '');
    var w = d == null ? 0 : Math.min(50, Math.max(3, Math.abs(d) / f.range * 50));
    var fill = (d != null && Math.abs(d) > 0.005) ? '<span class="pre-factor-fill ' + (d > 0 ? 'pos' : 'neg') + '" style="width:' + w.toFixed(1) + '%"></span>' : '';
    return '<div class="pre-factor"><div class="pre-factor-top"><span class="pre-factor-label">' + esc(f.label) + '</span><span class="pre-factor-vals"><b class="us">' + usTxt + '</b><i>vs</i><b class="them">' + themTxt + '</b><em class="' + cls + '">' + diffTxt + '</em></span></div><div class="pre-factor-bar">' + fill + '</div></div>';
  }
  function playerCard(p, idx, isTop, isLow, showSubs) {
    var present = p.present;
    var raw = present ? (p.raw || {}) : {};
    var tags = (p.tags || []).map(function (t) { return '<span class="badge gold">' + esc(t) + '</span>'; }).join('');
    var mark = isTop ? '<span class="pre-mark top">队内最高</span>' : (isLow ? '<span class="pre-mark">队内最低</span>' : '');
    var ovrBadge = present
      ? '<span class="pre-ovr ' + ovrClass(p.ovr) + '"><b>' + p.ovr.toFixed(0) + '</b><small>综合</small></span>'
      : '<span class="pre-ovr low"><b>--</b><small>综合</small></span>';
    var name = present ? (p.name || '未识别选手') : '未采集选手';
    var subsLine = '';
    if (showSubs && present) {
      subsLine = '<div class="pre-subs">子分（0–100）：' + WEIGHT_KEYS.map(function (k) {
        return WEIGHT_LABELS[k] + ' ' + (p.subs[k] != null ? p.subs[k].toFixed(0) : '--');
      }).join(' · ') + '</div>';
    }
    return '<div class="pre-player' + (isTop ? ' is-top' : '') + '">' +
      '<div class="pre-player-head"><span class="pre-player-rank">' + (idx + 1) + '</span><span class="pre-player-name">' + esc(name) + '</span>' + mark + ovrBadge + '</div>' +
      (tags ? '<div class="pre-player-tags">' + tags + '</div>' : '') +
      '<div class="pre-player-grid">' +
        '<div><span>战力</span><b>' + (raw.score != null ? Math.round(raw.score) : '--') + '</b></div>' +
        '<div><span>赛季 Rating</span><b>' + (raw.seasonRating != null ? raw.seasonRating.toFixed(2) : '--') + '</b></div>' +
        '<div><span>WE</span><b>' + (raw.we != null ? raw.we.toFixed(1) : '--') + '</b></div>' +
        '<div><span>ADR</span><b>' + (raw.adr != null ? Math.round(raw.adr) : '--') + '</b></div>' +
        '<div><span>爆头率</span><b>' + (raw.hs != null ? raw.hs.toFixed(1) + '%' : '--') + '</b></div>' +
        '<div><span>赛季胜率</span><b>' + (raw.winRate != null ? Math.round(raw.winRate) + '%' : '--') + '</b></div>' +
        '<div><span>火力</span><b>' + (raw.fire != null ? Math.round(raw.fire) : '--') + '</b></div>' +
        '<div><span>赛季场次</span><b>' + (raw.matches != null ? Math.round(raw.matches) : '--') + '</b></div>' +
      '</div>' +
      subsLine +
      (present && !p.hasProfile ? '<div class="pre-warn">未读取到个人主页的赛季数据，综合评分按 50 中性处理</div>' : '') +
    '</div>';
  }
  function teamPlayersHtml(team, isUs, title, showSubs) {
    var present = team.players.filter(function (p) { return p.present; }).sort(function (a, b) { return b.ovr - a.ovr; });
    var missing = team.players.filter(function (p) { return !p.present; });
    var all = present.concat(missing);
    var top = present.length >= 2 ? present[0] : null;
    var low = present.length >= 3 ? present[present.length - 1] : null;
    var cards = all.map(function (p, i) { return playerCard(p, i, p === top, p === low, showSubs); }).join('');
    return '<section class="card pre-players ' + (isUs ? 'us' : 'them') + '">' +
      '<div class="card-head"><h2>' + title + '</h2><span class="hint">平均综合 ' + team.avgOvr.toFixed(1) + ' · 前二 ' + team.top2Ovr.toFixed(1) + '</span></div>' +
      '<div class="pre-player-list">' + cards + '</div></section>';
  }

  function render(roster) {
    currentRoster = roster;
    var app = $('#preApp');
    if (!rosterHasData(roster)) {
      app.innerHTML = headerHtml() +
        '<section class="card pre-empty"><h2>还没有采集数据</h2>' +
        '<p>先采集本局双方 10 名选手的数据，再回到这里看赛前预测。</p>' +
        '<div class="pre-steps">1. 打开「完美世界电竞 → 完美平台 → 观将台 → 队员对比」<br>2. 点屏幕底部「开始采集」悬浮球，等待自动采集 10 人<br>3. 采集完成后会自动跳回本页并显示赛前预测</div>' +
        '<div class="pre-empty-actions"><button class="btn primary sm" id="btnArena2" type="button">去观将台采集</button><button class="btn ghost sm" id="btnSample" type="button">查看示例数据</button></div></section>' +
        '<div class="pre-foot">数据仅在本机计算 · 非官方预测</div>';
      bindEvents();
      return;
    }

    var a = E.preMatchAnalysis(roster.us, roster.them, settings);
    var o = a.outcome;
    var winPct = o.win * 100, drawPct = o.draw * 100, lossPct = o.loss * 100;
    var usAvgScore = a.us.avgScore, themAvgScore = a.them.avgScore;

    var hero = '<section class="card pre-hero">' +
      '<div class="pre-hero-head"><span class="pre-hero-title">本局赛前预测</span><span class="pre-verdict ' + a.verdictKey + '">' + esc(a.verdict) + '</span></div>' +
      '<div class="pre-vs">' +
        '<div class="pre-team us"><span class="pre-team-label">我方</span><strong>' + (usAvgScore != null ? Math.round(usAvgScore) : '--') + '</strong><small>平均战力</small></div>' +
        '<div class="pre-vs-mid"><span>VS</span><em>综合 ' + a.us.teamIndex.toFixed(1) + ' : ' + a.them.teamIndex.toFixed(1) + '</em></div>' +
        '<div class="pre-team them"><span class="pre-team-label">对方</span><strong>' + (themAvgScore != null ? Math.round(themAvgScore) : '--') + '</strong><small>平均战力</small></div>' +
      '</div>' +
      '<div class="pre-gauge-row">' +
        '<div class="pre-gauge">' + ringGauge(winPct, '赛前胜率') + '</div>' +
        '<div class="pre-hero-info">' +
          '<div class="pre-probs">' +
            '<div class="pre-prob win"><span>胜</span><strong>' + winPct.toFixed(1) + '%</strong></div>' +
            '<div class="pre-prob draw"><span>平</span><strong>' + drawPct.toFixed(1) + '%</strong></div>' +
            '<div class="pre-prob loss"><span>负</span><strong>' + lossPct.toFixed(1) + '%</strong></div>' +
          '</div>' +
          '<div class="pre-outcome-bar"><div class="outcome-seg win" style="width:' + winPct.toFixed(1) + '%"></div><div class="outcome-seg draw" style="width:' + drawPct.toFixed(1) + '%"></div><div class="outcome-seg loss" style="width:' + lossPct.toFixed(1) + '%"></div></div>' +
          '<div class="pre-scoreline">最可能胜局 <strong>' + (a.bestWinScore ? a.bestWinScore.label : '--') + '</strong> <em>' + (a.bestWinScore ? (a.bestWinScore.prob * 100).toFixed(1) + '%' : '') + '</em></div>' +
          '<div class="pre-rounds">平局 <em>' + drawPct.toFixed(1) + '%</em> · 预计总回合 <strong>' + a.expectedRounds.toFixed(1) + '</strong></div>' +
        '</div>' +
      '</div>' +
      '<p class="pre-conclusion">' + buildConclusion(a) + '</p>' +
    '</section>';

    var compare = '<section class="card pre-compare">' +
      '<div class="card-head"><h2>团队数据对比</h2><span class="hint">我方 vs 对方</span></div>' +
      '<div class="pre-factors">' + a.factors.map(factorRow).join('') + '</div>' +
    '</section>';

    var players = teamPlayersHtml(a.us, true, '我方选手', settings.showSubs) + teamPlayersHtml(a.them, false, '对方选手', settings.showSubs);

    var analysis = '<section class="card pre-analysis">' +
      '<div class="card-head"><h2>分析结论</h2><span class="hint">基于 10 名选手赛季数据</span></div>' +
      '<div class="pre-notes">' + buildNotes(a).map(function (n) { return '<div class="note-item"><span class="note-dot"></span><div class="note-text">' + n + '</div></div>'; }).join('') + '</div>' +
      '<div class="pre-params">' + paramsText(a) + '</div>' +
    '</section>';

    app.innerHTML = headerHtml() + hero + compare + players + analysis +
      '<div class="pre-foot">数据来源：观将台 + 个人主页（完美平台）· 仅在本机计算 · 非官方预测</div>';
    bindEvents();
  }

  function openArena() {
    if (window.Android && typeof window.Android.openArena === 'function') {
      try { window.Android.openArena(); return; } catch (e) { /* 忽略 */ }
    }
    toast('在手机 App 里点击会切到完美世界电竞的观将台');
  }
  function bindEvents() {
    ['#btnArena', '#btnArena2'].forEach(function (sel) {
      var b = $(sel); if (b) b.addEventListener('click', openArena);
    });
    var setBtn = $('#btnSettings');
    if (setBtn) setBtn.addEventListener('click', openSettings);
    var sample = $('#btnSample');
    if (sample) sample.addEventListener('click', function () {
      var r = normalizeRoster(SAMPLE_ROSTER);
      try { localStorage.setItem(STORE_KEY, JSON.stringify(r)); } catch (e) { /* 忽略 */ }
      render(r);
    });
  }

  /* ------------------------------------------------------------ 设置面板 */
  function openSettings() {
    renderSettings();
    var m = $('#settingsModal'); if (m) m.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeSettings() {
    var m = $('#settingsModal'); if (m) m.hidden = true;
    document.body.style.overflow = '';
  }
  function updateSettingsLabels() {
    var avg = Math.round(settings.avgW * 100);
    var a = $('#setAvgLabel'); if (a) a.textContent = '全队平均 ' + avg + '% · 队内前二 ' + (100 - avg) + '%';
    var sc = $('#setScaleLabel'); if (sc) sc.textContent = '指数差 ÷ ' + Math.round(settings.scale);
    var sh = $('#setShrinkLabel'); if (sh) sh.textContent = settings.shrinkK > 0 ? ('K = ' + Math.round(settings.shrinkK)) : '关闭';
    WEIGHT_KEYS.forEach(function (k) {
      var inp = $('#w_' + k); if (inp) inp.value = Math.round(settings.weights[k]);
      var out = $('[data-wo="' + k + '"]'); if (out) out.textContent = Math.round(settings.weights[k]) + '%';
    });
  }
  function rerenderMain() { render(currentRoster); }
  function renderSettings() {
    var root = $('#settingsRoot'); if (!root) return;
    var wRows = WEIGHT_KEYS.map(function (k) {
      return '<div class="pre-weight-row"><label for="w_' + k + '">' + WEIGHT_LABELS[k] + '</label><input class="pre-range" type="range" id="w_' + k + '" min="0" max="100" step="1" value="' + Math.round(settings.weights[k]) + '" data-w="' + k + '"><output data-wo="' + k + '">' + Math.round(settings.weights[k]) + '%</output></div>';
    }).join('');
    var presets = Object.keys(PRESETS).map(function (k) { return '<button class="btn ghost sm" type="button" data-preset="' + k + '">' + PRESETS[k].label + '</button>'; }).join('');
    root.innerHTML = '<div class="pre-modal" id="settingsModal" hidden><div class="pre-sheet" role="dialog" aria-modal="true" aria-label="预测设置">' +
      '<div class="pre-sheet-head"><h2>预测设置</h2><button class="btn ghost sm" id="setClose" type="button">完成</button></div>' +
      '<div class="pre-set-section"><div class="pre-set-title">指标权重 <small>合计始终为 100%</small></div><div class="pre-set-desc">只使用个人主页的赛季总数据；拖动某一项时，其余权重按比例自动调整。观将台的实时数据不参与。</div><div class="pre-presets">' + presets + '</div>' + wRows + '</div>' +
      '<div class="pre-set-section"><div class="pre-set-title">队伍综合指数 <small id="setAvgLabel"></small></div><div class="pre-set-desc">全队平均与队内前二（大腿）的占比；默认 65% 平均 + 35% 前二。</div><input class="pre-range" type="range" id="setAvg" min="50" max="100" step="5" value="' + Math.round(settings.avgW * 100) + '"></div>' +
      '<div class="pre-set-section"><div class="pre-set-title">指数差灵敏度 <small id="setScaleLabel"></small></div><div class="pre-set-desc">logit =（我方指数 − 对方指数）÷ 该值。数值越小，同样分差给出的胜率变化越大；默认 9。</div><input class="pre-range" type="range" id="setScale" min="4" max="16" step="1" value="' + Math.round(settings.scale) + '"></div>' +
      '<div class="pre-set-section"><div class="pre-set-title">低场次收缩 <small id="setShrinkLabel"></small></div><div class="pre-set-desc">赛季场次少的选手，综合评分向 50 中性收缩：置信度 = 场次 ÷（场次 + K）。K=0 关闭；建议 15–25。</div><input class="pre-range" type="range" id="setShrink" min="0" max="40" step="5" value="' + Math.round(settings.shrinkK) + '"></div>' +
      '<div class="pre-set-section"><div class="pre-set-row"><label for="setSubs">在选手卡片显示各指标子分</label><label class="pre-switch"><input type="checkbox" id="setSubs"' + (settings.showSubs ? ' checked' : '') + '><span></span></label></div></div>' +
      '<div class="pre-set-actions"><button class="btn ghost sm" id="setReset" type="button">恢复默认设置</button><button class="btn ghost sm" id="setClear" type="button">清空已保存名单</button></div>' +
    '</div></div>';
    bindSettingsEvents();
    updateSettingsLabels();
  }
  function bindSettingsEvents() {
    var modal = $('#settingsModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeSettings(); });
    var close = $('#setClose'); if (close) close.addEventListener('click', closeSettings);
    WEIGHT_KEYS.forEach(function (k) {
      var inp = $('#w_' + k);
      if (inp) inp.addEventListener('input', function () {
        settings.weights = rebalanceWeights(settings.weights, k, this.value);
        saveSettings();
        updateSettingsLabels();
        rerenderMain();
      });
    });
    var presetWrap = $('.pre-presets');
    if (presetWrap) presetWrap.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-preset]'); if (!btn) return;
      var p = PRESETS[btn.getAttribute('data-preset')]; if (!p) return;
      settings.weights = clone(p.weights);
      saveSettings();
      updateSettingsLabels();
      rerenderMain();
      toast('已切换权重：' + p.label);
    });
    var avg = $('#setAvg'); if (avg) avg.addEventListener('input', function () { settings.avgW = clamp(Number(this.value) / 100, 0.5, 1); saveSettings(); updateSettingsLabels(); rerenderMain(); });
    var scale = $('#setScale'); if (scale) scale.addEventListener('input', function () { settings.scale = clamp(Number(this.value), 4, 20); saveSettings(); updateSettingsLabels(); rerenderMain(); });
    var shrink = $('#setShrink'); if (shrink) shrink.addEventListener('input', function () { settings.shrinkK = clamp(Number(this.value), 0, 60); saveSettings(); updateSettingsLabels(); rerenderMain(); });
    var subs = $('#setSubs'); if (subs) subs.addEventListener('change', function () { settings.showSubs = this.checked; saveSettings(); rerenderMain(); });
    var reset = $('#setReset'); if (reset) reset.addEventListener('click', function () {
      settings = clone(DEFAULT_SETTINGS); saveSettings(); renderSettings();
      var m = $('#settingsModal'); if (m) m.hidden = false;
      rerenderMain(); toast('已恢复默认设置');
    });
    var clear = $('#setClear'); if (clear) clear.addEventListener('click', function () {
      try { localStorage.removeItem(STORE_KEY); } catch (e) { /* 忽略 */ }
      currentRoster = null;
      closeSettings();
      render(null);
      toast('已清空已保存的名单');
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { var m = $('#settingsModal'); if (m && !m.hidden) closeSettings(); }
  });

  window.addEventListener('hashchange', function () {
    var r = decodeHash();
    if (r) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(r)); } catch (e) { /* 忽略 */ }
      try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { /* 忽略 */ }
      render(r);
    }
  });

  var initial = loadRoster();
  currentRoster = initial;
  render(initial);
})();
