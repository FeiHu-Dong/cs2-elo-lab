/* =========================================================================
 * ELO LAB · 应用层（界面渲染、交互、本地存储、导入导出）
 * ========================================================================= */
(function () {
  'use strict';

  var E = window.EloEngine;
  var Demo = window.DemoData;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var STORAGE_KEY = 'cs2-elo-lab:v1';
  var RES_TEXT = { W: '胜', L: '败', D: '平' };
  var PAGES = {
    single: { title: '单局分析', subtitle: '拆解一局比赛的多维数据与胜率来源' },
    global: { title: '全局分析', subtitle: '从历史 ELO 数据反推机制规律，并预测下一局' },
    live: { title: '实时胜率', subtitle: '根据双方 10 名选手的数据、比分、经济与势头，实时评估本局胜率' },
    data: { title: '数据管理', subtitle: '导入你的真实对局数据，所有内容仅保存在本机浏览器' }
  };
  var MAPS = ['Mirage', 'Inferno', 'Ancient', 'Anubis', 'Nuke', 'Dust2', 'Train', 'Overpass', 'Cache', 'Vertigo'];
  var PARTIES = ['单排', '双排', '组排'];
  var MODES = ['天梯绿色对局', '天梯优先对局', '其他'];

  var state = {
    matches: [],
    source: 'demo',
    page: 'single',
    singleId: null,
    nextOpts: {},
    editingId: null,
    uid: 0,
    live: {
      p0Mode: 'auto', p0: 50, autoP0: E.BASE_WIN * 100, autoInfo: null,
      a: 0, b: 0, side: 'none', econDiff: 0,
      momentum: [0, 0, 0, 0, 0],
      usPlayers: blankPlayers(), themPlayers: blankPlayers()
    }
  };

  /* ------------------------------------------------------------ 小工具 */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function numOrNull(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'string' && v.trim() === '') return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function avg(arr) {
    var a = arr.filter(function (x) { return isNum(x); });
    return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null;
  }
  function fmt(v, d) { if (!isNum(v)) return '--'; return v.toFixed(d == null ? 1 : d); }
  function signed(v, d) { if (!isNum(v)) return '--'; var n = v.toFixed(d == null ? 1 : d); return (v > 0 ? '+' : '') + n; }
  function pct(v, d) { return (v * 100).toFixed(d == null ? 1 : d) + '%'; }
  function ppText(v) { return (v >= 0 ? '+' : '') + v.toFixed(1) + 'pp'; }
  function money(v) { return '$' + Math.round(v).toLocaleString('en-US'); }
  function signedMoney(v) {
    var n = Math.round(v);
    return (n > 0 ? '+$' : n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US');
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function nowLocalIso() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function normalizeDate(v) {
    if (typeof v === 'string') {
      var s = v.trim().replace(/\//g, '-');
      var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})/);
      if (m) return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]) + 'T' + pad2(+m[4]) + ':' + m[5];
      var m2 = s.match(/^(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/);
      if (m2) return new Date().getFullYear() + '-' + pad2(+m2[1]) + '-' + pad2(+m2[2]) + 'T' + pad2(+m2[3]) + ':' + m2[4];
      var d = new Date(s.replace(' ', 'T'));
      if (!isNaN(d.getTime())) return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    return nowLocalIso();
  }
  function fmtShort(iso) { return String(iso || '').slice(5, 7) + '-' + String(iso || '').slice(8, 10) + ' ' + String(iso || '').slice(11, 16); }
  function fmtFull(iso) { return String(iso || '').slice(0, 10) + ' ' + String(iso || '').slice(11, 16); }
  function fmtMD(iso) { return String(iso || '').slice(5, 10); }
  function deepClone(o) { return JSON.parse(JSON.stringify(o)); }
  function newId() { return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function sortedMatches() { return E.sortMatches(state.matches); }
  var toastTimer = null;
  function toast(msg, isErr) {
    var el = $('#toast'); if (!el) return;
    el.textContent = msg;
    el.className = 'toast' + (isErr ? ' err' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2800);
  }
  function countRecord(list) {
    var r = { w: 0, d: 0, l: 0 };
    list.forEach(function (m) { var x = E.resultOf(m); if (x === 'W') r.w++; else if (x === 'D') r.d++; else r.l++; });
    return r;
  }

  /* ------------------------------------------------------------ 数据规范 */
  function normalizePlayer(p) {
    if (!p || typeof p !== 'object') return null;
    var name = String(p.name || '选手').trim() || '选手';
    return {
      name: name,
      elo: numOrNull(p.elo), rating: numOrNull(p.rating), adr: numOrNull(p.adr),
      me: !!p.me
    };
  }
  function normalizeEcon(e) {
    if (!e || typeof e !== 'object') return null;
    var out = {};
    ['pistolWon', 'pistolTotal', 'ecoWins', 'ecoRounds', 'forceWins', 'forceRounds', 'avgEquip'].forEach(function (k) {
      var v = numOrNull(e[k]); if (v != null) out[k] = v;
    });
    if (out.pistolWon != null && out.pistolTotal == null) out.pistolTotal = 2;
    if (out.pistolWon == null && out.ecoRounds == null && out.forceRounds == null && out.avgEquip == null) return null;
    return out;
  }
  function normalizeMatch(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var scoreUs = numOrNull(raw.scoreUs), scoreThem = numOrNull(raw.scoreThem);
    var eloBefore = numOrNull(raw.eloBefore), eloAfter = numOrNull(raw.eloAfter);
    if (scoreUs == null || scoreThem == null || eloBefore == null || eloAfter == null) return null;
    var m = {
      id: raw.id ? String(raw.id) : newId(),
      date: normalizeDate(raw.date),
      map: String(raw.map || '未知地图').trim() || '未知地图',
      mode: String(raw.mode || '天梯绿色对局').trim() || '天梯绿色对局',
      party: String(raw.party || '单排').trim() || '单排',
      result: E.resultFromScore(scoreUs, scoreThem),
      scoreUs: Math.round(scoreUs), scoreThem: Math.round(scoreThem),
      kills: numOrNull(raw.kills) != null ? numOrNull(raw.kills) : 0,
      deaths: numOrNull(raw.deaths) != null ? numOrNull(raw.deaths) : 0,
      assists: numOrNull(raw.assists) != null ? numOrNull(raw.assists) : 0,
      adr: numOrNull(raw.adr) != null ? numOrNull(raw.adr) : 0,
      rws: numOrNull(raw.rws) != null ? numOrNull(raw.rws) : 0,
      rating: numOrNull(raw.rating) != null ? numOrNull(raw.rating) : 1.0,
      we: numOrNull(raw.we) != null ? numOrNull(raw.we) : 0,
      eloBefore: eloBefore, eloAfter: eloAfter
    };
    ['oppAvgElo', 'oppAvgRating', 'usAvgRating', 'themAvgRating', 'usAvgAdr', 'themAvgAdr'].forEach(function (k) {
      var v = numOrNull(raw[k]); if (v != null) m[k] = v;
    });
    ['us', 'them'].forEach(function (side) {
      var src = raw[side];
      if (!src || typeof src !== 'object') return;
      var t = {};
      if (Array.isArray(src.players)) {
        var ps = src.players.map(normalizePlayer).filter(Boolean);
        if (ps.length) t.players = ps;
      }
      if (src.econ) { var ec = normalizeEcon(src.econ); if (ec) t.econ = ec; }
      if (Object.keys(t).length) m[side] = t;
    });
    return m;
  }

  /* ------------------------------------------------------------ 实时选手数据 */
  function blankPlayer() { return { name: '', elo: null, rating: 1.0, adr: null, kills: null, deaths: null, extra: null }; }
  function blankPlayers() { var a = []; for (var i = 0; i < 5; i++) a.push(blankPlayer()); return a; }
  function normalizeRosterPlayers(list) {
    var out = blankPlayers();
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < 5; i++) {
      var p = list[i] || {};
      out[i] = {
        name: p.name ? String(p.name).slice(0, 20) : '',
        elo: numOrNull(p.elo),
        rating: numOrNull(p.rating) != null ? clamp(numOrNull(p.rating), 0.2, 3.0) : 1.0,
        adr: numOrNull(p.adr),
        kills: numOrNull(p.kills),
        deaths: numOrNull(p.deaths),
        extra: (p.extra && typeof p.extra === 'object') ? p.extra : null
      };
    }
    return out;
  }
  function rosterFromMatch(match) {
    if (!match || !match.us || !match.them) return null;
    var up = match.us.players, tp = match.them.players;
    if (!Array.isArray(up) || !Array.isArray(tp) || !up.length || !tp.length) return null;
    function conv(list) {
      var out = blankPlayers();
      for (var i = 0; i < 5 && i < list.length; i++) {
        out[i] = { name: list[i].name ? String(list[i].name).slice(0, 20) : '', elo: numOrNull(list[i].elo), rating: 1.0, adr: null, kills: null, deaths: null };
      }
      return out;
    }
    return { us: conv(up), them: conv(tp) };
  }
  function latestRosterMatch() {
    var sorted = sortedMatches();
    for (var i = sorted.length - 1; i >= 0; i--) {
      var r = rosterFromMatch(sorted[i]);
      if (r) return { match: sorted[i], roster: r };
    }
    return null;
  }
  function prefillRosterFromLatest() {
    var found = latestRosterMatch();
    if (!found) { state.live.usPlayers = blankPlayers(); state.live.themPlayers = blankPlayers(); return false; }
    state.live.usPlayers = found.roster.us; state.live.themPlayers = found.roster.them;
    return true;
  }
  function clearRosterState() { state.live.usPlayers = blankPlayers(); state.live.themPlayers = blankPlayers(); }

  /* 应用一份选手名单：
   *  - 采集脚本的 roster JSON：{ us:[...], them:[...] }
   *  - 采集脚本的原始 JSON：{ players:[{side:'us'|'them', arena:{...}, profile:{...}}] }
   *  - 也兼容 { us:[...], them:[...] } 中带 extra 字段的名单
   */
  function applyRosterData(data, silent) {
    if (!data || typeof data !== 'object') return false;
    var us = [], them = [], count = 0;
    if (Array.isArray(data.players) && data.players.length && data.players[0] && data.players[0].arena) {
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
            we: pr.we != null ? pr.we : null, hs: pr.hs != null ? pr.hs : null, winRate: pr.winRate != null ? pr.winRate : null,
            seasonRating: pr.rating != null ? pr.rating : null, matches: pr.matches != null ? pr.matches : null,
            fire: pr.fire != null ? pr.fire : null, tags: pr.tags || [], arenaWe: a.we != null ? a.we : null,
            wld: a.wld || '', kda: a.kda || ''
          } : null
        };
        (p.side === 'us' ? us : them).push(item);
        if (p.profile) count++;
      });
    } else if (Array.isArray(data.us) || Array.isArray(data.them)) {
      us = Array.isArray(data.us) ? data.us : [];
      them = Array.isArray(data.them) ? data.them : [];
      us.concat(them).forEach(function (p) { if (p && p.extra) count++; });
    } else {
      return false;
    }
    state.live.usPlayers = normalizeRosterPlayers(us);
    state.live.themPlayers = normalizeRosterPlayers(them);
    state.live.p0Mode = 'auto';
    if (!silent) {
      saveState();
      syncRosterInputs();
      renderLiveResults();
    }
    return true;
  }

  function importRosterFromHash(silent) {
    var m = String(location.hash || '').match(/roster=([A-Za-z0-9_\-]+)/);
    if (!m) return false;
    try {
      var b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var json = new TextDecoder('utf-8').decode(bytes);
      var data = JSON.parse(json);
      return applyRosterData(data, silent);
    } catch (err) {
      return false;
    }
  }

  /* ------------------------------------------------------------ 本地存储 */
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1, source: state.source, matches: state.matches,
        liveRoster: { us: state.live.usPlayers, them: state.live.themPlayers }
      }));
    } catch (err) { /* 忽略隐私模式/配额错误 */ }
  }
  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var data = JSON.parse(raw);
        if (Array.isArray(data.matches)) {
          state.matches = data.matches.map(normalizeMatch).filter(Boolean);
          state.source = data.source === 'user' ? 'user' : 'demo';
          if (data.liveRoster) {
            state.live.usPlayers = normalizeRosterPlayers(data.liveRoster.us);
            state.live.themPlayers = normalizeRosterPlayers(data.liveRoster.them);
          } else if (state.source === 'demo') {
            prefillRosterFromLatest();
          }
          return;
        }
      }
    } catch (err) { /* 损坏数据时回退演示数据 */ }
    state.matches = Demo.generate();
    state.source = 'demo';
    prefillRosterFromLatest();
    saveState();
  }

  function refreshAutoPrior() {
    var sorted = sortedMatches();
    if (!sorted.length) {
      state.live.autoP0 = E.BASE_WIN * 100;
      state.live.autoInfo = null;
      return;
    }
    var p = E.predictNext(sorted, { sims: 1, seed: 1 });
    state.live.autoP0 = p.medianOutcome.win * 100;
    state.live.autoInfo = p;
  }

  function finalizeDataChange() {
    state.matches = E.sortMatches(state.matches.map(normalizeMatch).filter(Boolean));
    if (!state.matches.some(function (m) { return m.id === state.singleId; })) {
      state.singleId = state.matches.length ? state.matches[state.matches.length - 1].id : null;
    }
    state.nextOpts = {};
    refreshAutoPrior();
    saveState();
    renderTopbar();
    renderSideData();
    renderCurrentPage();
    syncLiveInputs();
    if (state.page === 'live') renderLiveResults();
  }

  /* ------------------------------------------------------------ 顶栏 / 侧栏 */
  function renderTopbar() {
    var el = $('#topStats');
    var sorted = sortedMatches();
    if (!sorted.length) {
      el.innerHTML = '<span class="top-source user">暂无对局数据</span>';
      return;
    }
    var last = sorted[sorted.length - 1];
    var rec = countRecord(sorted);
    el.innerHTML =
      '<span class="top-stat"><span>当前 ELO</span><strong class="teal">' + last.eloAfter + '</strong></span>' +
      '<span class="top-stat"><span>战绩</span><strong>' + rec.w + '胜 ' + rec.d + '平 ' + rec.l + '负</strong></span>' +
      '<span class="top-source ' + (state.source === 'demo' ? '' : 'user') + '">' + (state.source === 'demo' ? '演示数据' : '我的数据') + '</span>';
  }
  function renderSideData() {
    var chip = $('#sideDataChip');
    chip.className = 'side-data ' + (state.source === 'demo' ? 'demo' : '');
    chip.innerHTML = '<span class="dot"></span><div><strong>' + (state.source === 'demo' ? '演示数据' : '我的数据') + '</strong><span>' + state.matches.length + ' 场 · 本地存储</span></div>';
  }

  /* ------------------------------------------------------------ 导航 */
  function go(page) {
    if (!PAGES[page]) page = 'single';
    state.page = page;
    $$('.nav-item').forEach(function (b) { b.classList.toggle('active', b.dataset.page === page); });
    var activeNav = $('.nav-item.active');
    if (activeNav && activeNav.scrollIntoView) { try { activeNav.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (err) { /* 忽略旧浏览器 */ } }
    $$('.page').forEach(function (p) { p.classList.toggle('hidden', p.id !== 'page-' + page); });
    $('#pageTitle').textContent = PAGES[page].title;
    $('#pageSubtitle').textContent = PAGES[page].subtitle;
    closeTip();
    if (page === 'live') { syncLiveInputs(); renderLiveResults(); }
    else renderCurrentPage();
    renderTopbar();
    renderSideData();
    window.scrollTo(0, 0);
  }
  function renderCurrentPage() {
    if (state.page === 'single') renderSingle();
    else if (state.page === 'global') renderGlobal();
    else if (state.page === 'live') renderLiveResults();
    else if (state.page === 'data') renderData();
  }

  /* ------------------------------------------------------------ 通用 UI 片段 */
  function emptyState(title, text, actions) {
    var acts = (actions || []).map(function (a) {
      return '<button class="btn ' + (a.primary ? 'primary' : 'ghost') + '" type="button" data-empty-action="' + a.action + '">' + esc(a.label) + '</button>';
    }).join('');
    return '<div class="empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5M4 19h16M7 15l4-5 3 3 4-7"/></svg>' +
      '<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p><div class="empty-actions">' + acts + '</div></div>';
  }

  function ringGauge(pctVal, opts) {
    opts = opts || {};
    var r = 54, c = 2 * Math.PI * r;
    var p = clamp(pctVal, 0, 100);
    var id = 'gaugeGrad' + (++state.uid);
    var target = c * (1 - p / 100);
    var animate = !!opts.animate;
    return '<svg class="gauge" viewBox="0 0 140 140" role="img" aria-label="' + esc(opts.label || '胜率') + ' ' + p.toFixed(1) + '%">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3cf2d5"/><stop offset="1" stop-color="#3f8cff"/></linearGradient></defs>' +
      '<circle class="gauge-track" cx="70" cy="70" r="' + r + '"></circle>' +
      '<circle class="gauge-fill" cx="70" cy="70" r="' + r + '" stroke="url(#' + id + ')" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (animate ? c.toFixed(1) : target.toFixed(1)) + '"' + (animate ? ' data-offset="' + target.toFixed(1) + '"' : '') + ' transform="rotate(-90 70 70)"></circle>' +
      '<text class="gauge-num" x="70" y="69">' + p.toFixed(1) + '<tspan class="gauge-unit">%</tspan></text>' +
      '<text class="gauge-label" x="70" y="91">' + esc(opts.label || '胜率') + '</text>' +
      '</svg>';
  }
  function animateGauges(root) {
    requestAnimationFrame(function () {
      $$('.gauge-fill[data-offset]', root || document).forEach(function (el) {
        el.style.strokeDashoffset = el.getAttribute('data-offset');
      });
    });
  }

  function radarChart(axes) {
    var cx = 160, cy = 152, R = 96, n = axes.length;
    function pt(i, v) {
      var ang = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + Math.cos(ang) * R * v, cy + Math.sin(ang) * R * v];
    }
    function poly(vals) {
      return axes.map(function (_, i) { var q = pt(i, clamp(vals[i], 0.02, 1)); return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
    }
    var s = '<svg class="radar-svg" viewBox="0 0 320 300" role="img" aria-label="双方阵容雷达对比">';
    [0.25, 0.5, 0.75, 1].forEach(function (lv) {
      s += '<polygon class="radar-grid" points="' + poly(axes.map(function () { return lv; })) + '"/>';
    });
    axes.forEach(function (ax, i) {
      var q = pt(i, 1);
      s += '<line class="radar-axis" x1="' + cx + '" y1="' + cy + '" x2="' + q[0].toFixed(1) + '" y2="' + q[1].toFixed(1) + '"/>';
    });
    axes.forEach(function (ax, i) {
      var ang = -Math.PI / 2 + i * 2 * Math.PI / n;
      var q = pt(i, 1.21), cos = Math.cos(ang);
      var anchor = Math.abs(cos) < 0.25 ? 'middle' : (cos > 0 ? 'start' : 'end');
      s += '<text class="radar-label" x="' + q[0].toFixed(1) + '" y="' + (q[1] + 4).toFixed(1) + '" text-anchor="' + anchor + '">' + esc(ax.label) + '</text>';
    });
    var usVals = axes.map(function (a) { return a.a; }), themVals = axes.map(function (a) { return a.b; });
    s += '<polygon class="radar-poly them" points="' + poly(themVals) + '"><title>对手：' + esc(axes.map(function (a) { return a.label + ' ' + Math.round(a.b * 100); }).join(' / ')) + '</title></polygon>';
    s += '<polygon class="radar-poly us" points="' + poly(usVals) + '"><title>我方：' + esc(axes.map(function (a) { return a.label + ' ' + Math.round(a.a * 100); }).join(' / ')) + '</title></polygon>';
    axes.forEach(function (ax, i) {
      var a = pt(i, clamp(ax.a, 0.02, 1)), b = pt(i, clamp(ax.b, 0.02, 1));
      s += '<circle class="radar-dot them" cx="' + b[0].toFixed(1) + '" cy="' + b[1].toFixed(1) + '" r="3"/>';
      s += '<circle class="radar-dot us" cx="' + a[0].toFixed(1) + '" cy="' + a[1].toFixed(1) + '" r="3"/>';
    });
    return s + '</svg>';
  }

  function compareItem(label, us, them) {
    return '<div class="compare-item"><span class="compare-label">' + esc(label) + '</span><span class="compare-vals"><span class="us">' + esc(us) + '</span><span class="vs">vs</span><span class="them">' + esc(them) + '</span></span></div>';
  }

  /* =========================================================================
   * 单局分析
   * ========================================================================= */
  function statDelta(cur, base, digits) {
    if (!isNum(cur) || !isNum(base)) return '<div class="stat-delta flat">暂无对比样本</div>';
    var d = cur - base;
    var eps = 0.5 * Math.pow(10, -digits);
    var cls = d > eps ? 'up' : (d < -eps ? 'down' : 'flat');
    var arrow = cls === 'up' ? '↑' : (cls === 'down' ? '↓' : '·');
    return '<div class="stat-delta ' + cls + '">' + arrow + ' 较其他场 ' + signed(d, digits) + '</div>';
  }

  function renderSingle() {
    var el = $('#page-single');
    var sorted = sortedMatches();
    if (!sorted.length) {
      el.innerHTML = emptyState('还没有对局数据', '先载入演示数据体验完整分析，或到「数据管理」录入 / 导入你的真实战绩。', [
        { label: '载入演示数据', action: 'load-demo', primary: true },
        { label: '去数据管理', action: 'goto-data' }
      ]);
      return;
    }
    var match = null;
    for (var i = 0; i < sorted.length; i++) if (sorted[i].id === state.singleId) { match = sorted[i]; break; }
    if (!match) { match = sorted[sorted.length - 1]; state.singleId = match.id; }
    var idx = sorted.indexOf(match);
    var a = E.analyzeMatch(match, state.matches);

    var others = state.matches.filter(function (m) { return m.id !== match.id; });
    var oRating = avg(others.map(function (m) { return numOrNull(m.rating); }));
    var oAdr = avg(others.map(function (m) { return numOrNull(m.adr); }));
    var oRws = avg(others.map(function (m) { return numOrNull(m.rws); }));
    var oWe = avg(others.map(function (m) { return numOrNull(m.we); }));

    var kd = (numOrNull(match.deaths) || 0) > 0 ? (numOrNull(match.kills) || 0) / numOrNull(match.deaths) : (numOrNull(match.kills) || 0);
    var eloDelta = match.eloAfter - match.eloBefore;
    var rev = a.eloReview;
    var revFit = rev.fit;

    /* 选择器 */
    var options = sorted.slice().reverse().map(function (m) {
      return '<option value="' + esc(m.id) + '"' + (m.id === match.id ? ' selected' : '') + '>' +
        fmtShort(m.date) + ' · ' + RES_TEXT[m.result] + ' ' + m.scoreUs + ':' + m.scoreThem + ' · ' + esc(m.map) + '</option>';
    }).join('');
    var matchBar = '<div class="match-bar">' +
      '<button class="icon-btn" type="button" data-nav-match="-1" title="更早一局" aria-label="更早一局"' + (idx <= 0 ? ' disabled' : '') + '>‹</button>' +
      '<div class="select-wrap"><select id="singleSelect" aria-label="选择对局">' + options + '</select></div>' +
      '<button class="icon-btn" type="button" data-nav-match="1" title="更新一局" aria-label="更新一局"' + (idx >= sorted.length - 1 ? ' disabled' : '') + '>›</button>' +
      '<span class="hint">共 ' + sorted.length + ' 场 · 点击图表或列表可切换</span>' +
      '</div>';

    /* Hero */
    var heroCls = match.result === 'L' ? 'hero-loss' : (match.result === 'D' ? 'hero-draw' : '');
    var hero = '<div class="match-hero card ' + heroCls + '">' +
      '<div class="hero-left">' +
        '<div class="hero-result ' + match.result + '">' + RES_TEXT[match.result] + '</div>' +
        '<div>' +
          '<div class="hero-score"><span class="score-us ' + (match.result === 'L' ? 'lost' : '') + '">' + match.scoreUs + '</span><span class="colon">:</span><span class="score-them ' + (match.result === 'W' ? 'won' : '') + '">' + match.scoreThem + '</span></div>' +
          '<div class="hero-meta"><span>' + fmtFull(match.date) + '</span><span>' + esc(match.map) + '</span><span>' + esc(match.mode) + '</span><span>' + esc(match.party) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="hero-right">' +
        '<div class="elo-change"><span class="elo-before">' + match.eloBefore + '</span><span class="elo-arrow">→</span><span class="elo-after">' + match.eloAfter + '</span><span class="delta-badge ' + (eloDelta > 0 ? 'up' : eloDelta < 0 ? 'down' : 'flat') + '">' + signed(eloDelta, 0) + '</span></div>' +
        '<div class="elo-sub">' + (rev.available ? ('ELO 结算：模型预期 ' + signed(rev.expectedDelta, 1) + ' · 偏差 ' + signed(rev.actualDelta - rev.expectedDelta, 1)) : 'ELO 变化') + '</div>' +
      '</div>' +
    '</div>';

    /* 数据瓦片 */
    var netRounds = match.scoreUs - match.scoreThem;
    var tiles = '<div class="stat-grid">' +
      '<div class="stat-tile"><div class="stat-label">K / D / A</div><div class="stat-value">' + (match.kills || 0) + ' / ' + (match.deaths || 0) + ' / ' + (match.assists || 0) + '</div><div class="stat-delta flat">K/D ' + kd.toFixed(2) + '</div></div>' +
      '<div class="stat-tile"><div class="stat-label">ADR</div><div class="stat-value">' + fmt(match.adr, 0) + '</div>' + statDelta(match.adr, oAdr, 1) + '</div>' +
      '<div class="stat-tile"><div class="stat-label">RWS</div><div class="stat-value">' + fmt(match.rws, 1) + '</div>' + statDelta(match.rws, oRws, 1) + '</div>' +
      '<div class="stat-tile"><div class="stat-label">RATING PRO</div><div class="stat-value">' + fmt(match.rating, 2) + '</div>' + statDelta(match.rating, oRating, 2) + '</div>' +
      '<div class="stat-tile"><div class="stat-label">WE 评分</div><div class="stat-value">' + fmt(match.we, 1) + '</div>' + statDelta(match.we, oWe, 1) + '</div>' +
      '<div class="stat-tile"><div class="stat-label">净胜回合</div><div class="stat-value" style="color:' + (netRounds > 0 ? 'var(--teal)' : netRounds < 0 ? '#ff8b9c' : 'var(--gold)') + '">' + signed(netRounds, 0) + '</div><div class="stat-delta flat">先到 13 分 · 12:12 判平</div></div>' +
    '</div>';

    /* 胜率推演 */
    var winPct = a.outcome.win * 100, drawPct = a.outcome.draw * 100, lossPct = a.outcome.loss * 100;
    var maxAbs = Math.max.apply(null, [1].concat(a.breakdown.map(function (b) { return Math.abs(b.pp); })));
    var contribHtml = a.breakdown.map(function (b) {
      var w = Math.min(50, Math.abs(b.pp) / maxAbs * 50);
      var cls = b.pp > 0.05 ? 'pos' : (b.pp < -0.05 ? 'neg' : 'zero');
      var valTxt = b.available ? ppText(b.pp) : '0.0pp';
      var fill = Math.abs(b.pp) > 0.05 ? '<div class="contrib-fill ' + (b.pp > 0 ? 'pos' : 'neg') + '" style="width:' + w.toFixed(1) + '%"></div>' : '';
      return '<div class="contrib-row ' + (b.available ? '' : 'off') + '">' +
        '<div class="contrib-head"><span class="contrib-label">' + esc(b.label) + '</span><span class="contrib-val ' + cls + '">' + valTxt + '</span></div>' +
        '<div class="contrib-detail">' + esc(b.detail) + '</div>' +
        '<div class="contrib-bar">' + fill + '</div></div>';
    }).join('');
    var winCard = '<div class="card win-card">' +
      '<div class="card-head"><h2>本局胜率推演</h2><span class="hint">综合胜率 = 赛前信息 + 本局经济</span></div>' +
      '<div class="win-top">' +
        '<div class="gauge-wrap">' + ringGauge(winPct, { label: '综合胜率', animate: true }) + '</div>' +
        '<div class="win-summary">' +
          '<h3>赛前基础胜率（不含局内经济） <strong style="color:var(--text)">' + (a.preOnly.win * 100).toFixed(1) + '%</strong></h3>' +
          '<div class="outcome-bar">' +
            '<div class="outcome-seg win" style="width:' + winPct.toFixed(1) + '%"></div>' +
            '<div class="outcome-seg draw" style="width:' + drawPct.toFixed(1) + '%"></div>' +
            '<div class="outcome-seg loss" style="width:' + lossPct.toFixed(1) + '%"></div>' +
          '</div>' +
          '<div class="outcome-legend"><span><i class="win"></i>胜 <strong>' + winPct.toFixed(1) + '%</strong></span><span><i class="draw"></i>平 <strong>' + drawPct.toFixed(1) + '%</strong></span><span><i class="loss"></i>负 <strong>' + lossPct.toFixed(1) + '%</strong></span></div>' +
          '<p class="hint" style="margin-top:10px;line-height:1.65">12:12 判平：均势局胜率约 41.9%、平局约 16.1%。赛前基础胜率低于 35% 仍取胜会标记为「以弱胜强」。</p>' +
        '</div>' +
      '</div>' +
      '<div class="verdict ' + a.verdict.key + '"><span class="v-icon"></span><div><div class="verdict-title">' + esc(a.verdict.title) + '</div><div class="verdict-text">' + esc(a.verdict.text) + '</div></div></div>' +
      '<div class="contrib-list">' + contribHtml + '</div>' +
      '<div class="contrib-foot"><span>均势基准 <strong>' + (a.baseRate * 100).toFixed(1) + '%</strong>（平局 16.1%）</span><span>Shapley 归因 · 合计 = 综合胜率 − 基准</span></div>' +
    '</div>';

    /* 阵容对比 */
    var comps = a.prior.components;
    var eloData = comps[0].data, lineupData = comps[1].data;
    var usAvg = a.prior.usAvg, themAvg = a.prior.themAvg;
    var cmp = [
      compareItem('平均 ELO', String(Math.round(eloData.eloUs)), eloData.eloThem != null ? String(Math.round(eloData.eloThem)) : '--'),
      compareItem('平均 Rating', lineupData.ratingUs.toFixed(2), lineupData.ratingThem.toFixed(2)),
      compareItem('平均 ADR', String(Math.round(lineupData.adrUs)), String(Math.round(lineupData.adrThem)))
    ];
    if (usAvg && themAvg) {
      cmp.push(compareItem('队内最高 Rating', usAvg.top != null ? usAvg.top.toFixed(2) : '--', themAvg.top != null ? themAvg.top.toFixed(2) : '--'));
      cmp.push(compareItem('Rating 离散度', usAvg.ratingSd != null ? usAvg.ratingSd.toFixed(2) : '--', themAvg.ratingSd != null ? themAvg.ratingSd.toFixed(2) : '--'));
    }
    var lineupHtml;
    if (usAvg && themAvg && usAvg.count && themAvg.count) {
      var econUs = a.econ.us, econThem = a.econ.them;
      var axes = [
        { label: '天梯分', a: clamp((usAvg.elo - 1050) / 350, 0.08, 0.98), b: clamp((themAvg.elo - 1050) / 350, 0.08, 0.98) },
        { label: '火力', a: clamp((usAvg.rating - 0.75) / 0.7, 0.08, 0.98), b: clamp((themAvg.rating - 0.75) / 0.7, 0.08, 0.98) },
        { label: '输出', a: clamp((usAvg.adr - 50) / 60, 0.08, 0.98), b: clamp((themAvg.adr - 50) / 60, 0.08, 0.98) },
        { label: '经济', a: clamp(0.5 + (econUs ? econUs.score : 0) * 0.4, 0.08, 0.98), b: clamp(0.5 + (econThem ? econThem.score : 0) * 0.4, 0.08, 0.98) },
        { label: '深度', a: clamp(((usAvg.top2 || 1) - 0.8) / 0.65, 0.08, 0.98), b: clamp(((themAvg.top2 || 1) - 0.8) / 0.65, 0.08, 0.98) }
      ];
      lineupHtml = '<div class="lineup-body">' +
        '<div class="radar-wrap"><div style="width:100%">' + radarChart(axes) + '<div class="radar-legend"><span><i class="us"></i>我方</span><span><i class="them"></i>对手</span></div></div></div>' +
        '<div class="compare-grid">' + cmp.join('') + '</div></div>';
    } else {
      lineupHtml = '<div class="lineup-body"><div class="compare-grid" style="flex-basis:100%">' + cmp.join('') + '</div></div>' +
        '<p class="hint" style="margin-top:12px;line-height:1.65">本局未录入双方选手明细，雷达图不可用；以上数值来自汇总字段或中性默认值（对手 Rating 默认 1.00、ADR 默认 70）。</p>';
    }
    var lineupCard = '<div class="card"><div class="card-head"><h2>双方阵容对比</h2><span class="hint">赛前纸面 · 经济与深度</span></div>' + lineupHtml + '</div>';

    /* 选手明细 */
    function teamTable(side, team, avgData, isUs) {
      var players = (team && Array.isArray(team.players)) ? team.players.slice() : [];
      if (!players.length) {
        return '<div class="team-table ' + (isUs ? 'us' : 'them') + '"><div class="team-table-head"><span>' + (isUs ? '我方阵容' : '对手阵容') + '</span><span class="avg">未录入明细</span></div><div class="split-empty" style="padding:14px 13px">暂无选手数据，可在数据管理中通过 JSON 导入完整阵容。</div></div>';
      }
      players.sort(function (x, y) { return (y.rating || 0) - (x.rating || 0); });
      var topName = players[0] ? players[0].name : null;
      if (isUs) {
        var mi = -1;
        for (var k = 0; k < players.length; k++) if (players[k].me) { mi = k; break; }
        if (mi > 0) { var me = players.splice(mi, 1)[0]; players.unshift(me); }
      }
      var rows = players.map(function (p) {
        var top = p.name === topName ? '<span class="top-mark" title="队内最高 Rating">★</span>' : '';
        return '<tr><td><span class="player-name ' + (p.me ? 'me' : '') + '" title="' + esc(p.name) + '">' + esc(p.name) + (p.me ? '（我）' : '') + top + '</span></td>' +
          '<td>' + (p.elo != null ? Math.round(p.elo) : '--') + '</td>' +
          '<td>' + (p.rating != null ? p.rating.toFixed(2) : '--') + '</td>' +
          '<td>' + (p.adr != null ? Math.round(p.adr) : '--') + '</td></tr>';
      }).join('');
      var avgTxt = avgData ? ('ELO ' + Math.round(avgData.elo) + ' · R ' + avgData.rating.toFixed(2) + ' · ADR ' + Math.round(avgData.adr)) : '';
      return '<div class="team-table ' + (isUs ? 'us' : 'them') + '">' +
        '<div class="team-table-head"><span>' + (isUs ? '我方阵容' : '对手阵容') + '</span><span class="avg">' + avgTxt + '</span></div>' +
        '<table><thead><tr><th>选手</th><th>ELO</th><th>Rating</th><th>ADR</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }
    var playersCard = '<div class="card"><div class="card-head"><h2>双方选手明细</h2><span class="hint">赛前近况 · 按 Rating 排序</span></div>' +
      '<div class="teams-tables">' + teamTable('us', a.teams.us, usAvg, true) + teamTable('them', a.teams.them, themAvg, false) + '</div></div>';

    /* 经济复盘 */
    var econCard;
    if (!a.econ.us || !a.econ.them) {
      econCard = '<div class="card"><div class="card-head"><h2>经济表现复盘</h2><span class="hint">手枪局 · ECO · 强起 · 装备</span></div>' +
        '<div class="split-empty">本局未录入双方经济数据。可在「数据管理 → 编辑」中补充手枪局、ECO、强起与平均装备，或导入含经济字段的 JSON。</div></div>';
    } else {
      function econRow(name, usRate, themRate, usTxt, themTxt) {
        return '<div class="econ-row"><div class="econ-row-head"><span class="name">' + name + '</span><span class="vals"><span class="us">' + usTxt + '</span><span class="them">' + themTxt + '</span></span></div>' +
          '<div class="econ-bars">' +
            '<div class="econ-bar us"><div class="econ-bar-fill" style="width:' + clamp(usRate * 100, 0, 100).toFixed(1) + '%"></div></div>' +
            '<div class="econ-bar them"><div class="econ-bar-fill" style="width:' + clamp(themRate * 100, 0, 100).toFixed(1) + '%"></div></div>' +
          '</div></div>';
      }
      var eu = a.econ.us, et = a.econ.them;
      var econRows = '';
      econRows += econRow('手枪局胜率', eu.pistolRate, et.pistolRate,
        (eu.raw.pistolWon != null ? eu.raw.pistolWon : 0) + '/' + (eu.raw.pistolTotal != null ? eu.raw.pistolTotal : 2) + ' <small>' + pct(eu.pistolRate, 0) + '</small>',
        (et.raw.pistolWon != null ? et.raw.pistolWon : 0) + '/' + (et.raw.pistolTotal != null ? et.raw.pistolTotal : 2) + ' <small>' + pct(et.pistolRate, 0) + '</small>');
      econRows += econRow('ECO 翻盘率', eu.ecoConv, et.ecoConv,
        (eu.raw.ecoWins != null ? eu.raw.ecoWins : 0) + '/' + (eu.raw.ecoRounds != null ? eu.raw.ecoRounds : 0) + ' <small>' + pct(eu.ecoConv, 0) + '</small>',
        (et.raw.ecoWins != null ? et.raw.ecoWins : 0) + '/' + (et.raw.ecoRounds != null ? et.raw.ecoRounds : 0) + ' <small>' + pct(et.ecoConv, 0) + '</small>');
      econRows += econRow('强起局胜率', eu.forceConv, et.forceConv,
        (eu.raw.forceWins != null ? eu.raw.forceWins : 0) + '/' + (eu.raw.forceRounds != null ? eu.raw.forceRounds : 0) + ' <small>' + pct(eu.forceConv, 0) + '</small>',
        (et.raw.forceWins != null ? et.raw.forceWins : 0) + '/' + (et.raw.forceRounds != null ? et.raw.forceRounds : 0) + ' <small>' + pct(et.forceConv, 0) + '</small>');
      econRows += econRow('平均装备价值', eu.equip / 5000, et.equip / 5000, money(eu.equip), money(et.equip));
      var econB = a.breakdown.filter(function (b) { return b.key === 'econ'; })[0];
      var econPp = econB ? econB.pp : 0;
      var econCls = econPp > 0.05 ? 'pos' : (econPp < -0.05 ? 'neg' : '');
      var econWord = econPp > 4 ? '我方在枪械与关键局经济上明显占优，是胜率的主要加分项。' :
        econPp > 1 ? '我方经济略占上风，为胜率提供了小幅加成。' :
        econPp > -1 ? '双方经济表现接近，对胜率影响有限。' :
        econPp > -4 ? '我方经济略处下风，小幅拖累胜率。' : '我方经济明显吃亏，是拖累本局胜率的主要因素之一。';
      econCard = '<div class="card"><div class="card-head"><h2>经济表现复盘</h2><span class="hint">上：我方 · 下：对手</span></div>' +
        '<div class="econ-list">' + econRows + '</div>' +
        '<div class="econ-verdict">经济指数：我方 <strong>' + eu.score.toFixed(2) + '</strong> vs 对手 <strong>' + et.score.toFixed(2) + '</strong>，对综合胜率贡献 <strong class="' + econCls + '">' + ppText(econPp) + '</strong>。' + econWord + '</div></div>';
    }

    /* ELO 结算复盘 */
    var fitNote = revFit.available
      ? ('基于其他 ' + revFit.n + ' 场回归 · K=' + revFit.K.toFixed(1) + ' · β=' + revFit.beta.toFixed(1) + ' · γ=' + revFit.gamma.toFixed(1))
      : ('样本不足 8 场，使用默认参数（K=30 · β=14 · γ=2.5）');
    var parts = [
      { label: '胜负基础', val: rev.parts.base, other: false },
      { label: '表现修正', val: rev.parts.perf, other: false },
      { label: '连胜加成', val: rev.parts.streak, other: false },
      { label: '其他/残差', val: rev.parts.other, other: true }
    ];
    var maxP = Math.max.apply(null, [1].concat(parts.map(function (p) { return Math.abs(p.val); })));
    var partRows = parts.map(function (p) {
      var w = Math.min(50, Math.abs(p.val) / maxP * 50);
      var cls = p.other ? 'other' : (p.val >= 0 ? 'pos' : 'neg');
      var fillCls = p.other ? ('other ' + (p.val >= 0 ? 'pos' : 'neg')) : (p.val >= 0 ? 'pos' : 'neg');
      return '<div class="part-row"><span class="part-label">' + p.label + '</span>' +
        '<div class="part-track"><div class="part-fill ' + fillCls + '" style="width:' + w.toFixed(1) + '%"></div></div>' +
        '<span class="part-val ' + cls + '">' + signed(p.val, 1) + '</span></div>';
    }).join('');
    var rating = numOrNull(match.rating) || 1.0;
    var reviewText = '';
    if (match.result === 'W') {
      reviewText = '本局 Rating <strong>' + rating.toFixed(2) + '</strong>，' + (rating >= 1 ? '高于' : '低于') + ' 1.00 基准，表现修正 <span class="hl">' + signed(rev.parts.perf, 1) + '</span> 分；' +
        (rev.streakUnits > 0 ? '连胜中的胜利带来 <span class="hl">' + signed(rev.parts.streak, 1) + '</span> 分连胜加成；' : '') +
        '基础胜负项 <span class="hl">' + signed(rev.parts.base, 1) + '</span> 分（赛前预期得分 ' + (rev.E * 100).toFixed(1) + '%），残差 <span class="hl">' + signed(rev.parts.other, 1) + '</span> 分。';
    } else if (match.result === 'L') {
      reviewText = '本局 Rating <strong>' + rating.toFixed(2) + '</strong>，表现修正 <span class="hl">' + signed(rev.parts.perf, 1) + '</span> 分，把失利的基础扣分（<span class="hl-red">' + signed(rev.parts.base, 1) + '</span> 分）拉回到 <strong>' + signed(rev.expectedDelta, 1) + '</strong> 左右；残差 <span class="hl">' + signed(rev.parts.other, 1) + '</span> 分。' +
        (rev.parts.perf >= 4 ? '高表现败局更抗跌，这是当前 ELO 机制里个人表现最直接的体现。' : '');
    } else {
      reviewText = '12:12 平局，ELO 实际变化 <strong>' + signed(rev.actualDelta, 0) + '</strong> 分。模型按赛果分 0.5 计算：基础项 <span class="hl">' + signed(rev.parts.base, 1) + '</span>、表现修正 <span class="hl">' + signed(rev.parts.perf, 1) + '</span>；样本中的平局均未加减分，预测下一局时平局变化按 0 处理。';
    }
    reviewText += '<br>若本局取胜预计 <strong>' + signed(rev.deltaIfWin, 1) + '</strong> 分，若失利预计 <strong>' + signed(rev.deltaIfLoss, 1) + '</strong> 分。' +
      (rev.hasOpp ? '' : '<br>对手 ELO 未录入，预期得分按 50% 计算。');
    var reviewCard = '<div class="card elo-review">' +
      '<div class="card-head"><h2>ELO 结算复盘</h2><span class="hint">' + fitNote + '</span></div>' +
      '<div class="review-grid">' +
        '<div><div class="review-big-label">实际 ELO 变化</div><div class="review-big-value ' + (rev.actualDelta > 0 ? 'up' : rev.actualDelta < 0 ? 'down' : 'flat') + '">' + signed(rev.actualDelta, 0) + '</div>' +
          '<div class="review-big-sub">模型预期 <strong>' + signed(rev.expectedDelta, 1) + '</strong> · 偏差 <strong>' + signed(rev.actualDelta - rev.expectedDelta, 1) + '</strong></div></div>' +
        '<div class="review-parts">' + partRows + '</div>' +
        '<div class="review-text">' + reviewText + '</div>' +
      '</div>' +
    '</div>';

    el.innerHTML = matchBar + hero + tiles +
      '<div class="grid-2">' + winCard + lineupCard + '</div>' +
      '<div class="grid-2 even mt-18">' + playersCard + econCard + '</div>' +
      reviewCard;
    animateGauges(el);
  }

  /* =========================================================================
   * 全局分析
   * ========================================================================= */
  function buildEloChart(series) {
    var W = 1000, H = 280, L = 50, R = 28, T = 32, B = 36, n = series.length;
    var els = series.map(function (p) { return p.elo; });
    var mn = Math.min.apply(null, els), mx = Math.max.apply(null, els);
    if (mx - mn < 24) { var mid = (mx + mn) / 2; mn = mid - 14; mx = mid + 14; }
    var padY = Math.max(8, (mx - mn) * 0.14);
    mn = Math.floor((mn - padY) / 10) * 10;
    mx = Math.ceil((mx + padY) / 10) * 10;
    function x(i) { return n === 1 ? (L + W - R) / 2 : L + (W - L - R) * i / (n - 1); }
    function y(v) { return T + (H - T - B) * (1 - (v - mn) / (mx - mn)); }
    var grid = '';
    for (var k = 0; k <= 4; k++) {
      var v = mn + (mx - mn) * k / 4, yy = y(v);
      grid += '<line class="grid-line" x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yy.toFixed(1) + '"/>';
      grid += '<text class="axis-label" x="' + (L - 10) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end">' + Math.round(v) + '</text>';
    }
    var idxs = n === 1 ? [0] : (n === 2 ? [0, 1] : [0, Math.floor((n - 1) / 2), n - 1]);
    var xLabels = idxs.map(function (i) { return '<text class="x-label" x="' + x(i).toFixed(1) + '" y="' + (H - 10) + '">' + fmtMD(series[i].date) + '</text>'; }).join('');
    var pts = series.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.elo).toFixed(1); }).join(' ');
    var area = n > 1 ? (pts + ' L' + x(n - 1).toFixed(1) + ',' + (H - B) + ' L' + x(0).toFixed(1) + ',' + (H - B) + ' Z') : '';
    var dots = series.map(function (p, i) {
      var cls = p.result === 'W' ? 'w' : (p.result === 'L' ? 'l' : 'd');
      return '<circle class="pt ' + cls + '" cx="' + x(i).toFixed(1) + '" cy="' + y(p.elo).toFixed(1) + '" r="' + (i === n - 1 ? 6 : 4.6) + '" data-idx="' + i + '"/>';
    }).join('');
    var last = series[n - 1], lx = x(n - 1), ly = y(last.elo);
    var anchor = (n > 1 && lx > W - 110) ? 'end' : 'middle';
    var lastLabel = '<circle class="last-halo" cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="11"/>' +
      '<text class="pt-label" x="' + (anchor === 'end' ? (lx - 14).toFixed(1) : lx.toFixed(1)) + '" y="' + (ly - 16).toFixed(1) + '" text-anchor="' + anchor + '">' + last.elo + '</text>';
    return '<svg class="elo-chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="ELO 走势图">' +
      '<defs>' +
        '<linearGradient id="eloLineGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2ee6c5"/><stop offset="1" stop-color="#4da3ff"/></linearGradient>' +
        '<linearGradient id="eloAreaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2ee6c5" stop-opacity="0.22"/><stop offset="1" stop-color="#2ee6c5" stop-opacity="0"/></linearGradient>' +
      '</defs>' +
      grid + xLabels +
      (area ? '<path class="trend-area" d="' + area + '"/>' : '') +
      (n > 1 ? '<path class="trend-line" d="' + pts + '"/>' : '') +
      dots + lastLabel + '</svg>';
  }

  function buildPerfScatter(fit) {
    if (!fit.available || !fit.rows) return '';
    var rows = fit.rows.filter(function (r) { return r.delta != null && r.rating != null; });
    if (rows.length < 3) return '';
    var pts = rows.map(function (r) {
      var x = r.rating - 1.0;
      var y = r.delta - fit.K * (r.S - r.E) - fit.gamma * r.x3;
      return { x: x, y: y, result: r.result, rating: r.rating, delta: r.delta };
    });
    var W = 480, H = 200, L = 42, R = 14, T = 12, B = 26;
    var xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return p.y; });
    var xmin = Math.min(-0.3, Math.min.apply(null, xs) - 0.05), xmax = Math.max(0.5, Math.max.apply(null, xs) + 0.05);
    var lineY0 = fit.intercept + fit.beta * xmin, lineY1 = fit.intercept + fit.beta * xmax;
    var ymin = Math.min(0, Math.min.apply(null, ys), lineY0, lineY1), ymax = Math.max(0, Math.max.apply(null, ys), lineY0, lineY1);
    var ypad = Math.max(3, (ymax - ymin) * 0.12); ymin -= ypad; ymax += ypad;
    function px(x) { return L + (W - L - R) * (x - xmin) / (xmax - xmin); }
    function py(y) { return T + (H - T - B) * (1 - (y - ymin) / (ymax - ymin)); }
    var s = '<svg class="scatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="表现分与 ELO 修正散点图">';
    for (var k = 0; k <= 3; k++) {
      var yv = ymin + (ymax - ymin) * k / 3, yy = py(yv);
      s += '<line class="s-grid" x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yy.toFixed(1) + '"/>';
      s += '<text class="s-label" x="' + (L - 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end">' + (Math.abs(yv) >= 10 ? Math.round(yv) : yv.toFixed(1)) + '</text>';
    }
    [-0.25, 0, 0.25, 0.5].forEach(function (xv) {
      if (xv < xmin || xv > xmax) return;
      var xx = px(xv);
      s += '<line class="s-grid" x1="' + xx.toFixed(1) + '" y1="' + T + '" x2="' + xx.toFixed(1) + '" y2="' + (H - B) + '"/>';
      s += '<text class="s-label" x="' + xx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + (xv > 0 ? '+' : '') + xv.toFixed(2) + '</text>';
    });
    if (ymin < 0 && ymax > 0) s += '<line class="s-zero" x1="' + L + '" y1="' + py(0).toFixed(1) + '" x2="' + (W - R) + '" y2="' + py(0).toFixed(1) + '"/>';
    if (xmin < 0 && xmax > 0) s += '<line class="s-zero" x1="' + px(0).toFixed(1) + '" y1="' + T + '" x2="' + px(0).toFixed(1) + '" y2="' + (H - B) + '"/>';
    s += '<line class="s-line" x1="' + px(xmin).toFixed(1) + '" y1="' + py(lineY0).toFixed(1) + '" x2="' + px(xmax).toFixed(1) + '" y2="' + py(lineY1).toFixed(1) + '"/>';
    pts.forEach(function (p) {
      var cls = p.result === 'W' ? 'w' : (p.result === 'L' ? 'l' : 'd');
      s += '<circle class="s-pt ' + cls + '" cx="' + px(p.x).toFixed(1) + '" cy="' + py(p.y).toFixed(1) + '" r="4.2"><title>Rating ' + p.rating.toFixed(2) + ' · 实际 Δ ' + signed(p.delta, 0) + ' · 剔除胜负/连胜后的修正 ' + signed(p.y, 1) + '</title></circle>';
    });
    return s + '</svg>';
  }

  function moveTip(e) {
    var tip = $('#chartTip');
    var w = tip.offsetWidth || 210, h = tip.offsetHeight || 96;
    var x = e.clientX + 16, y = e.clientY - 12;
    if (x + w > window.innerWidth - 10) x = e.clientX - w - 16;
    if (y + h > window.innerHeight - 10) y = window.innerHeight - h - 10;
    if (y < 8) y = 8;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function closeTip() { var tip = $('#chartTip'); if (tip) tip.hidden = true; }
  function bindEloTips(series) {
    var tip = $('#chartTip');
    $$('#page-global .elo-chart .pt').forEach(function (pt) {
      var p = series[Number(pt.getAttribute('data-idx'))];
      if (!p) return;
      pt.addEventListener('mouseenter', function (e) {
        tip.innerHTML = '<strong>' + esc(fmtShort(p.date)) + ' · ' + esc(p.map || '') + '</strong>' +
          '<div class="tip-row"><span>结果</span><b>' + RES_TEXT[p.result] + ' ' + p.score.us + ' : ' + p.score.them + '</b></div>' +
          '<div class="tip-row"><span>ELO</span><b>' + p.eloBefore + ' → ' + p.elo + '（' + signed(p.delta, 0) + '）</b></div>' +
          '<div class="tip-row"><span>Rating Pro</span><b>' + (p.rating != null ? p.rating.toFixed(2) : '--') + '</b></div>';
        tip.hidden = false;
        moveTip(e);
      });
      pt.addEventListener('mousemove', moveTip);
      pt.addEventListener('mouseleave', function () { tip.hidden = true; });
    });
  }

  function scoreOutcome(label) {
    if (!label || label.indexOf('平') !== -1) return 'D';
    var m = String(label).match(/(\d+)\s*:\s*(\d+)/);
    if (!m) return 'W';
    return Number(m[1]) >= Number(m[2]) ? 'W' : 'L';
  }

  function splitRows(groups) {
    if (!groups.length) return '<div class="split-empty">暂无数据</div>';
    return '<div class="split-list">' + groups.map(function (g) {
      var rate = g.winRate * 100;
      var cls = rate < 35 ? 'low' : (rate < 50 ? 'mid' : '');
      return '<div class="split-row"><span class="split-name" title="' + esc(g.key) + '">' + esc(g.key) + '</span>' +
        '<div class="split-track"><div class="split-fill ' + cls + '" style="width:' + clamp(rate, 0, 100).toFixed(1) + '%"></div></div>' +
        '<span class="split-meta"><strong>' + rate.toFixed(0) + '%</strong> · ' + g.w + '胜' + g.d + '平' + g.l + '负<br>均分 ' + signed(g.avgDelta, 1) + '</span></div>';
    }).join('') + '</div>';
  }

  function renderGlobal() {
    var el = $('#page-global');
    var sorted = sortedMatches();
    if (!sorted.length) {
      el.innerHTML = emptyState('还没有足够的历史数据', '全局分析需要至少几场对局来观察 ELO 走势与机制规律。先载入演示数据，或导入你的真实战绩。', [
        { label: '载入演示数据', action: 'load-demo', primary: true },
        { label: '去数据管理', action: 'goto-data' }
      ]);
      return;
    }
    var g = E.globalAnalysis(state.matches);
    var pred = E.predictNext(state.matches, state.nextOpts);
    var recTxt = g.wins + '胜 ' + g.draws + '平 ' + g.losses + '负';

    /* KPI */
    var kpis = [
      { label: '当前 ELO', value: g.currentElo != null ? String(g.currentElo) : '--', sub: '峰值 ' + g.peak + ' · 最低 ' + g.low, cls: '' },
      { label: '近 10 场净变化', value: signed(g.last10Delta, 0), sub: '近10场 ' + g.last10Record.w + '胜 ' + g.last10Record.d + '平 ' + g.last10Record.l + '负', cls: g.last10Delta >= 0 ? 'teal' : 'red' },
      { label: '总胜率', value: (g.winRate * 100).toFixed(1) + '%', sub: recTxt + ' · 样本 ' + g.n + ' 场', cls: '' },
      { label: '平均 Rating Pro', value: g.avgRating != null ? g.avgRating.toFixed(2) : '--', sub: 'K/D ' + (g.kd != null ? g.kd.toFixed(2) : '--'), cls: 'blue' },
      { label: '平均 ADR', value: g.avgAdr != null ? String(Math.round(g.avgAdr)) : '--', sub: '平均 RWS ' + (g.avgRws != null ? g.avgRws.toFixed(1) : '--'), cls: '' },
      { label: '平均 WE 评分', value: g.avgWe != null ? g.avgWe.toFixed(1) : '--', sub: g.streak > 0 ? '当前 ' + g.streak + ' 连胜' : '当前未处于连胜', cls: 'gold' }
    ];
    var kpiHtml = '<div class="kpi-grid">' + kpis.map(function (k) {
      return '<div class="kpi-card ' + (k.cls === 'gold' ? 'gold' : k.cls === 'blue' ? 'blue' : k.cls === 'red' ? 'red' : '') + '"><div class="kpi-label">' + k.label + '</div><div class="kpi-value ' + k.cls + '">' + k.value + '</div><div class="kpi-sub">' + k.sub + '</div></div>';
    }).join('') + '</div>';

    /* 趋势图 */
    var recent = g.eloSeries.slice(-10);
    var recentChips = recent.map(function (p) {
      return '<button class="recent-chip ' + p.result + '" type="button" data-goto-match="' + esc(p.id) + '" title="查看单局分析"><b>' + RES_TEXT[p.result] + '</b> ' + p.score.us + ':' + p.score.them + '</button>';
    }).join('');
    var chartCard = '<div class="card chart-card">' +
      '<div class="chart-head"><h2>ELO 走势</h2><div class="chart-legend"><span class="legend-item"><i class="legend-line"></i>天梯分</span><span class="legend-item"><i class="legend-dot w"></i>胜</span><span class="legend-item"><i class="legend-dot d"></i>平</span><span class="legend-item"><i class="legend-dot l"></i>负</span></div></div>' +
      buildEloChart(g.eloSeries) +
      '<div class="recent-strip"><span class="label">近 10 场</span>' + recentChips + '</div>' +
    '</div>';

    /* 下一局预测 */
    var predOppVal = state.nextOpts.oppElo != null ? state.nextOpts.oppElo : pred.oppMedian;
    var predRatingVal = state.nextOpts.nextRating != null ? state.nextOpts.nextRating : pred.ratingMean.toFixed(2);
    var topScores = pred.topScores || [];
    var topProb = topScores.length ? topScores[0].prob : 1;
    var bestWinScore = null;
    for (var si = 0; si < topScores.length; si++) if (scoreOutcome(topScores[si].label) === 'W') { bestWinScore = topScores[si]; break; }
    var scoreRows = topScores.map(function (s) {
      var oc = scoreOutcome(s.label);
      var cls = oc === 'D' ? 'is-draw' : (oc === 'L' ? 'is-loss' : '');
      return '<div class="score-row ' + cls + '"><span class="score-name">' + esc(s.label) + '</span><div class="score-track"><div class="score-fill" style="width:' + (s.prob / topProb * 100).toFixed(1) + '%"></div></div><span class="score-pct">' + (s.prob * 100).toFixed(1) + '%</span></div>';
    }).join('');
    var predCard = '<div class="card pred-card">' +
      '<div class="card-head"><h2>下一局预测</h2><span class="hint">' + pred.sims + ' 次蒙特卡洛模拟 · ' + (pred.fit.available ? '回归系数已拟合' : '默认系数') + '</span></div>' +
      '<div class="pred-inputs">' +
        '<div class="mini-field"><label for="predOpp">预计对手平均 ELO</label><input type="number" id="predOpp" value="' + predOppVal + '" step="1" min="100" max="5000"></div>' +
        '<div class="mini-field"><label for="predRating">我方下一局预计 Rating</label><input type="number" id="predRating" value="' + predRatingVal + '" step="0.05" min="0.2" max="3"></div>' +
        '<button class="btn primary sm" id="btnPredict" type="button">重新预测</button>' +
        '<button class="btn ghost sm" id="btnPredictReset" type="button">恢复默认</button>' +
      '</div>' +
      '<div class="pred-top">' +
        '<div class="gauge-wrap">' + ringGauge(pred.pWin * 100, { label: '下一局胜率', animate: false }) + '</div>' +
        '<div class="pred-tri">' +
          '<div class="prob-item win"><div class="prob-label"><i></i>胜</div><div class="prob-value">' + (pred.pWin * 100).toFixed(1) + '%</div><div class="prob-bar"><span style="width:' + (pred.pWin * 100).toFixed(1) + '%"></span></div></div>' +
          '<div class="prob-item draw"><div class="prob-label"><i></i>平</div><div class="prob-value">' + (pred.pDraw * 100).toFixed(1) + '%</div><div class="prob-bar"><span style="width:' + (pred.pDraw * 100).toFixed(1) + '%"></span></div></div>' +
          '<div class="prob-item loss"><div class="prob-label"><i></i>负</div><div class="prob-value">' + (pred.pLoss * 100).toFixed(1) + '%</div><div class="prob-bar"><span style="width:' + (pred.pLoss * 100).toFixed(1) + '%"></span></div></div>' +
        '</div>' +
      '</div>' +
      '<div class="pred-opp">' + (state.nextOpts.oppElo != null ? ('按你设定的对手平均 ELO <strong>' + pred.oppMedian + '</strong> 预测') : ('对手平均 ELO 预计 <strong>' + pred.oppMedian + '</strong>')) +
        '（历史 10–90% 区间 <strong>' + pred.oppLow + '–' + pred.oppHigh + '</strong>，基于 ' + pred.oppDiffN + ' 场有对手 ELO 的对局）· 你当前 <strong>' + pred.prior.elo + '</strong> 分' +
        (pred.prior.streak > 0 ? '、<strong>' + pred.prior.streak + ' 连胜</strong>' : '、无连胜') + '、近 5 局 Rating <strong>' + pred.prior.recentRating.toFixed(2) + '</strong>。</div>' +
      '<div class="pred-blocks">' +
        '<div class="pred-block"><h4>ELO 变化预测（下一局）</h4><div class="delta-rows">' +
          '<div class="delta-row"><span class="delta-label">胜（按预计 Rating ' + pred.ratingMean.toFixed(2) + '）</span><span class="delta-val up">' + signed(pred.deltaWin, 1) + '</span></div>' +
          '<div class="delta-row"><span class="delta-label">平</span><span class="delta-val flat">' + signed(pred.deltaDraw, 1) + '</span></div>' +
          '<div class="delta-row"><span class="delta-label">负（按预计 Rating ' + pred.ratingMean.toFixed(2) + '）</span><span class="delta-val down">' + signed(pred.deltaLoss, 1) + '</span></div>' +
          '<div class="delta-row total"><span class="delta-label">期望变化</span><span class="delta-val ' + (pred.expectedDelta >= 0 ? 'up' : 'down') + '">' + signed(pred.expectedDelta, 1) + '</span></div>' +
        '</div><div class="elo-range">下一局 ELO 90% 区间 <strong>' + pred.eloP10 + ' – ' + pred.eloP90 + '</strong><small>中位 ' + pred.eloP50 + ' · 期望变化按胜 / 平 / 负概率加权</small></div></div>' +
        '<div class="pred-block"><h4>最可能比分（含平局）</h4><div class="score-list">' + scoreRows + '</div>' +
          '<div class="elo-range" style="border-top:0;padding-top:8px;margin-top:8px">最可能胜局比分 <strong>' + (bestWinScore ? bestWinScore.label + '（' + (bestWinScore.prob * 100).toFixed(1) + '%）' : '—') + '</strong> · 平局概率 <strong>' + (pred.pDraw * 100).toFixed(1) + '%</strong></div></div>' +
      '</div>' +
      '<p class="pred-note">模型假设：对手 ELO 在你近 ' + pred.oppDiffN + ' 局的对手分差分布内波动；下一局 Rating 服从近 8 局分布（均值 ' + pred.ratingMean.toFixed(2) + '，标准差 ' + pred.ratingSd.toFixed(2) + '）；ELO 变化使用 Δ = b0 + K·(S−E) + β·(Rating−1) + γ·连胜' +
        (pred.fit.available ? ('（K=' + pred.fit.K.toFixed(1) + '，β=' + pred.fit.beta.toFixed(1) + '，γ=' + pred.fit.gamma.toFixed(1) + '）') : '（默认参数）') + '。预测用于估计走向，不是保证。</p>' +
    '</div>';

    /* 匹配质量 */
    var q = g.quality, up = g.upsets;
    var qualityCard;
    if (!q.n) {
      qualityCard = '<div class="card"><div class="card-head"><h2>匹配质量与对手强度</h2></div><div class="split-empty">对局里还没有对手 ELO 数据。导入含阵容或对手 ELO 的对局后，可以评估当前匹配是偏难、均衡还是偏易。</div></div>';
    } else {
      var easy = Math.round((q.easyRatio || 0) * 100), close = Math.round((q.closeRatio || 0) * 100), hard = Math.round((q.hardRatio || 0) * 100);
      var lean = Math.abs(q.meanDiff) < 8 ? '基本均衡' : (q.meanDiff > 0 ? '略偏难' : '略偏易');
      var qNote = '当前匹配整体<strong>' + lean + '</strong>：对手平均比你' + (q.meanDiff >= 0 ? '高 ' + Math.abs(q.meanDiff).toFixed(0) : '低 ' + Math.abs(q.meanDiff).toFixed(0)) + ' 分，' + close + '% 的对局赛前预期得分在 45%–55% 之间。' +
        '硬仗（赛前胜率 <35%）' + up.underdogWin + ' 胜 ' + up.underdogLoss + ' 负' + (up.underdogWinAvgDelta != null ? '，爆冷场均 <strong>' + signed(up.underdogWinAvgDelta, 1) + '</strong> 分' : '') + '；' +
        '优势局被爆冷 ' + up.favoriteLoss + ' 次' + (up.favoriteLossAvgDelta != null ? '（场均 ' + signed(up.favoriteLossAvgDelta, 1) + ' 分）' : '') + '。';
      qualityCard = '<div class="card">' +
        '<div class="card-head"><h2>匹配质量与对手强度</h2><span class="hint">对手 − 我方</span></div>' +
        '<div class="quality-stats">' +
          '<div class="q-stat"><div class="q-label">对手平均分差</div><div class="q-value ' + (q.meanDiff > 0 ? 'gold' : 'teal') + '">' + signed(q.meanDiff, 0) + '</div><div class="q-sub">ELO · 对手减去我方</div></div>' +
          '<div class="q-stat"><div class="q-label">分差范围</div><div class="q-value blue" style="font-size:16px">' + signed(q.minDiff, 0) + ' ~ ' + signed(q.maxDiff, 0) + '</div><div class="q-sub">最易 ~ 最难</div></div>' +
          '<div class="q-stat"><div class="q-label">势均力敌占比</div><div class="q-value teal">' + close + '%</div><div class="q-sub">赛前预期得分 45%–55%</div></div>' +
          '<div class="q-stat"><div class="q-label">爆冷 / 守擂</div><div class="q-value red" style="font-size:16px">' + up.underdogWin + '胜' + up.underdogLoss + '负</div><div class="q-sub">优势局 ' + up.favoriteWin + ' 胜 ' + up.favoriteLoss + ' 负</div></div>' +
        '</div>' +
        '<div class="stack-label"><span>对手强度分布</span><span>偏易 ' + easy + '% · 均衡 ' + close + '% · 偏难 ' + hard + '%</span></div>' +
        '<div class="stack-bar"><div class="stack-seg easy" style="width:' + easy + '%"></div><div class="stack-seg close" style="width:' + close + '%"></div><div class="stack-seg hard" style="width:' + hard + '%"></div></div>' +
        '<div class="stack-legend"><span><i class="easy"></i>偏易（你被看好）</span><span><i class="close"></i>均衡</span><span><i class="hard"></i>偏难（你处劣势）</span></div>' +
        '<div class="quality-note">' + qNote + '</div>' +
      '</div>';
    }

    /* ELO 机制透视 */
    var fit = g.fit;
    var pg = g.perfGroups;
    var mBars = [
      { label: '高表现败局（Rating ≥ 1.25）', g: pg.lossHigh },
      { label: '低表现败局（Rating < 1.0）', g: pg.lossLow },
      { label: '高表现胜局（Rating ≥ 1.3）', g: pg.winHigh },
      { label: '低表现胜局（Rating < 1.1）', g: pg.winLow }
    ];
    var mMax = Math.max.apply(null, [1].concat(mBars.map(function (b) { return b.g.avgDelta != null ? Math.abs(b.g.avgDelta) : 0; })));
    var mBarsHtml = mBars.map(function (b) {
      var has = b.g.n > 0 && b.g.avgDelta != null;
      var val = b.g.avgDelta;
      var w = has ? Math.min(100, Math.abs(val) / mMax * 100) : 0;
      var cls = !has ? 'muted' : (val >= 0 ? 'pos' : 'neg');
      return '<div class="mbar-row"><div class="mbar-head"><span>' + b.label + ' <span class="hint">n=' + b.g.n + '</span></span><strong class="' + cls + '">' + (has ? signed(val, 1) + ' 分' : '暂无样本') + '</strong></div>' +
        '<div class="mbar-track"><div class="mbar-fill ' + cls + '" style="width:' + w.toFixed(1) + '%"></div></div></div>';
    }).join('');
    var scatterHtml = '';
    if (fit.available) {
      var sc = buildPerfScatter(fit);
      if (sc) scatterHtml = '<div class="scatter-wrap"><div class="scatter-head"><strong>表现分与 ELO 修正</strong><span class="hint">横轴 Rating Pro − 1.00 · 纵轴 剔除胜负/连胜后的 ELO 修正</span></div>' + sc +
        '<div class="scatter-foot">虚线斜率 = β ' + signed(fit.beta, 1) + '；每个点是一局（绿胜 / 红负 / 黄平），越靠右上说明该局个人表现带来的加分或保护越多。</div></div>';
    }
    var mechCard = '<div class="card mech-card">' +
      '<div class="card-head"><h2>ELO 机制透视</h2><span class="hint">' + (fit.available ? ('<span class="r2-badge">R² ' + fit.r2.toFixed(2) + '</span> · n=' + fit.n) : ('默认参数 · 样本 ' + fit.n + ' 场（需 ≥ 8 场拟合）')) + '</span></div>' +
      '<div class="coef-grid">' +
        '<div class="coef-tile"><div class="coef-label">有效 K 值 <span class="hint">胜负敏感度</span></div><div class="coef-value teal">' + fit.K.toFixed(1) + '</div><div class="coef-sub">均势局赢一场基础收益 ≈ +' + (fit.K / 2).toFixed(1) + ' 分</div></div>' +
        '<div class="coef-tile"><div class="coef-label">表现修正 β <span class="hint">每 1.0 Rating</span></div><div class="coef-value blue">' + signed(fit.beta, 1) + '</div><div class="coef-sub">Rating 高于 1.00 时加分 / 少扣分</div></div>' +
        '<div class="coef-tile"><div class="coef-label">连胜加成 γ <span class="hint">每场连胜</span></div><div class="coef-value gold">' + signed(fit.gamma, 1) + '</div><div class="coef-sub">仅计入胜局，最多 3 场</div></div>' +
      '</div>' +
      '<div class="mech-bars">' + mBarsHtml + '</div>' +
      scatterHtml +
      '<div class="mech-note"><strong>回归方程：</strong>ΔELO = b0 + K·(S − E) + β·(Rating − 1) + γ·连胜。S 为赛果分（胜 1 / 平 0.5 / 负 0），E 由双方阵容平均 ELO 计算；系数由全部对局最小二乘拟合，是统计推断而非官方参数。R² 表示模型解释了多少 ELO 变化。' +
        (fit.hasOppRatio < 0.8 ? '<br><strong>注意：</strong>部分对局缺少对手 ELO（' + Math.round((1 - fit.hasOppRatio) * 100) + '% 缺失），E 按 50% 处理，K 值可能失真。' : '') + '</div>' +
    '</div>';

    /* 洞察 */
    var insightsHtml = g.insights.length ? g.insights.map(function (it) {
      return '<div class="insight-item ' + (it.tone || 'info') + '"><span class="insight-bullet"></span><div><div class="insight-title">' + esc(it.title) + (it.n != null ? '<span class="insight-n">n=' + it.n + '</span>' : '') + '</div><div class="insight-text">' + esc(it.text) + '</div></div></div>';
    }).join('') : '<div class="split-empty">数据量还不够生成规律洞察，继续积累对局后再来看。</div>';
    var insightsCard = '<div class="card insights-card"><div class="card-head"><h2>自动规律洞察</h2><span class="hint">从你的数据中直接读出</span></div><div class="insight-list">' + insightsHtml + '</div></div>';

    /* 地图 / 组排 */
    var mapCard = '<div class="card split-card" style="margin-top:0"><div class="card-head"><h2>地图表现</h2><span class="hint">胜率 · 均分变化</span></div>' + splitRows(g.byMap) + '</div>';
    var partyCard = '<div class="card split-card" style="margin-top:0"><div class="card-head"><h2>组排模式</h2><span class="hint">单排 / 双排 / 组排</span></div>' + splitRows(g.byParty) + '</div>';

    el.innerHTML = kpiHtml + chartCard +
      '<div class="grid-2">' + predCard + qualityCard + '</div>' +
      '<div class="grid-2 align-start">' + mechCard + insightsCard + '</div>' +
      '<div class="grid-2 even mt-18">' + mapCard + partyCard + '</div>';

    bindEloTips(g.eloSeries);
  }

  /* =========================================================================
   * 实时胜率
   * ========================================================================= */
  function liveRosterInfo() {
    return E.rosterLiveState(state.live.usPlayers, state.live.themPlayers);
  }
  function liveAutoPriorInfo() {
    var rs = liveRosterInfo();
    if (rs.prior && rs.prior.available) return { source: 'roster', p0: rs.prior.outcome.win * 100, rs: rs };
    return { source: 'history', p0: state.live.autoP0, rs: rs };
  }
  function liveP0Pct() {
    var lv = state.live;
    if (lv.p0Mode === 'auto') return clamp(liveAutoPriorInfo().p0, 1, 99);
    return clamp(isNum(lv.p0) ? lv.p0 : 50, 1, 99);
  }
  function autoPriorHint() {
    var auto = liveAutoPriorInfo(), rs = auto.rs;
    if (auto.source === 'roster') {
      var pr = rs.prior;
      return '按双方选手 ELO/战力 估算：我方平均 ' + Math.round(pr.eloUs) + ' vs 对方 ' + Math.round(pr.eloThem) + '（' + signed(pr.diff, 0) + '，' + pr.eloCountUs + '/5 vs ' + pr.eloCountThem + '/5），赛前胜率 ' + (pr.outcome.win * 100).toFixed(1) + '%（平 ' + (pr.outcome.draw * 100).toFixed(1) + '% · 负 ' + (pr.outcome.loss * 100).toFixed(1) + '%）。';
    }
    var info = state.live.autoInfo;
    if (!info) return '暂无历史数据，且双方 ELO/战力 未填满：按均势局 41.9% 估算（12:12 判平，平局 16.1%）。';
    var mo = info.medianOutcome;
    return '双方 ELO/战力 未填满（我方 ' + rs.us.eloCount + '/5 · 对方 ' + rs.them.eloCount + '/5，至少各 3 个），沿用历史估算：预计对手约 ' + info.oppMedian + ' ELO，近 5 局 Rating ' + info.prior.recentRating.toFixed(2) + '，赛前胜率 ' + (mo.win * 100).toFixed(1) + '%（平 ' + (mo.draw * 100).toFixed(1) + '% · 负 ' + (mo.loss * 100).toFixed(1) + '%）。';
  }
  function updatePriorHint() {
    var el = $('#livePriorHint');
    if (el) {
      if (state.live.p0Mode === 'auto') el.textContent = autoPriorHint();
      else el.textContent = '手动设定赛前胜率 ' + liveP0Pct().toFixed(1) + '%；点击「按选手 ELO 估算」可恢复自动值。';
    }
    if (state.live.p0Mode === 'auto') {
      var p0el = $('#liveP0');
      if (p0el && document.activeElement !== p0el) p0el.value = liveP0Pct().toFixed(1);
    }
  }
  function updateEconLabel() {
    var el = $('#liveEconLabel');
    if (el) el.textContent = signedMoney(state.live.econDiff);
  }

  function rosterSideHtml(side, label) {
    var rows = '';
    for (var i = 0; i < 5; i++) {
      var p = 'lv' + side + i;
      rows += '<tr>' +
        '<td><input type="text" id="' + p + 'Name" placeholder="选手 ' + (i + 1) + '" maxlength="20" autocomplete="off" aria-label="' + label + '第' + (i + 1) + '名选手"></td>' +
        '<td><input type="number" id="' + p + 'Elo" placeholder="—" step="1" min="0" max="6000" inputmode="numeric" aria-label="ELO"></td>' +
        '<td><input type="number" id="' + p + 'Rating" value="1.00" step="0.05" min="0.2" max="3" inputmode="decimal" aria-label="本局 Rating"></td>' +
        '<td><input type="number" id="' + p + 'Adr" placeholder="—" step="1" min="0" max="300" inputmode="numeric" aria-label="ADR"></td>' +
        '<td><input type="number" id="' + p + 'K" placeholder="—" step="1" min="0" max="99" inputmode="numeric" aria-label="击杀"></td>' +
        '<td><input type="number" id="' + p + 'D" placeholder="—" step="1" min="0" max="99" inputmode="numeric" aria-label="死亡"></td>' +
      '</tr>';
    }
    return '<div class="roster-side ' + side + '">' +
      '<div class="roster-head"><span class="team-dot ' + side + '"></span><span class="team-title">' + label + '</span><span class="roster-agg" id="rosterAgg' + side + '"></span></div>' +
      '<div class="roster-table-wrap"><table class="roster-table"><colgroup><col style="width:27%"><col style="width:17%"><col style="width:18%"><col style="width:13%"><col style="width:12.5%"><col style="width:12.5%"></colgroup>' +
      '<thead><tr><th>选手</th><th>ELO/战力</th><th>本局 Rating</th><th>ADR</th><th>K</th><th>D</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }
  function buildRoster() {
    var wrap = $('#liveRoster');
    if (!wrap) return;
    wrap.innerHTML = rosterSideHtml('us', '我方选手') + rosterSideHtml('them', '对方选手');
  }
  function syncRosterInputs() {
    ['us', 'them'].forEach(function (side) {
      var list = side === 'us' ? state.live.usPlayers : state.live.themPlayers;
      for (var i = 0; i < 5; i++) {
        var p = list[i] || blankPlayer(), pre = 'lv' + side + i;
        var nameEl = $('#' + pre + 'Name');
        if (nameEl) {
          nameEl.value = p.name || '';
          var ex = p.extra;
          nameEl.title = ex ? ('采集数据：完美战力 ' + (p.elo != null ? Math.round(p.elo) : '--') + ' · 赛季 Rating ' + (ex.seasonRating != null ? ex.seasonRating.toFixed(2) : '--') + ' · WE ' + (ex.we != null ? ex.we : '--') + ' · 爆头率 ' + (ex.hs != null ? ex.hs + '%' : '--') + ' · 胜率 ' + (ex.winRate != null ? ex.winRate + '%' : '--') + ' · 火力 ' + (ex.fire != null ? ex.fire : '--') + (ex.tags && ex.tags.length ? ' · ' + ex.tags.join(' ') : '')) : '';
        }
        var eloEl = $('#' + pre + 'Elo'); if (eloEl) eloEl.value = p.elo != null ? Math.round(p.elo) : '';
        var ratEl = $('#' + pre + 'Rating');
        if (ratEl) {
          ratEl.value = (p.rating != null ? p.rating : 1.0).toFixed(2);
          ratEl.classList.toggle('hot', (p.rating || 1.0) >= 1.2);
          ratEl.classList.toggle('cold', (p.rating || 1.0) < 0.9);
        }
        var adrEl = $('#' + pre + 'Adr'); if (adrEl) adrEl.value = p.adr != null ? Math.round(p.adr) : '';
        var kEl = $('#' + pre + 'K'); if (kEl) kEl.value = p.kills != null ? Math.round(p.kills) : '';
        var dEl = $('#' + pre + 'D'); if (dEl) dEl.value = p.deaths != null ? Math.round(p.deaths) : '';
      }
    });
  }
  function syncLiveInputs() {
    var lv = state.live;
    var p0el = $('#liveP0'); if (p0el) p0el.value = liveP0Pct().toFixed(1);
    var ael = $('#liveA'); if (ael) ael.value = lv.a;
    var bel = $('#liveB'); if (bel) bel.value = lv.b;
    $$('#liveSide button').forEach(function (b) { b.classList.toggle('active', b.dataset.side === lv.side); });
    var econ = $('#liveEcon'); if (econ) econ.value = lv.econDiff;
    updateEconLabel();
    $$('#liveMomentum button').forEach(function (b, i) {
      var v = lv.momentum[i] || 0;
      b.classList.toggle('win', v > 0);
      b.classList.toggle('loss', v < 0);
      b.textContent = v > 0 ? '胜' : (v < 0 ? '负' : '—');
    });
    syncRosterInputs();
    updatePriorHint();
  }

  function renderLiveResults() {
    var wrap = $('#liveResults');
    if (!wrap) return;
    var lv = state.live;
    var p0pct = liveP0Pct();
    var rs = liveRosterInfo();
    var usAgg = rs.us, themAgg = rs.them;
    var res = E.liveAnalysis({
      p0: p0pct / 100, a: lv.a, b: lv.b, side: lv.side, econDiff: lv.econDiff,
      momentum: lv.momentum, perfShift: rs.perfShift
    });
    var winPct = res.outcome.win * 100, drawPct = res.outcome.draw * 100, lossPct = res.outcome.loss * 100;
    var sideTxt = lv.side === 'CT' ? 'CT 防守' : (lv.side === 'T' ? 'T 进攻' : '未选边');
    var isDraw = res.isDraw;
    var topCls = isDraw ? ' is-draw' : (winPct < 25 ? ' is-low' : '');
    var gaugePct = isDraw ? drawPct : winPct;
    var gaugeLabel = isDraw ? '平局概率' : '实时胜率';
    var deltaCls = res.delta > 0.0005 ? 'pos' : (res.delta < -0.0005 ? 'neg' : '');

    /* 选手聚合的页面展示 */
    function aggLine(agg) {
      var parts = [];
      parts.push('ELO ' + (agg.eloCount ? Math.round(agg.eloAvg) + (agg.eloCount < 5 ? '（' + agg.eloCount + '/5）' : '') : '未填'));
      parts.push('Rating ' + (agg.ratingAvg != null ? agg.ratingAvg.toFixed(2) : '1.00'));
      parts.push('ADR ' + (agg.adrCount ? Math.round(agg.adrAvg) : '—'));
      parts.push('状态 <strong>' + agg.perfIndex.toFixed(2) + '</strong>');
      return parts.join(' · ');
    }
    var aggUs = $('#rosterAggus'), aggThem = $('#rosterAggthem');
    if (aggUs) aggUs.innerHTML = aggLine(usAgg);
    if (aggThem) aggThem.innerHTML = aggLine(themAgg);
    var sumEl = $('#liveRosterSummary');
    if (sumEl) {
      var priorItem;
      if (rs.prior.available) {
        priorItem = '<span class="rs-item ' + (lv.p0Mode === 'auto' ? 'teal' : '') + '">选手 ELO/战力 估算 <strong>' + (rs.prior.outcome.win * 100).toFixed(1) + '%</strong><span class="hint">（平均 ' + Math.round(rs.prior.eloUs) + ' vs ' + Math.round(rs.prior.eloThem) + '，' + signed(rs.prior.diff, 0) + (lv.p0Mode === 'auto' ? '' : ' · 当前使用手动赛前 ' + p0pct.toFixed(1) + '%') + '）</span></span>';
      } else {
        priorItem = '<span class="rs-item">选手 ELO/战力 未填满（我方 ' + rs.us.eloCount + '/5 · 对方 ' + rs.them.eloCount + '/5，至少各 3 个）→ 赛前基准沿用历史估算 <strong>' + state.live.autoP0.toFixed(1) + '%</strong></span>';
      }
      var perfCls = rs.perfShift > 0.01 ? 'teal' : (rs.perfShift < -0.01 ? 'red' : '');
      var perfItem = '<span class="rs-item ' + perfCls + '">状态指数差 <strong>' + signed(rs.perfDiff, 2) + '</strong> → 选手状态项 <strong>' + signed(rs.perfShift, 2) + '</strong> logit</span>';
      var collectedCount = 0;
      lv.usPlayers.concat(lv.themPlayers).forEach(function (p) { if (p && p.extra) collectedCount++; });
      var collectedItem = collectedCount ? '<span class="rs-item gold">已采集个人主页 <strong>' + collectedCount + '/10</strong><span class="hint">（战力 / 赛季 Rating / WE / 爆头 / 胜率 / 火力）</span></span>' : '';
      sumEl.innerHTML = priorItem + perfItem + collectedItem +
        '<span class="rs-note">状态指数 = 0.65 × 全队平均 + 0.35 × 队内前二平均；单人表现分 = 0.60 × 本局 Rating + 0.25 × ADR 折算 + 0.15 × K/D 折算（缺项自动回退到 Rating）。修改任一名选手的数据都会立即重算胜率。</span>';
    }

    var maxAbs = Math.max.apply(null, [1].concat(res.breakdown.map(function (b) { return Math.abs(b.pp); })));
    var detailMap = {
      score: '当前比分 ' + res.a + ':' + res.b + ' · 已打 ' + (res.a + res.b) + ' 回合 · 贝叶斯回合胜率 ' + (res.pBayes * 100).toFixed(1) + '%',
      econ: '经济差 ' + signedMoney(lv.econDiff) + ' · 回合 logit ' + signed(res.shifts.econ, 2),
      side: '我方当前 ' + sideTxt + ' · 回合 logit ' + signed(res.shifts.side, 2),
      perf: '状态指数 ' + usAgg.perfIndex.toFixed(2) + ' vs ' + themAgg.perfIndex.toFixed(2) + '（本局 Rating ' + (usAgg.ratingAvg != null ? usAgg.ratingAvg.toFixed(2) : '1.00') + ' vs ' + (themAgg.ratingAvg != null ? themAgg.ratingAvg.toFixed(2) : '1.00') + '）· 回合 logit ' + signed(res.shifts.perf, 2),
      momentum: '近 5 回合 ' + (lv.momentum.some(function (v) { return v !== 0; }) ? lv.momentum.map(function (v) { return v > 0 ? '胜' : (v < 0 ? '负' : '—'); }).join(' ') : '未填写') + ' · 回合 logit ' + signed(res.shifts.momentum, 2)
    };
    var contribHtml = res.breakdown.map(function (b) {
      var w = Math.min(50, Math.abs(b.pp) / maxAbs * 50);
      var cls = b.pp > 0.05 ? 'pos' : (b.pp < -0.05 ? 'neg' : 'zero');
      var fill = Math.abs(b.pp) > 0.05 ? '<div class="contrib-fill ' + (b.pp > 0 ? 'pos' : 'neg') + '" style="width:' + w.toFixed(1) + '%"></div>' : '';
      return '<div class="contrib-row"><div class="contrib-head"><span class="contrib-label">' + esc(b.label) + '</span><span class="contrib-val ' + cls + '">' + ppText(b.pp) + '</span></div>' +
        '<div class="contrib-detail">' + esc(detailMap[b.key] || b.detail || '') + '</div><div class="contrib-bar">' + fill + '</div></div>';
    }).join('');

    var perfTagCls = rs.perfShift > 0.01 ? 'teal' : (rs.perfShift < -0.01 ? 'red' : 'gray');
    var topHtml = '<div class="card live-top' + topCls + '">' +
      '<div class="gauge-wrap">' + ringGauge(gaugePct, { label: gaugeLabel, animate: false }) + '</div>' +
      '<div class="live-summary">' +
        '<div class="live-state-line">当前 <span class="us">' + res.a + '</span> : <span class="them">' + res.b + '</span>' + (isDraw ? ' · 12:12 判平' : ' · 我方 ' + sideTxt) + '</div>' +
        '<div class="live-state-sub">' + (isDraw ? '本局已按 12:12 平局结算，ELO 不再变化。' : ('距胜利还差 ' + res.toWin + ' 回合，对手还差 ' + res.oppToWin + ' 回合 · 经济 ' + signedMoney(lv.econDiff) + ' · 状态指数 ' + usAgg.perfIndex.toFixed(2) + ' vs ' + themAgg.perfIndex.toFixed(2))) + '</div>' +
        '<div class="live-tags"><span class="badge blue">赛前 ' + p0pct.toFixed(1) + '%</span><span class="badge teal">回合胜率 ' + (res.pRound * 100).toFixed(1) + '%</span><span class="badge ' + perfTagCls + '">选手状态 ' + signed(rs.perfShift, 2) + '</span><span class="badge gray">12:12 判平</span></div>' +
        '<div class="live-delta">较赛前 <strong class="' + deltaCls + '">' + ppText(res.delta * 100) + '</strong></div>' +
        '<div class="live-outcomes"><div class="outcome-bar">' +
          '<div class="outcome-seg win" style="width:' + winPct.toFixed(1) + '%"></div>' +
          '<div class="outcome-seg draw" style="width:' + drawPct.toFixed(1) + '%"></div>' +
          '<div class="outcome-seg loss" style="width:' + lossPct.toFixed(1) + '%"></div>' +
        '</div><div class="outcome-legend"><span><i class="win"></i>胜 <strong>' + winPct.toFixed(1) + '%</strong></span><span><i class="draw"></i>平 <strong>' + drawPct.toFixed(1) + '%</strong></span><span><i class="loss"></i>负 <strong>' + lossPct.toFixed(1) + '%</strong></span></div></div>' +
      '</div>' +
    '</div>';

    var breakdownSection = '<div class="live-section"><h3>相对赛前的变化</h3><div class="contrib-list" style="margin-top:0">' + contribHtml + '</div>' +
      '<div class="contrib-foot"><span>基准：赛前胜率 <strong>' + p0pct.toFixed(1) + '%</strong></span><span>合计 = 实时胜率 − 赛前胜率（Shapley 归因）</span></div></div>';

    var leverageSection;
    if (isDraw) {
      leverageSection = '<div class="live-draw-banner">12:12 已触发判平规则：本局以平局结束，ELO 不变。若平台该模式启用加时，请以加时规则另行评估。</div>';
    } else {
      var levWinDelta = (res.nextIfWin - res.liveWin) * 100;
      var levLoseDelta = (res.nextIfLoss - res.liveWin) * 100;
      leverageSection = '<div class="live-section"><h3>下一回合的价值</h3><div class="leverage-grid">' +
        '<div class="leverage-tile win"><div class="lev-label">若赢下下一回合 → ' + (res.a + 1) + ' : ' + res.b + '</div><div class="lev-value">' + (res.nextIfWin * 100).toFixed(1) + '%</div><div class="lev-sub">胜率变化 <strong>' + ppText(levWinDelta) + '</strong>' + (res.a + 1 >= 13 ? ' · 直接获胜' : '') + '</div></div>' +
        '<div class="leverage-tile lose"><div class="lev-label">若输掉下一回合 → ' + res.a + ' : ' + (res.b + 1) + '</div><div class="lev-value">' + (res.nextIfLoss * 100).toFixed(1) + '%</div><div class="lev-sub">胜率变化 <strong>' + ppText(levLoseDelta) + '</strong>' + (res.b + 1 === 12 && res.a === 12 ? ' · 进入 12:12 判平' : '') + '</div></div>' +
      '</div></div>';
    }

    var topDist = res.scoreDist.slice(0, 5);
    var maxProb = topDist.length ? topDist[0].prob : 1;
    var distRows = topDist.map(function (s) {
      var cls = s.outcome === 'D' ? 'is-draw' : (s.outcome === 'L' ? 'is-loss' : '');
      return '<div class="score-row ' + cls + '"><span class="score-name">' + esc(s.label) + '</span><div class="score-track"><div class="score-fill" style="width:' + (s.prob / maxProb * 100).toFixed(1) + '%"></div></div><span class="score-pct">' + (s.prob * 100).toFixed(1) + '%</span></div>';
    }).join('');
    var distSection = '<div class="live-section"><h3>最终比分预测</h3><div class="score-list">' + distRows + '</div>' +
      '<div class="pred-note" style="margin-top:12px">基于当前回合胜率 ' + (res.pRound * 100).toFixed(1) + '% 对剩余回合做动态规划；先到 13 分，12:12 判平。</div></div>';

    /* 判断依据 */
    var notes = [];
    if (res.a + res.b > 0) {
      notes.push('当前 <strong>' + res.a + ' : ' + res.b + '</strong>，已打 ' + (res.a + res.b) + ' 回合；贝叶斯收缩后的回合胜率 <strong>' + (res.pBayes * 100).toFixed(1) + '%</strong>（赛前基准 ' + (res.pBase0 * 100).toFixed(1) + '%）。');
    } else {
      notes.push('开局 <strong>0 : 0</strong>：赛前基准胜率 ' + p0pct.toFixed(1) + '%，对应每回合基础胜率 ' + (res.pBase0 * 100).toFixed(1) + '%。');
    }
    if (rs.prior.available) {
      var pr = rs.prior;
      notes.push('赛前基准来自双方选手平均 ELO/战力：我方 <strong>' + Math.round(pr.eloUs) + '</strong>（' + pr.eloCountUs + '/5）vs 对方 <strong>' + Math.round(pr.eloThem) + '</strong>（' + pr.eloCountThem + '/5），差值 <strong>' + signed(pr.diff, 0) + '</strong> → 赛前胜率 <strong>' + (pr.outcome.win * 100).toFixed(1) + '%</strong>（平 ' + (pr.outcome.draw * 100).toFixed(1) + '% · 负 ' + (pr.outcome.loss * 100).toFixed(1) + '%）。' + (lv.p0Mode === 'manual' ? '当前使用手动赛前基准 ' + p0pct.toFixed(1) + '%。' : ''));
    } else {
      notes.push('双方选手 ELO/战力 尚未填满（至少各 3 个才会切换为选手 ELO/战力 估算），赛前基准沿用历史估算 <strong>' + p0pct.toFixed(1) + '%</strong>。');
    }
    notes.push('选手状态：我方状态指数 <strong>' + usAgg.perfIndex.toFixed(2) + '</strong>（平均 Rating ' + (usAgg.ratingAvg != null ? usAgg.ratingAvg.toFixed(2) : '1.00') + '，最高 ' + usAgg.bestPerf.toFixed(2) + ' / 最低 ' + usAgg.worstPerf.toFixed(2) + '），对方 <strong>' + themAgg.perfIndex.toFixed(2) + '</strong>（平均 Rating ' + (themAgg.ratingAvg != null ? themAgg.ratingAvg.toFixed(2) : '1.00') + '，最高 ' + themAgg.bestPerf.toFixed(2) + ' / 最低 ' + themAgg.worstPerf.toFixed(2) + '）；状态差 <strong>' + signed(rs.perfDiff, 2) + '</strong> → 回合 logit <strong>' + signed(res.shifts.perf, 2) + '</strong>。');
    notes.push('先到 13 分：我方还需 <strong>' + res.toWin + '</strong> 回合，对手还需 <strong>' + res.oppToWin + '</strong> 回合；' + (isDraw ? '当前已 12:12，按规则判平。' : '12:12 判平，所以领先越多、平局概率越高。'));
    if (lv.econDiff !== 0) notes.push('经济差 <strong>' + signedMoney(lv.econDiff) + '</strong>：折算为回合胜率 logit <strong>' + signed(res.shifts.econ, 2) + '</strong>（+$10,000 约对应 +0.35 logit）。');
    else notes.push('经济差为 <strong>$0</strong>：按均势处理；长枪局/强起局的经济差异可以拖动滑杆补充。');
    if (Math.abs(res.shifts.momentum) > 0.001) notes.push('近 5 回合势头（右为最近）：<strong>' + lv.momentum.map(function (v) { return v > 0 ? '胜' : (v < 0 ? '负' : '—'); }).join(' ') + '</strong>，势头项 <strong>' + signed(res.shifts.momentum, 2) + '</strong> logit。');
    if (lv.side !== 'none') notes.push('阵营：我方当前 <strong>' + sideTxt + '</strong>，回合 logit <strong>' + signed(res.shifts.side, 2) + '</strong>（CT 略偏防守优势）。');
    notes.push('实时回合胜率合计 <strong>' + (res.pRound * 100).toFixed(1) + '%</strong>；每回合独立同分布是简化假设，实际会受半场换边、经济重置与选手状态波动影响。');
    var notesHtml = '<div class="live-section"><h3>判断依据</h3><div class="live-notes">' + notes.map(function (n) { return '<div class="note-item"><span class="note-dot"></span><div class="note-text">' + n + '</div></div>'; }).join('') + '</div></div>';

    wrap.innerHTML = topHtml + breakdownSection +
      '<div class="grid-2 even" style="gap:16px">' + leverageSection + distSection + '</div>' + notesHtml;
    updatePriorHint();
  }

  function resetLive() {
    var lv = state.live;
    lv.p0Mode = 'auto'; lv.a = 0; lv.b = 0; lv.side = 'none'; lv.econDiff = 0;
    lv.momentum = [0, 0, 0, 0, 0];
    syncLiveInputs();
    renderLiveResults();
  }
  function loadRosterFromLatest(silent) {
    var found = latestRosterMatch();
    if (!found) {
      if (!silent) toast('当前历史里没有含选手明细的对局；可手动填写，或用 JSON 导入含阵容的对局。', true);
      return false;
    }
    state.live.usPlayers = found.roster.us; state.live.themPlayers = found.roster.them;
    syncRosterInputs();
    saveState();
    if (!silent) {
      renderLiveResults();
      toast('已载入 ' + fmtShort(found.match.date) + ' 的名单（仅姓名与 ELO，本局 Rating / ADR / K-D 请按当前对局填写）');
    }
    return true;
  }
  function clearRoster() {
    clearRosterState();
    syncRosterInputs();
    saveState();
    renderLiveResults();
    toast('已清空选手数据');
  }
  var autoCollecting = false;
  function autoCollect() {
    var btn = $('#liveAutoCollect');
    if (autoCollecting) return;
    if (location.protocol === 'file:') {
      toast('自动采集需要通过 start_collect.bat 启动本地服务后使用；当前可手动填写或导入采集 JSON。', true);
      return;
    }
    autoCollecting = true;
    var old = btn ? btn.textContent : '开始自动采集';
    if (btn) { btn.disabled = true; btn.textContent = '采集中… 请勿操作手机'; }
    toast('开始自动采集：请保持手机停留在观将台「队员对比」页面');
    fetch('/api/collect', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res || !res.ok) throw new Error(res && res.error ? res.error : '采集失败');
      if (!applyRosterData(res.roster, false)) throw new Error('采集结果为空');
      toast('采集完成：' + res.profileCount + '/' + res.collectedCount + ' 名选手读取到个人主页');
    }).catch(function (err) {
      toast('自动采集失败：' + (err && err.message ? err.message : '请确认通过 start_collect.bat 启动且手机已连接'), true);
    }).then(function () {
      autoCollecting = false;
      if (btn) { btn.disabled = false; btn.textContent = old; }
    });
  }
  function initLive() {
    var lv = state.live;
    buildRoster();
    $('#liveP0').addEventListener('input', function () {
      lv.p0Mode = 'manual';
      lv.p0 = clamp(parseFloat(this.value) || 0, 1, 99);
      updatePriorHint();
      renderLiveResults();
    });
    $('#liveAutoPrior').addEventListener('click', function () {
      lv.p0Mode = 'auto';
      $('#liveP0').value = liveP0Pct().toFixed(1);
      updatePriorHint();
      renderLiveResults();
    });
    $('#liveA').addEventListener('input', function () {
      lv.a = clamp(Math.round(Number(this.value) || 0), 0, 12);
      renderLiveResults();
    });
    $('#liveB').addEventListener('input', function () {
      lv.b = clamp(Math.round(Number(this.value) || 0), 0, 12);
      renderLiveResults();
    });
    $('#liveA').addEventListener('blur', function () { this.value = lv.a; });
    $('#liveB').addEventListener('blur', function () { this.value = lv.b; });
    $$('.step').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.dataset.score, d = Number(btn.dataset.delta);
        if (key === 'a') lv.a = clamp(lv.a + d, 0, 12); else lv.b = clamp(lv.b + d, 0, 12);
        $('#liveA').value = lv.a; $('#liveB').value = lv.b;
        renderLiveResults();
      });
    });
    $('#liveScorePresets').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-a]'); if (!btn) return;
      lv.a = clamp(Number(btn.dataset.a), 0, 12); lv.b = clamp(Number(btn.dataset.b), 0, 12);
      $('#liveA').value = lv.a; $('#liveB').value = lv.b;
      renderLiveResults();
    });
    $('#liveSide').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-side]'); if (!btn) return;
      lv.side = btn.dataset.side;
      $$('#liveSide button').forEach(function (b) { b.classList.toggle('active', b === btn); });
      renderLiveResults();
    });
    $('#liveEcon').addEventListener('input', function () {
      lv.econDiff = Number(this.value) || 0;
      updateEconLabel();
      renderLiveResults();
    });
    $('#liveEconPresets').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-econ]'); if (!btn) return;
      lv.econDiff = Number(btn.dataset.econ) || 0;
      $('#liveEcon').value = lv.econDiff;
      updateEconLabel();
      renderLiveResults();
    });
    $('#liveMomentum').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-idx]'); if (!btn) return;
      var i = Number(btn.dataset.idx);
      var v = lv.momentum[i] || 0;
      lv.momentum[i] = v === 0 ? 1 : (v === 1 ? -1 : 0);
      btn.classList.toggle('win', lv.momentum[i] > 0);
      btn.classList.toggle('loss', lv.momentum[i] < 0);
      btn.textContent = lv.momentum[i] > 0 ? '胜' : (lv.momentum[i] < 0 ? '负' : '—');
      renderLiveResults();
    });

    /* 选手数据输入：任意改动即时重算 */
    $('#liveRoster').addEventListener('input', function (e) {
      var t = e.target; if (!t || !t.id) return;
      var m = t.id.match(/^lv(us|them)(\d)(Name|Elo|Rating|Adr|K|D)$/);
      if (!m) return;
      var side = m[1], idx = Number(m[2]), field = m[3];
      var list = side === 'us' ? lv.usPlayers : lv.themPlayers;
      var p = list[idx] || (list[idx] = blankPlayer());
      if (field === 'Name') p.name = t.value.slice(0, 20);
      else {
        var v = numOrNull(t.value);
        if (field === 'Elo') p.elo = v != null ? clamp(v, 0, 6000) : null;
        else if (field === 'Rating') p.rating = v != null ? clamp(v, 0.2, 3.0) : 1.0;
        else if (field === 'Adr') p.adr = v != null ? clamp(v, 0, 300) : null;
        else if (field === 'K') p.kills = v != null ? clamp(v, 0, 99) : null;
        else if (field === 'D') p.deaths = v != null ? clamp(v, 0, 99) : null;
        if (field === 'Rating') {
          var rv = p.rating;
          t.classList.toggle('hot', rv >= 1.2);
          t.classList.toggle('cold', rv < 0.9);
        }
      }
      saveState();
      renderLiveResults();
    });
    $('#liveRoster').addEventListener('change', function (e) {
      if (e.target && e.target.id && /^lv(us|them)\d(Name|Elo|Rating|Adr|K|D)$/.test(e.target.id)) {
        syncRosterInputs();
        renderLiveResults();
      }
    });
    $('#liveRosterFromLast').addEventListener('click', function () { loadRosterFromLatest(false); });
    $('#liveRosterClear').addEventListener('click', clearRoster);
    $('#liveAutoCollect').addEventListener('click', autoCollect);
    $('#liveRosterImport').addEventListener('click', function () { var fi = $('#liveRosterFile'); if (fi) fi.click(); });
    $('#liveRosterFile').addEventListener('change', function () {
      var f = this.files && this.files[0]; if (!f) return;
      var input = this;
      f.text().then(function (text) {
        try {
          var data = JSON.parse(text);
          if (applyRosterData(data, false)) toast('已导入采集数据并填入选手表');
          else toast('JSON 结构不符合：需要采集脚本输出的 roster 或 collected 文件', true);
        } catch (err) { toast('导入失败：' + (err && err.message ? err.message : 'JSON 解析错误'), true); }
        input.value = '';
      }).catch(function () { toast('读取文件失败', true); });
    });
    $('#liveReset').addEventListener('click', resetLive);
  }

  /* =========================================================================
   * 数据管理
   * ========================================================================= */
  var CSV_COLS = [
    ['date', '日期时间'], ['map', '地图'], ['mode', '模式'], ['party', '组排'],
    ['scoreUs', '我方比分'], ['scoreThem', '对方比分'],
    ['kills', '击杀'], ['deaths', '死亡'], ['assists', '助攻'], ['adr', 'ADR'], ['rws', 'RWS'], ['rating', 'Rating Pro'], ['we', 'WE 评分'],
    ['eloBefore', 'ELO 前'], ['eloAfter', 'ELO 后'],
    ['oppAvgElo', '对手平均 ELO'], ['usAvgRating', '我方平均 Rating'], ['themAvgRating', '对手平均 Rating'], ['usAvgAdr', '我方平均 ADR'], ['themAvgAdr', '对手平均 ADR'],
    ['pistolWonUs', '我方手枪局胜场'], ['ecoWinsUs', '我方 ECO 胜场'], ['ecoRoundsUs', '我方 ECO 尝试'], ['forceWinsUs', '我方强起胜场'], ['forceRoundsUs', '我方强起尝试'], ['avgEquipUs', '我方平均装备'],
    ['pistolWonThem', '对手手枪局胜场'], ['ecoWinsThem', '对手 ECO 胜场'], ['ecoRoundsThem', '对手 ECO 尝试'], ['forceWinsThem', '对手强起胜场'], ['forceRoundsThem', '对手强起尝试'], ['avgEquipThem', '对手平均装备']
  ];
  var FIELD_ALIASES = {
    date: ['日期', '时间', '日期时间'],
    map: ['地图'],
    mode: ['模式', '类型'],
    party: ['组排', '组排方式'],
    scoreUs: ['我方比分', '我方得分'],
    scoreThem: ['对方比分', '对手比分', '对方得分'],
    kills: ['击杀', 'k'],
    deaths: ['死亡', 'd'],
    assists: ['助攻', 'a'],
    adr: [],
    rws: [],
    rating: ['rating pro', 'ratingpro'],
    we: ['we评分'],
    eloBefore: ['elo前', '天梯分前'],
    eloAfter: ['elo后', '天梯分后'],
    oppAvgElo: ['对手平均elo', '对手elo', '对手平均天梯分'],
    usAvgRating: ['我方平均rating'],
    themAvgRating: ['对手平均rating'],
    usAvgAdr: ['我方平均adr'],
    themAvgAdr: ['对手平均adr'],
    pistolWonUs: ['我方手枪局胜场'], ecoWinsUs: ['我方eco胜场'], ecoRoundsUs: ['我方eco尝试'], forceWinsUs: ['我方强起胜场'], forceRoundsUs: ['我方强起尝试'], avgEquipUs: ['我方平均装备'],
    pistolWonThem: ['对手手枪局胜场'], ecoWinsThem: ['对手eco胜场'], ecoRoundsThem: ['对手eco尝试'], forceWinsThem: ['对手强起胜场'], forceRoundsThem: ['对手强起尝试'], avgEquipThem: ['对手平均装备']
  };
  var pendingImportType = 'json';

  function renderData() {
    var el = $('#page-data');
    var sorted = sortedMatches();
    var n = sorted.length;
    var rec = countRecord(sorted);
    var last = n ? sorted[n - 1] : null;
    var avgRating = avg(sorted.map(function (m) { return numOrNull(m.rating); }));
    var rowsDesc = sorted.slice().reverse();

    var tiles = '<div class="summary-tiles">' +
      '<div class="summary-tile"><div class="label">对局数</div><div class="value">' + n + '</div></div>' +
      '<div class="summary-tile"><div class="label">时间范围</div><div class="value" style="font-size:13.5px;line-height:1.5">' + (n ? fmtShort(sorted[0].date) + ' ~ ' + fmtShort(last.date) : '—') + '</div></div>' +
      '<div class="summary-tile"><div class="label">当前 ELO</div><div class="value" style="color:var(--teal)">' + (last ? last.eloAfter : '—') + '</div></div>' +
      '<div class="summary-tile"><div class="label">战绩</div><div class="value" style="font-size:15px">' + (n ? rec.w + '胜 ' + rec.d + '平 ' + rec.l + '负' : '—') + '</div></div>' +
      '<div class="summary-tile"><div class="label">平均 Rating</div><div class="value">' + (avgRating != null ? avgRating.toFixed(2) : '—') + '</div></div>' +
      '<div class="summary-tile"><div class="label">存储方式</div><div class="value" style="font-size:15px">浏览器本地</div></div>' +
    '</div>';

    function actionBtn(act, title, sub, icon, danger) {
      return '<button class="action-btn' + (danger ? ' danger' : '') + '" type="button" data-action="' + act + '">' + icon + '<span><strong>' + title + '</strong><span>' + sub + '</span></span></button>';
    }
    var ic = {
      upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>',
      download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M4 20h16"/></svg>',
      file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h5M9 13h6M9 17h6"/></svg>',
      refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 10-2.3 5.7M20 5v6h-6"/></svg>',
      trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/></svg>'
    };
    var actions = '<div class="action-grid">' +
      actionBtn('add', '新增对局', '手动录入一场比赛', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>') +
      actionBtn('import-json', '导入 JSON', '完整保留阵容与经济', ic.upload) +
      actionBtn('import-csv', '导入 CSV', '表格批量录入', ic.upload) +
      actionBtn('export-json', '导出 JSON 备份', '含阵容 / 经济全部字段', ic.download) +
      actionBtn('export-csv', '导出 CSV', '可用 Excel 打开', ic.download) +
      actionBtn('template-csv', '下载 CSV 模板', '含表头与示例行', ic.file) +
      actionBtn('load-demo', '载入演示数据', '17 场模拟对局', ic.refresh) +
      actionBtn('clear', '清空全部数据', '不可恢复，请先备份', ic.trash, true) +
    '</div>';

    var tableRows = rowsDesc.map(function (m) {
      var d = m.eloAfter - m.eloBefore;
      var dCls = d > 0 ? 'delta-up' : (d < 0 ? 'delta-down' : 'delta-flat');
      return '<tr>' +
        '<td>' + fmtFull(m.date) + '</td>' +
        '<td>' + esc(m.map) + ' <span class="hint">· ' + esc(m.party) + '</span></td>' +
        '<td><span class="res-cell"><span class="res-badge ' + m.result + '">' + RES_TEXT[m.result] + '</span><span class="score-cell">' + m.scoreUs + ' : ' + m.scoreThem + '</span></span></td>' +
        '<td class="num">' + (m.kills || 0) + ' / ' + (m.deaths || 0) + ' / ' + (m.assists || 0) + '</td>' +
        '<td class="num">' + fmt(m.adr, 0) + '</td>' +
        '<td class="num">' + fmt(m.rating, 2) + '</td>' +
        '<td class="num">' + fmt(m.we, 1) + '</td>' +
        '<td class="num">' + m.eloBefore + ' → ' + m.eloAfter + ' <span class="' + dCls + '">' + signed(d, 0) + '</span></td>' +
        '<td><div class="ops"><button type="button" data-act="view" data-id="' + esc(m.id) + '">分析</button><button type="button" data-act="edit" data-id="' + esc(m.id) + '">编辑</button><button type="button" class="del" data-act="del" data-id="' + esc(m.id) + '">删除</button></div></td>' +
      '</tr>';
    }).join('');

    var tableHtml = n ? ('<div class="table-wrap"><table class="table"><thead><tr><th>日期</th><th>地图</th><th>结果 / 比分</th><th class="num">K / D / A</th><th class="num">ADR</th><th class="num">Rating</th><th class="num">WE</th><th class="num">ELO 变化</th><th>操作</th></tr></thead><tbody>' + tableRows + '</tbody></table></div>')
      : '<div class="table-empty">还没有对局。点击「新增对局」手动录入，或导入 JSON / CSV，也可以先载入演示数据体验。</div>';

    el.innerHTML =
      '<div class="data-top">' +
        '<div class="card"><div class="card-head"><h2>数据概览</h2><span class="badge ' + (state.source === 'demo' ? 'gold' : 'teal') + '">' + (state.source === 'demo' ? '演示数据' : '我的数据') + '</span></div>' +
          '<p class="hint" style="line-height:1.75">当前数据保存在本机浏览器的 localStorage 中，不会上传到任何服务器。演示数据为模拟生成，用于展示完整分析流程；分析真实账号前请先清空并导入自己的战绩。JSON 可完整备份 / 迁移，CSV 适合从表格批量录入。</p>' +
          tiles + '</div>' +
        '<div class="card"><div class="card-head"><h2>数据操作</h2><span class="hint">JSON 完整备份 · CSV 表格录入</span></div>' + actions +
          '<input type="file" id="fileImport" accept=".json,.csv,application/json,text/csv" hidden></div>' +
      '</div>' +
      '<div class="card table-card"><div class="card-head"><h2>对局记录</h2><div class="row"><span class="hint">按时间倒序</span><button class="btn primary sm" type="button" data-action="add">+ 新增对局</button></div></div>' + tableHtml + '</div>';
  }

  /* ------------------------------------------------------------ 导入导出 */
  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function dateStamp() {
    var d = new Date();
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }
  function matchToCsvRow(m) {
    var usA = E.teamAverages(m.us), themA = E.teamAverages(m.them);
    var o = {
      date: fmtFull(m.date), map: m.map, mode: m.mode, party: m.party,
      scoreUs: m.scoreUs, scoreThem: m.scoreThem, kills: m.kills, deaths: m.deaths, assists: m.assists,
      adr: m.adr, rws: m.rws, rating: m.rating, we: m.we, eloBefore: m.eloBefore, eloAfter: m.eloAfter
    };
    o.oppAvgElo = themA && themA.elo != null ? Math.round(themA.elo) : (m.oppAvgElo != null ? m.oppAvgElo : '');
    o.usAvgRating = usA && usA.rating != null ? usA.rating.toFixed(2) : (m.usAvgRating != null ? m.usAvgRating : '');
    o.themAvgRating = themA && themA.rating != null ? themA.rating.toFixed(2) : (m.themAvgRating != null ? m.themAvgRating : '');
    o.usAvgAdr = usA && usA.adr != null ? Math.round(usA.adr) : (m.usAvgAdr != null ? m.usAvgAdr : '');
    o.themAvgAdr = themA && themA.adr != null ? Math.round(themA.adr) : (m.themAvgAdr != null ? m.themAvgAdr : '');
    var ue = m.us && m.us.econ, te = m.them && m.them.econ;
    var fields = [['pistolWon', 'pistolWon'], ['ecoWins', 'ecoWins'], ['ecoRounds', 'ecoRounds'], ['forceWins', 'forceWins'], ['forceRounds', 'forceRounds'], ['avgEquip', 'avgEquip']];
    fields.forEach(function (f) {
      o[f[0] + 'Us'] = ue && ue[f[1]] != null ? ue[f[1]] : '';
      o[f[0] + 'Them'] = te && te[f[1]] != null ? te[f[1]] : '';
    });
    return o;
  }
  function csvEscape(v) {
    var s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function matchesToCSV(matches) {
    var lines = [CSV_COLS.map(function (c) { return csvEscape(c[1]); }).join(',')];
    matches.forEach(function (m) {
      var row = matchToCsvRow(m);
      lines.push(CSV_COLS.map(function (c) { return csvEscape(row[c[0]]); }).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }
  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var rows = [], row = [], field = '', inQuotes = false;
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (inQuotes) {
        if (c === '"') {
          if (text.charAt(i + 1) === '"') { field += '"'; i++; } else inQuotes = false;
        } else field += c;
      } else if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
      else if (c === '\r') {
        if (text.charAt(i + 1) !== '\n') { row.push(field); field = ''; rows.push(row); row = []; }
      } else field += c;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); });
  }
  function normHeader(h) {
    return String(h == null ? '' : h).replace(/^\uFEFF/, '').toLowerCase().replace(/[\s_\-（）()\/]/g, '');
  }
  function buildHeaderMap(headerRow) {
    var map = {};
    var lookup = {};
    Object.keys(FIELD_ALIASES).forEach(function (key) {
      lookup[normHeader(key)] = key;
      FIELD_ALIASES[key].forEach(function (a) { lookup[normHeader(a)] = key; });
    });
    headerRow.forEach(function (h, idx) {
      var k = lookup[normHeader(h)];
      if (k && map[k] == null) map[k] = idx;
    });
    return map;
  }
  function importCSV(text) {
    var rows = parseCSV(text);
    if (rows.length < 2) throw new Error('CSV 内容为空或只有表头');
    var map = buildHeaderMap(rows[0]);
    var need = ['date', 'scoreUs', 'scoreThem', 'eloBefore', 'eloAfter'];
    var missing = need.filter(function (k) { return map[k] == null; });
    if (missing.length) throw new Error('CSV 缺少必要列：' + missing.join('、'));
    var out = [], skipped = 0;
    var req = ['date', 'map', 'scoreUs', 'scoreThem', 'kills', 'deaths', 'assists', 'adr', 'rws', 'rating', 'we', 'eloBefore', 'eloAfter'];
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      var get = function (key) { return map[key] != null && row[map[key]] != null ? String(row[map[key]]).trim() : ''; };
      var bad = false;
      for (var q = 0; q < req.length; q++) if (get(req[q]) === '') { bad = true; break; }
      if (bad) { skipped++; continue; }
      var raw = {
        date: get('date'), map: get('map'), mode: get('mode') || '天梯绿色对局', party: get('party') || '单排',
        scoreUs: get('scoreUs'), scoreThem: get('scoreThem'),
        kills: get('kills'), deaths: get('deaths'), assists: get('assists'),
        adr: get('adr'), rws: get('rws'), rating: get('rating'), we: get('we'),
        eloBefore: get('eloBefore'), eloAfter: get('eloAfter')
      };
      ['oppAvgElo', 'oppAvgRating', 'usAvgRating', 'themAvgRating', 'usAvgAdr', 'themAvgAdr'].forEach(function (k) {
        var v = get(k); if (v !== '') raw[k] = v;
      });
      function sideEcon(suf) {
        var keys = ['pistolWon', 'ecoWins', 'ecoRounds', 'forceWins', 'forceRounds', 'avgEquip'];
        var e = {}, all = true;
        keys.forEach(function (k) { var v = get(k + suf); if (v === '') all = false; else e[k] = Number(v); });
        if (!all) return null;
        for (var k in e) if (!isFinite(e[k])) return null;
        e.pistolTotal = 2;
        if (e.ecoWins > e.ecoRounds || e.forceWins > e.forceRounds || e.pistolWon > 2 || e.pistolWon < 0) return null;
        return e;
      }
      var usE = sideEcon('Us'), themE = sideEcon('Them');
      if (usE && themE) { raw.us = { econ: usE }; raw.them = { econ: themE }; }
      var nm = normalizeMatch(raw);
      if (nm) out.push(nm); else skipped++;
    }
    return { matches: out, skipped: skipped };
  }
  function importJSON(text) {
    var data = JSON.parse(text);
    var list = Array.isArray(data) ? data : (data && Array.isArray(data.matches) ? data.matches : null);
    if (!list) throw new Error('JSON 结构不正确：需要是数组，或包含 matches 数组的对象');
    var out = [], skipped = 0;
    list.forEach(function (raw) { var m = normalizeMatch(raw); if (m) out.push(m); else skipped++; });
    return { matches: out, skipped: skipped };
  }
  function ensureUniqueIds(list, existing) {
    var used = {};
    (existing || []).forEach(function (m) { used[m.id] = true; });
    list.forEach(function (m) {
      if (used[m.id]) {
        var nid = newId();
        while (used[nid]) nid = newId();
        m.id = nid;
      }
      used[m.id] = true;
    });
    return list;
  }
  function applyImported(imported, skipped, label) {
    if (!imported.length) { toast('没有可导入的有效对局' + (skipped ? '（跳过 ' + skipped + ' 行）' : ''), true); return; }
    if (state.source === 'demo') {
      if (!confirm('检测到当前为演示数据。\n导入 ' + imported.length + ' 场对局将替换演示数据并切换为「我的数据」。继续？')) return;
      state.matches = ensureUniqueIds(imported, []); state.source = 'user';
      clearRosterState();
    } else if (state.matches.length) {
      var replace = confirm('导入 ' + imported.length + ' 场对局。\n点击「确定」覆盖当前 ' + state.matches.length + ' 场数据；点击「取消」追加到现有数据之后。');
      if (replace) state.matches = ensureUniqueIds(imported, []);
      else state.matches = state.matches.concat(ensureUniqueIds(imported, state.matches));
      state.source = 'user';
    } else { state.matches = ensureUniqueIds(imported, []); state.source = 'user'; }
    state.singleId = null;
    finalizeDataChange();
    toast('已导入 ' + imported.length + ' 场对局' + (skipped ? '，跳过 ' + skipped + ' 行' : ''));
  }
  function handleImportFile(file, input) {
    if (!file) return;
    var type = pendingImportType;
    if (/\.json$/i.test(file.name)) type = 'json';
    else if (/\.csv$/i.test(file.name)) type = 'csv';
    file.text().then(function (text) {
      try {
        var result = type === 'json' ? importJSON(text) : importCSV(text);
        applyImported(result.matches, result.skipped, type);
      } catch (err) {
        toast('导入失败：' + (err && err.message ? err.message : '文件格式错误'), true);
      }
      if (input) input.value = '';
    }).catch(function () { toast('读取文件失败', true); });
  }
  function exportJSON() {
    if (!state.matches.length) { toast('当前没有可导出的数据', true); return; }
    var payload = { app: 'ELO LAB', version: 1, exportedAt: new Date().toISOString(), source: state.source, matches: sortedMatches() };
    download('elo-lab-matches-' + dateStamp() + '.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    toast('已导出 JSON 备份（' + state.matches.length + ' 场）');
  }
  function exportCSV() {
    if (!state.matches.length) { toast('当前没有可导出的数据', true); return; }
    download('elo-lab-matches-' + dateStamp() + '.csv', matchesToCSV(sortedMatches()), 'text/csv;charset=utf-8');
    toast('已导出 CSV（' + state.matches.length + ' 场）');
  }
  function downloadTemplate() {
    var header = CSV_COLS.map(function (c) { return csvEscape(c[1]); }).join(',');
    var example = ['2026-12-20 12:07', 'Mirage', '天梯绿色对局', '单排', 13, 9, 24, 14, 6, 97, 12.9, 1.46, 12.4, 1244, 1272, 1287, 1.12, 1.02, 78, 74, 1, 1, 3, 1, 3, 4450, 0, 1, 4, 1, 4, 3750].join(',');
    download('elo-lab-csv-template.csv', '\uFEFF' + header + '\r\n' + example + '\r\n', 'text/csv;charset=utf-8');
    toast('已下载 CSV 模板');
  }
  function loadDemo() {
    if (state.matches.length) {
      var msg = state.source === 'user' ? '载入演示数据会替换你当前的真实数据，确定继续吗？建议先导出 JSON 备份。' : '重新载入演示数据将覆盖当前修改，继续？';
      if (!confirm(msg)) return;
    }
    state.matches = Demo.generate(); state.source = 'demo'; state.singleId = null;
    prefillRosterFromLatest();
    state.live.p0Mode = 'auto';
    finalizeDataChange();
    toast('已载入演示数据（17 场）');
  }
  function clearAll() {
    if (!state.matches.length) { toast('当前没有数据'); return; }
    if (!confirm('确定清空全部对局数据吗？此操作不可恢复，建议先导出 JSON 备份。')) return;
    state.matches = []; state.source = 'user'; state.singleId = null;
    clearRosterState();
    state.live.p0Mode = 'auto';
    finalizeDataChange();
    toast('已清空全部数据');
  }
  function deleteMatch(id) {
    var m = null;
    state.matches.forEach(function (x) { if (x.id === id) m = x; });
    if (!m) return;
    if (!confirm('确定删除 ' + fmtShort(m.date) + ' ' + m.map + ' ' + m.scoreUs + ':' + m.scoreThem + ' 这场比赛吗？')) return;
    state.matches = state.matches.filter(function (x) { return x.id !== id; });
    if (!state.matches.length) state.source = 'user';
    finalizeDataChange();
    toast('已删除对局');
  }

  /* ------------------------------------------------------------ 对局表单 */
  function inputField(id, label, value, opts) {
    opts = opts || {};
    return '<div class="form-field' + (opts.span ? ' span-' + opts.span : '') + '"><label for="' + id + '">' + label + (opts.req ? ' <span class="req">*</span>' : '') + '</label>' +
      '<input type="' + (opts.type || 'number') + '" id="' + id + '" value="' + esc(value == null ? '' : value) + '"' +
      (opts.step ? ' step="' + opts.step + '"' : '') + (opts.min != null ? ' min="' + opts.min + '"' : '') + (opts.max != null ? ' max="' + opts.max + '"' : '') +
      (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : '') + (opts.disabled ? ' disabled' : '') + (opts.list ? ' list="' + opts.list + '"' : '') + '></div>';
  }
  function selectField(id, label, value, options) {
    return '<div class="form-field"><label for="' + id + '">' + label + '</label><select id="' + id + '">' +
      options.map(function (o) { return '<option value="' + esc(o) + '"' + (o === value ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></div>';
  }
  function openMatchForm(id) {
    var editing = null;
    if (id) { state.matches.forEach(function (m) { if (m.id === id) editing = deepClone(m); }); }
    state.editingId = editing ? editing.id : null;
    $('#matchModalTitle').textContent = editing ? '编辑对局' : '新增对局';
    $('#matchFormSubmit').textContent = editing ? '保存修改' : '保存对局';

    var hasPlayers = !!(editing && editing.us && editing.us.players && editing.us.players.length && editing.them && editing.them.players && editing.them.players.length);
    var usAvg = hasPlayers ? E.teamAverages(editing.us) : null;
    var themAvg = hasPlayers ? E.teamAverages(editing.them) : null;
    var d = {
      date: editing ? editing.date : nowLocalIso(),
      map: editing ? editing.map : '',
      mode: editing ? editing.mode : '天梯绿色对局',
      party: editing ? editing.party : '单排',
      scoreUs: editing ? editing.scoreUs : '',
      scoreThem: editing ? editing.scoreThem : '',
      kills: editing ? editing.kills : '',
      deaths: editing ? editing.deaths : '',
      assists: editing ? editing.assists : '',
      adr: editing ? editing.adr : '',
      rws: editing ? editing.rws : '',
      rating: editing ? editing.rating : '',
      we: editing ? editing.we : '',
      eloBefore: editing ? editing.eloBefore : (sortedMatches().length ? sortedMatches()[sortedMatches().length - 1].eloAfter : 1200),
      eloAfter: editing ? editing.eloAfter : '',
      oppAvgElo: hasPlayers ? Math.round(themAvg.elo) : (editing && editing.oppAvgElo != null ? editing.oppAvgElo : ''),
      usAvgRating: hasPlayers ? usAvg.rating.toFixed(2) : (editing && editing.usAvgRating != null ? editing.usAvgRating : ''),
      themAvgRating: hasPlayers ? themAvg.rating.toFixed(2) : (editing && editing.themAvgRating != null ? editing.themAvgRating : ''),
      usAvgAdr: hasPlayers ? Math.round(usAvg.adr) : (editing && editing.usAvgAdr != null ? editing.usAvgAdr : ''),
      themAvgAdr: hasPlayers ? Math.round(themAvg.adr) : (editing && editing.themAvgAdr != null ? editing.themAvgAdr : '')
    };
    var ue = editing && editing.us && editing.us.econ ? editing.us.econ : null;
    var te = editing && editing.them && editing.them.econ ? editing.them.econ : null;
    function ev(e, k) { return e && e[k] != null ? e[k] : ''; }
    var modeOpts = MODES.slice(); if (editing && modeOpts.indexOf(editing.mode) === -1) modeOpts.push(editing.mode);
    var partyOpts = PARTIES.slice(); if (editing && partyOpts.indexOf(editing.party) === -1) partyOpts.push(editing.party);
    var dis = hasPlayers ? ' disabled' : '';

    var html = '';
    html += '<div class="form-section"><div class="form-section-title">基础信息</div><div class="form-grid">' +
      '<div class="form-field span-2"><label for="fDate">时间 <span class="req">*</span></label><input type="datetime-local" id="fDate" value="' + esc(d.date) + '"></div>' +
      '<div class="form-field"><label for="fMap">地图 <span class="req">*</span></label><input type="text" id="fMap" list="mapList" value="' + esc(d.map) + '" placeholder="如 Mirage"><datalist id="mapList">' + MAPS.map(function (x) { return '<option value="' + x + '"></option>'; }).join('') + '</datalist></div>' +
      selectField('fParty', '组排方式', d.party, partyOpts) +
      selectField('fMode', '模式', d.mode, modeOpts) +
      inputField('fScoreUs', '我方比分 <span class="req">*</span>', d.scoreUs, { min: 0, max: 30, step: 1, placeholder: '13' }) +
      inputField('fScoreThem', '对方比分 <span class="req">*</span>', d.scoreThem, { min: 0, max: 30, step: 1, placeholder: '9' }) +
      '<div class="form-field"><label>结果（自动）</label><div class="form-inline-preview" id="fResultPreview">—</div></div>' +
    '</div></div>';

    html += '<div class="form-section"><div class="form-section-title">个人数据 <span class="hint">来自本局结算面板</span></div><div class="form-grid">' +
      inputField('fKills', '击杀 <span class="req">*</span>', d.kills, { min: 0, step: 1 }) +
      inputField('fDeaths', '死亡 <span class="req">*</span>', d.deaths, { min: 0, step: 1 }) +
      inputField('fAssists', '助攻 <span class="req">*</span>', d.assists, { min: 0, step: 1 }) +
      inputField('fAdr', 'ADR <span class="req">*</span>', d.adr, { min: 0, max: 300, step: 1 }) +
      inputField('fRws', 'RWS <span class="req">*</span>', d.rws, { min: 0, max: 100, step: 0.1 }) +
      inputField('fRating', 'Rating Pro <span class="req">*</span>', d.rating, { min: 0, max: 5, step: 0.01 }) +
      inputField('fWe', 'WE 评分 <span class="req">*</span>', d.we, { min: 0, max: 30, step: 0.1 }) +
      inputField('fEloBefore', 'ELO 前 <span class="req">*</span>', d.eloBefore, { step: 1 }) +
      inputField('fEloAfter', 'ELO 后 <span class="req">*</span>', d.eloAfter, { step: 1 }) +
      '<div class="form-field"><label>ELO 变化（自动）</label><div class="form-inline-preview" id="fEloPreview">—</div></div>' +
    '</div></div>';

    html += '<div class="form-section"><div class="form-section-title">对手与阵容 <span class="hint">可选 · 用于提升赛前胜率模型精度</span></div>' +
      (hasPlayers ? '<p class="form-field sub-hint" style="margin-bottom:8px">该对局含选手明细，以下均值由阵容自动计算（只读）；如只需修改文字数据，可直接改上面的个人数据。</p>' : '') +
      '<div class="form-grid">' +
      '<div class="form-field"><label for="fOppAvgElo">对手平均 ELO</label><input type="number" id="fOppAvgElo" value="' + esc(d.oppAvgElo) + '" step="1" placeholder="如 1280"' + dis + '></div>' +
      '<div class="form-field"><label for="fUsAvgRating">我方平均 Rating</label><input type="number" id="fUsAvgRating" value="' + esc(d.usAvgRating) + '" step="0.01" placeholder="留空按赛季均值"' + dis + '></div>' +
      '<div class="form-field"><label for="fThemAvgRating">对手平均 Rating</label><input type="number" id="fThemAvgRating" value="' + esc(d.themAvgRating) + '" step="0.01" placeholder="留空按 1.00"' + dis + '></div>' +
      '<div class="form-field"><label for="fUsAvgAdr">我方平均 ADR</label><input type="number" id="fUsAvgAdr" value="' + esc(d.usAvgAdr) + '" step="1" placeholder="留空按赛季均值"' + dis + '></div>' +
      '<div class="form-field"><label for="fThemAvgAdr">对手平均 ADR</label><input type="number" id="fThemAvgAdr" value="' + esc(d.themAvgAdr) + '" step="1" placeholder="留空按 70"' + dis + '></div>' +
      '</div></div>';

    function econSection(sideLabel, prefix, e) {
      return '<div class="form-section"><div class="form-section-title">' + sideLabel + '经济 <span class="hint">可选 · 6 项全填或全空</span></div>' +
        '<div class="form-grid econ-grid">' +
        '<div class="form-field"><label for="' + prefix + 'Pistol">手枪局胜场（0–2）</label><input type="number" id="' + prefix + 'Pistol" min="0" max="2" step="1" value="' + esc(ev(e, 'pistolWon')) + '" placeholder="0–2"></div>' +
        '<div class="form-field"><label>ECO 胜 / 尝试</label><div class="split-inputs"><input type="number" id="' + prefix + 'EcoW" min="0" step="1" value="' + esc(ev(e, 'ecoWins')) + '" placeholder="胜"><span class="hint">/</span><input type="number" id="' + prefix + 'EcoR" min="0" step="1" value="' + esc(ev(e, 'ecoRounds')) + '" placeholder="尝试"></div></div>' +
        '<div class="form-field"><label>强起 胜 / 尝试</label><div class="split-inputs"><input type="number" id="' + prefix + 'ForceW" min="0" step="1" value="' + esc(ev(e, 'forceWins')) + '" placeholder="胜"><span class="hint">/</span><input type="number" id="' + prefix + 'ForceR" min="0" step="1" value="' + esc(ev(e, 'forceRounds')) + '" placeholder="尝试"></div></div>' +
        '<div class="form-field"><label for="' + prefix + 'Equip">平均装备价值（$）</label><input type="number" id="' + prefix + 'Equip" min="0" step="50" value="' + esc(ev(e, 'avgEquip')) + '" placeholder="如 4200"></div>' +
        '</div></div>';
    }
    html += econSection('我方', 'fUs', ue) + econSection('对手', 'fThem', te);
    html += '<p class="hint" style="margin:0 0 8px;line-height:1.65">说明：新增对局默认只录入核心数据，模型会按中性值补全缺失维度并标注；若想获得完整雷达图与选手明细，请使用 JSON 导入。</p>';

    $('#matchFormBody').innerHTML = html;
    updateFormPreviews();
    openModal('matchModal');
  }
  function updateFormPreviews() {
    var us = numOrNull($('#fScoreUs') && $('#fScoreUs').value), them = numOrNull($('#fScoreThem') && $('#fScoreThem').value);
    var prev = $('#fResultPreview');
    if (prev) {
      if (us == null || them == null || us < 0 || them < 0) prev.innerHTML = '—';
      else {
        var r = E.resultFromScore(us, them);
        var cls = r === 'W' ? 'teal' : r === 'L' ? 'red' : 'gold';
        prev.innerHTML = '<span class="badge ' + cls + '">' + RES_TEXT[r] + '</span> ' + us + ' : ' + them;
      }
    }
    var eb = numOrNull($('#fEloBefore') && $('#fEloBefore').value), ea = numOrNull($('#fEloAfter') && $('#fEloAfter').value);
    var ep = $('#fEloPreview');
    if (ep) ep.innerHTML = (eb != null && ea != null) ? ('<strong>' + signed(ea - eb, 0) + '</strong> 分') : '—';
  }
  function readEconFields(prefix, label) {
    var raw = {
      pistolWon: $('#f' + prefix + 'Pistol').value.trim(), ecoWins: $('#f' + prefix + 'EcoW').value.trim(), ecoRounds: $('#f' + prefix + 'EcoR').value.trim(),
      forceWins: $('#f' + prefix + 'ForceW').value.trim(), forceRounds: $('#f' + prefix + 'ForceR').value.trim(), avgEquip: $('#f' + prefix + 'Equip').value.trim()
    };
    var filled = Object.keys(raw).filter(function (k) { return raw[k] !== ''; }).length;
    if (!filled) return { provided: false, econ: null };
    if (filled < 6) throw new Error(label + '经济数据需要 6 项全部填写，或全部留空');
    var n = {};
    Object.keys(raw).forEach(function (k) {
      n[k] = Number(raw[k]);
      if (!isFinite(n[k]) || n[k] < 0) throw new Error(label + '经济数据包含非法数字');
    });
    if (n.pistolWon > 2 || Math.round(n.pistolWon) !== n.pistolWon) throw new Error(label + '手枪局胜场需为 0–2 的整数');
    if (n.ecoWins > n.ecoRounds) throw new Error(label + 'ECO 胜场不能大于尝试次数');
    if (n.forceWins > n.forceRounds) throw new Error(label + '强起胜场不能大于尝试次数');
    if (n.avgEquip <= 0 || n.avgEquip > 20000) throw new Error(label + '平均装备价值需在 1–20000 之间');
    return { provided: true, econ: { pistolWon: n.pistolWon, pistolTotal: 2, ecoWins: n.ecoWins, ecoRounds: n.ecoRounds, forceWins: n.forceWins, forceRounds: n.forceRounds, avgEquip: n.avgEquip } };
  }
  function submitMatchForm() {
    try {
      var editing = null;
      if (state.editingId) state.matches.forEach(function (m) { if (m.id === state.editingId) editing = deepClone(m); });
      var hasPlayers = !!(editing && editing.us && editing.us.players && editing.them && editing.them.players);

      var dateRaw = $('#fDate').value.trim();
      if (!dateRaw) throw new Error('请填写对局时间');
      var date = normalizeDate(dateRaw);
      var map = $('#fMap').value.trim();
      if (!map) throw new Error('请填写地图');
      var mode = $('#fMode').value, party = $('#fParty').value;
      var scoreUs = numOrNull($('#fScoreUs').value), scoreThem = numOrNull($('#fScoreThem').value);
      if (scoreUs == null || scoreThem == null) throw new Error('请填写双方比分');
      if (Math.round(scoreUs) !== scoreUs || Math.round(scoreThem) !== scoreThem || scoreUs < 0 || scoreThem < 0) throw new Error('比分需为非负整数');
      var validScore = (scoreUs === 12 && scoreThem === 12) || (scoreUs !== scoreThem && Math.max(scoreUs, scoreThem) >= 13);
      if (!validScore) throw new Error('比分不合法：需一方先到 13 分，或 12:12 平局（加时比分也可，如 16:14）');

      var kills = numOrNull($('#fKills').value), deaths = numOrNull($('#fDeaths').value), assists = numOrNull($('#fAssists').value);
      var adr = numOrNull($('#fAdr').value), rws = numOrNull($('#fRws').value), rating = numOrNull($('#fRating').value), we = numOrNull($('#fWe').value);
      var eloBefore = numOrNull($('#fEloBefore').value), eloAfter = numOrNull($('#fEloAfter').value);
      if ([kills, deaths, assists, adr, rws, rating, we, eloBefore, eloAfter].some(function (v) { return v == null; })) throw new Error('请填写完整的个人数据与 ELO 前后值');
      if (kills < 0 || deaths < 0 || assists < 0 || Math.round(kills) !== kills || Math.round(deaths) !== deaths || Math.round(assists) !== assists) throw new Error('K / D / A 需为非负整数');
      if (adr < 0 || adr > 300) throw new Error('ADR 需在 0–300 之间');
      if (rws < 0 || rws > 100) throw new Error('RWS 需在 0–100 之间');
      if (rating < 0 || rating > 5) throw new Error('Rating 需在 0–5 之间');
      if (we < 0 || we > 30) throw new Error('WE 评分需在 0–30 之间');
      if (eloBefore < 0 || eloAfter < 0 || eloBefore > 10000 || eloAfter > 10000) throw new Error('ELO 数值不合理');

      var summaryKeys = ['oppAvgElo', 'usAvgRating', 'themAvgRating', 'usAvgAdr', 'themAvgAdr'];
      var summary = {};
      if (!hasPlayers) {
        var checks = { oppAvgElo: [0, 10000], usAvgRating: [0, 5], themAvgRating: [0, 5], usAvgAdr: [0, 300], themAvgAdr: [0, 300] };
        summaryKeys.forEach(function (k) {
          var el = $('#f' + k.charAt(0).toUpperCase() + k.slice(1));
          var v = el ? el.value.trim() : '';
          if (v === '') return;
          var nv = Number(v);
          if (!isFinite(nv) || nv < checks[k][0] || nv > checks[k][1]) throw new Error((el.previousElementSibling ? el.previousElementSibling.textContent : k) + ' 数值不合理');
          summary[k] = nv;
        });
      }
      var usE = readEconFields('Us', '我方'), themE = readEconFields('Them', '对手');
      if (usE.provided !== themE.provided) throw new Error('经济数据需同时填写双方，或全部留空');

      var base = editing ? editing : {};
      var m = Object.assign(base, {
        id: editing ? editing.id : newId(),
        date: date, map: map, mode: mode, party: party,
        result: E.resultFromScore(scoreUs, scoreThem),
        scoreUs: scoreUs, scoreThem: scoreThem,
        kills: kills, deaths: deaths, assists: assists,
        adr: adr, rws: rws, rating: rating, we: we,
        eloBefore: eloBefore, eloAfter: eloAfter
      });
      if (!hasPlayers) {
        summaryKeys.forEach(function (k) { if (summary[k] != null) m[k] = summary[k]; else delete m[k]; });
      }
      if (usE.provided) {
        m.us = m.us || {}; m.them = m.them || {};
        m.us.econ = usE.econ; m.them.econ = themE.econ;
      } else {
        if (m.us) { delete m.us.econ; if (!Object.keys(m.us).length) delete m.us; }
        if (m.them) { delete m.them.econ; if (!Object.keys(m.them).length) delete m.them; }
      }

      if (editing) {
        state.matches = state.matches.map(function (x) { return x.id === editing.id ? m : x; });
      } else {
        if (state.source === 'demo' && state.matches.length) {
          if (!confirm('当前为演示数据。\n继续将清空演示数据并切换到「我的数据」（取消则先导出备份）。')) return;
          state.matches = []; state.source = 'user';
          clearRosterState();
        }
        state.matches.push(m);
      }
      state.singleId = m.id;
      closeModal('matchModal');
      finalizeDataChange();
      toast(editing ? '已保存修改' : '已新增对局');
    } catch (err) {
      toast(err && err.message ? err.message : '保存失败，请检查输入', true);
    }
  }

  /* ------------------------------------------------------------ 弹窗 */
  function openModal(id) {
    var el = $('#' + id); if (!el) return;
    el.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeModal(id) {
    var el = $('#' + id); if (!el) return;
    el.classList.add('hidden');
    if (!$$('.modal-backdrop:not(.hidden)').length) document.body.style.overflow = '';
    if (id === 'matchModal') state.editingId = null;
  }

  var MODEL_DOC_HTML = '' +
    '<div class="model-doc">' +
      '<h4>这个工具在算什么</h4>' +
      '<p>ELO LAB 是面向完美世界竞技平台（PWA）CS2 天梯的本地复盘与预测工具。平台没有公开 ELO 公式，所以这里所有结论都来自两件事：你导入的对局数据，以及一套公开写明假设的近似模型。</p>' +
      '<h4>1. 对局规则</h4>' +
      '<p>按天梯 MR12 规则建模：先到 13 分获胜；12:12 判平（不进入加时）。由于平局的存在，双方完全均势时「胜率」并不是 50%：<strong>胜 41.9% / 平 16.1% / 负 41.9%</strong>。界面里的「胜率」均指纯胜率，平局单列；ELO 的预期得分则按 胜=1、平=0.5、负=0 计算。</p>' +
      '<h4>2. 赛前实力模型</h4>' +
      '<p>把五个维度分别转成 logit 后相加，再通过 sigmoid 得到预期得分 ES，最后按 12:12 判平规则换算成胜 / 平 / 负：</p>' +
      '<div class="formula">logit = (我方 ELO − 对手 ELO) / 173.7<br>+ 1.8 × (阵容平均 Rating 差) + 0.006 × (阵容平均 ADR 差)<br>+ 0.7 × (我方近 5 局 Rating − 1) + 0.35 × (近期胜负势头)<br>+ 0.65 × (我方经济指数 − 对手经济指数)<br>+ 0.8 × (地图历史胜率 − 0.5) × n / (n + 4)</div>' +
      '<p>其中经济指数综合手枪局胜率（35%）、ECO 翻盘率（25%）、强起胜率（20%）和平均装备价值（20%）。「近期状态」只用本局之前的历史，避免未来数据泄漏；「综合胜率」额外包含本局经济表现，用于复盘；「赛前基础胜率」不含本局经济，用于判断是否爆冷。</p>' +
      '<h4>3. 单局归因</h4>' +
      '<p>每个维度对胜率的贡献用 Shapley 值计算：以均势局胜率 41.9% 为基准，各维度贡献的百分点之和严格等于「综合胜率 − 41.9%」。这样能直接看到本局胜率主要由 ELO、阵容、状态、经济还是地图带来。</p>' +
      '<h4>4. ELO 机制回归</h4>' +
      '<p>对全部历史对局做最小二乘回归，反推你账号上的有效参数：</p>' +
      '<div class="formula">ΔELO = b0 + K × (S − E) + β × (Rating Pro − 1) + γ × 连胜场次 + ε</div>' +
      '<p>S 为赛果分（胜 1 / 平 0.5 / 负 0），E 为由双方阵容平均 ELO 算出的预期得分，连胜只计入胜局（最多 3 场）。K 反映胜负与对手强度的影响，β 反映个人表现对加分 / 扣分的修正，γ 反映连胜加成。系数是统计推断，不是官方参数；样本少于 8 场时退回默认值（K=30、β=14、γ=2.5）。</p>' +
      '<h4>5. 实时胜率（选手级）</h4>' +
      '<p>实时页上方填写双方各 5 名选手的数据：<strong>ELO / 完美战力</strong>（决定赛前基准；自动采集脚本会填入个人主页的完美战力）、<strong>本局 Rating Pro</strong>（默认 1.00）、<strong>ADR</strong> 与 <strong>K / D</strong>（可选）。任一名选手的数据改动都会立即重算胜率。</p>' +
      '<ul>' +
        '<li><strong>赛前基准</strong>：双方各至少 3 个 ELO / 完美战力时，按双方平均 ELO 差计算预期得分（再按 12:12 判平换算）；未填满时沿用历史估算，也可以手动填写。</li>' +
        '<li><strong>选手状态</strong>：单人表现分 = 0.60 × 本局 Rating + 0.25 × ADR 折算 + 0.15 × K/D 折算（缺项自动回退到 Rating）；队伍状态指数 = 0.65 × 全队平均 + 0.35 × 队内前二平均（体现「大腿」效应）；状态差 × 0.8（封顶 ±0.5）作为回合 logit 修正。</li>' +
        '<li><strong>比分与回合</strong>：由赛前基准反推每回合基础胜率 p0，再按已打回合做贝叶斯收缩：<code>p = (18·p0 + 我方回合数) / (18 + 已打回合数)</code>。</li>' +
        '<li><strong>其他修正与结算</strong>：叠加经济差、当前阵营、近 5 回合势头的 logit 修正；最后用动态规划计算「先到 13 分且 12:12 判平」下的胜 / 平 / 负概率，并给出下一回合的胜负价值。</li>' +
      '</ul>' +
      '<h4>6. 下一局预测</h4>' +
      '<p>基于历史对手分差分布、近 8 局 Rating 波动与回归系数，做 4000 次蒙特卡洛模拟，输出胜 / 平 / 负概率、最可能比分、ELO 变化的期望与 90% 区间。</p>' +
      '<h4>数据来源与局限</h4>' +
      '<ul>' +
        '<li>不接入平台客户端、不读取游戏内存、不调用未公开接口；数据来自你手动录入或导入的 JSON / CSV。</li>' +
        '<li>演示数据为可复现的模拟数据，仅用于展示分析流程，不代表任何真实账号。</li>' +
        '<li>对手近期状态、地图池、选手明细缺失时，模型会退化并明确标注「按中性处理」。</li>' +
        '<li>模型权重是基于 CS2 常识与平台可见字段设定的先验，并非完美世界官方公式；样本越多，回归与预测越贴近你的真实体验。</li>' +
      '</ul>' +
      '<div class="warn-box">这是非官方分析工具，与完美世界竞技平台无关联。请遵守平台用户协议，不要将本工具用于任何自动化、外挂或干扰对局公平性的用途。</div>' +
    '</div>';

  /* ------------------------------------------------------------ 事件绑定 */
  function bindGlobalEvents() {
    $$('.nav-item').forEach(function (btn) {
      btn.addEventListener('click', function () { go(btn.dataset.page); });
    });
    $('#btnModelInfo').addEventListener('click', function () { openModal('modelModal'); });
    $$('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { closeModal(btn.dataset.close); });
    });
    $$('.modal-backdrop').forEach(function (bd) {
      bd.addEventListener('mousedown', function (e) { if (e.target === bd) closeModal(bd.id); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        $$('.modal-backdrop:not(.hidden)').forEach(function (bd) { closeModal(bd.id); });
      }
    });
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-empty-action]');
      if (!btn) return;
      var act = btn.dataset.emptyAction;
      if (act === 'load-demo') loadDemo();
      else if (act === 'goto-data') go('data');
      else if (act === 'add') openMatchForm(null);
    });
    window.addEventListener('scroll', closeTip, true);
    window.addEventListener('resize', closeTip);

    /* 单局页 */
    var singleEl = $('#page-single');
    singleEl.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'singleSelect') { state.singleId = e.target.value; renderSingle(); }
    });
    singleEl.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-nav-match]');
      if (!btn) return;
      var sorted = sortedMatches();
      var idx = -1;
      for (var i = 0; i < sorted.length; i++) if (sorted[i].id === state.singleId) { idx = i; break; }
      var ni = clamp(idx + Number(btn.dataset.navMatch), 0, sorted.length - 1);
      if (ni !== idx) { state.singleId = sorted[ni].id; renderSingle(); }
    });

    /* 全局页 */
    var globalEl = $('#page-global');
    globalEl.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-goto-match]');
      if (chip) { state.singleId = chip.dataset.gotoMatch; go('single'); return; }
      if (e.target.closest('#btnPredict')) { doPredict(false); return; }
      if (e.target.closest('#btnPredictReset')) { doPredict(true); return; }
    });
    globalEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && (e.target.id === 'predOpp' || e.target.id === 'predRating')) { e.preventDefault(); doPredict(false); }
    });

    /* 数据页 */
    var dataEl = $('#page-data');
    dataEl.addEventListener('click', onDataClick);
    dataEl.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'fileImport') {
        var f = e.target.files && e.target.files[0];
        if (f) handleImportFile(f, e.target);
      }
    });

    /* 表单 */
    $('#matchFormBody').addEventListener('input', function (e) {
      if (e.target && (e.target.id === 'fScoreUs' || e.target.id === 'fScoreThem' || e.target.id === 'fEloBefore' || e.target.id === 'fEloAfter')) updateFormPreviews();
    });
    $('#matchFormSubmit').addEventListener('click', submitMatchForm);
  }

  function onDataClick(e) {
    var actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      var act = actionBtn.dataset.action;
      if (act === 'import-json') { pendingImportType = 'json'; var fi = $('#fileImport'); if (fi) fi.click(); }
      else if (act === 'import-csv') { pendingImportType = 'csv'; var fi2 = $('#fileImport'); if (fi2) fi2.click(); }
      else if (act === 'export-json') exportJSON();
      else if (act === 'export-csv') exportCSV();
      else if (act === 'template-csv') downloadTemplate();
      else if (act === 'load-demo') loadDemo();
      else if (act === 'clear') clearAll();
      else if (act === 'add') openMatchForm(null);
      return;
    }
    var actBtn = e.target.closest('[data-act]');
    if (actBtn) {
      var id = actBtn.dataset.id, a = actBtn.dataset.act;
      if (a === 'view') { state.singleId = id; go('single'); }
      else if (a === 'edit') openMatchForm(id);
      else if (a === 'del') deleteMatch(id);
    }
  }

  function doPredict(reset) {
    if (reset) { state.nextOpts = {}; renderGlobal(); return; }
    var opp = numOrNull($('#predOpp').value), rt = numOrNull($('#predRating').value);
    if (opp == null || opp < 100 || opp > 5000) { toast('请输入合理的对手 ELO（100–5000）', true); return; }
    if (rt == null || rt < 0.2 || rt > 3) { toast('请输入合理的 Rating（0.2–3.0）', true); return; }
    state.nextOpts = { oppElo: Math.round(opp), nextRating: rt };
    renderGlobal();
  }

  /* ------------------------------------------------------------ 启动 */
  function init() {
    loadState();
    refreshAutoPrior();
    state.singleId = state.matches.length ? sortedMatches()[state.matches.length - 1].id : null;
    $('#modelModalBody').innerHTML = MODEL_DOC_HTML;
    bindGlobalEvents();
    initLive();
    var hasHashRoster = importRosterFromHash(true);
    syncLiveInputs();
    renderTopbar();
    renderSideData();
    if (hasHashRoster) {
      try { history.replaceState(null, '', location.href.split('#')[0]); } catch (err) { /* file:// 下个别浏览器不允许 */ }
      go('live');
    } else {
      go('single');
    }
    renderLiveResults();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
