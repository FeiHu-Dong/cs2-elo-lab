/* =========================================================================
 * ELO LAB · 演示数据生成器
 * 说明：演示数据是根据完美世界竞技平台"比赛记录"页的字段结构，
 *      用可复现的随机种子生成的模拟数据，不代表任何真实账号。
 *      其中 ELO 变化按近似公式 Δ = 30·(S−E) + 16·(Rating−1) + 2.5·连胜 + 噪声
 *      生成，用于展示"从数据中反推机制"的完整分析流程。
 * ========================================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.DemoData = factory(root.EloEngine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  var SPECS = [
    { date: '2026-12-14T21:12', map: 'Inferno', party: '单排', scoreUs: 10, scoreThem: 13, k: 19, d: 18, a: 4, adr: 82, rws: 8.4, rating: 1.12, we: 10.1, oppOffset: 18 },
    { date: '2026-12-15T22:03', map: 'Mirage', party: '单排', scoreUs: 13, scoreThem: 9, k: 22, d: 14, a: 5, adr: 89, rws: 11.2, rating: 1.24, we: 11.4, oppOffset: -22 },
    { date: '2026-12-16T20:41', map: 'Ancient', party: '双排', scoreUs: 8, scoreThem: 13, k: 18, d: 16, a: 3, adr: 86, rws: 7.1, rating: 1.31, we: 10.8, oppOffset: 35 },
    { date: '2026-12-16T21:25', map: 'Nuke', party: '双排', scoreUs: 7, scoreThem: 13, k: 11, d: 17, a: 4, adr: 58, rws: 4.2, rating: 0.82, we: 6.9, oppOffset: -12 },
    { date: '2026-12-17T19:58', map: 'Dust2', party: '单排', scoreUs: 12, scoreThem: 12, k: 20, d: 19, a: 6, adr: 79, rws: 8.8, rating: 1.05, we: 9.2, oppOffset: 5 },
    { date: '2026-12-17T21:07', map: 'Anubis', party: '单排', scoreUs: 11, scoreThem: 13, k: 25, d: 18, a: 3, adr: 101, rws: 10.9, rating: 1.38, we: 11.7, oppOffset: 42 },
    { date: '2026-12-18T20:16', map: 'Mirage', party: '组排', scoreUs: 9, scoreThem: 13, k: 28, d: 18, a: 2, adr: 117, rws: 12.3, rating: 1.63, we: 11.8, oppOffset: 28 },
    { date: '2026-12-18T21:02', map: 'Inferno', party: '组排', scoreUs: 13, scoreThem: 8, k: 21, d: 9, a: 4, adr: 81, rws: 9.0, rating: 1.36, we: 12.5, oppOffset: 10 },
    { date: '2026-12-18T23:28', map: 'Ancient', party: '组排', scoreUs: 13, scoreThem: 4, k: 18, d: 8, a: 7, adr: 93, rws: 14.0, rating: 1.45, we: 12.3, oppOffset: -15 },
    { date: '2026-12-19T00:02', map: 'Nuke', party: '单排', scoreUs: 13, scoreThem: 8, k: 12, d: 13, a: 5, adr: 66, rws: 7.6, rating: 0.95, we: 8.1, oppOffset: -38 },
    { date: '2026-12-19T19:37', map: 'Dust2', party: '单排', scoreUs: 12, scoreThem: 12, k: 11, d: 14, a: 5, adr: 53, rws: 5.2, rating: 0.76, we: 6.4, oppOffset: 8 },
    { date: '2026-12-19T20:14', map: 'Mirage', party: '单排', scoreUs: 6, scoreThem: 13, k: 15, d: 15, a: 8, adr: 84, rws: 5.2, rating: 1.21, we: 8.6, oppOffset: -6 },
    { date: '2026-12-19T20:52', map: 'Anubis', party: '单排', scoreUs: 7, scoreThem: 13, k: 12, d: 15, a: 5, adr: 60, rws: 4.1, rating: 0.88, we: 6.6, oppOffset: 14 },
    { date: '2026-12-19T21:27', map: 'Inferno', party: '双排', scoreUs: 9, scoreThem: 13, k: 26, d: 17, a: 4, adr: 110, rws: 12.3, rating: 1.60, we: 11.8, oppOffset: 22 },
    { date: '2026-12-19T22:01', map: 'Ancient', party: '双排', scoreUs: 13, scoreThem: 4, k: 19, d: 9, a: 6, adr: 96, rws: 15.2, rating: 1.52, we: 12.6, oppOffset: -10 },
    { date: '2026-12-20T11:20', map: 'Nuke', party: '单排', scoreUs: 13, scoreThem: 9, k: 23, d: 13, a: 5, adr: 94, rws: 13.6, rating: 1.40, we: 12.0, oppOffset: 6 },
    { date: '2026-12-20T12:07', map: 'Mirage', party: '单排', scoreUs: 13, scoreThem: 9, k: 24, d: 14, a: 6, adr: 97, rws: 12.9, rating: 1.46, we: 12.4, oppOffset: 12 }
  ];

  var ALLY_NAMES = ['K1ngz', 'M0chi', 'Vortex', 'L1n', 'Nova', 'Zer0', 'Hao', 'X1aoyu', 'Koi', 'Riven', 'Sora', 'T4co', 'Milk', 'Echo', 'B1t', 'Yuki'];
  var ENEMY_NAMES = ['A1mer', 'Bishop', 'Cyrus', 'D3mon', 'Flick', 'Ghost', 'Havoc', 'Ivy', 'Jinx', 'Karma', 'Lumen', 'Mako', 'Nyx', 'Onyx', 'Pulse', 'Quake', 'Raze', 'Sable', 'Talon', 'Umbra', 'Vex', 'Wraith', 'Xeno', 'Zephyr'];

  function generate(opts) {
    opts = opts || {};
    var rng = Engine.makeRng(opts.seed || 532);
    var g = function () { return Engine.gaussFrom(rng); };
    var clamp = Engine.clamp;
    var matches = [];
    var currentElo = opts.startElo != null ? opts.startElo : 1200;
    var streak = 0;

    function sampleNames(pool, count, mustInclude) {
      var arr = pool.slice();
      var out = (mustInclude || []).slice();
      for (var i = 0; i < arr.length; i++) { // 洗牌
        var j = Math.floor(rng() * (i + 1));
        var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
      for (var k = 0; k < arr.length && out.length < count; k++) {
        if (out.indexOf(arr[k]) === -1) out.push(arr[k]);
      }
      return out.slice(0, count);
    }

    function makeEcon(won, draw, margin) {
      var pistolWon = clamp(Math.round(1 + (won ? 0.55 : draw ? 0 : -0.45) + g() * 0.55), 0, 2);
      var ecoRounds = 2 + Math.floor(rng() * 3);
      var ecoP = clamp(0.20 + (won ? 0.12 : -0.04) + g() * 0.09, 0.03, 0.6);
      var ecoWins = 0;
      for (var i = 0; i < ecoRounds; i++) if (rng() < ecoP) ecoWins++;
      var forceRounds = 2 + Math.floor(rng() * 3);
      var forceP = clamp(0.33 + (won ? 0.10 : -0.03) + g() * 0.1, 0.08, 0.7);
      var forceWins = 0;
      for (var j = 0; j < forceRounds; j++) if (rng() < forceP) forceWins++;
      var equip = Math.round((4000 + (won ? 170 : draw ? 0 : -150) + margin * 7 + g() * 170) / 50) * 50;
      return { pistolWon: pistolWon, pistolTotal: 2, ecoWins: ecoWins, ecoRounds: ecoRounds, forceWins: forceWins, forceRounds: forceRounds, avgEquip: clamp(equip, 2900, 5100) };
    }

    for (var i = 0; i < SPECS.length; i++) {
      var s = SPECS[i];
      var ctx = Engine.contextBefore(matches, i);
      var result = Engine.resultFromScore(s.scoreUs, s.scoreThem);
      var won = result === 'W', draw = result === 'D';

      var mainBaseRating = ctx.seasonAvgRating != null ? ctx.seasonAvgRating : 1.08;
      var mainBaseAdr = ctx.seasonAvgAdr != null ? ctx.seasonAvgAdr : 77;
      var friendNames = s.party === '组排' ? ['K1ngz', 'M0chi'] : s.party === '双排' ? ['K1ngz'] : [];
      var mateNames = sampleNames(ALLY_NAMES, 4, friendNames);
      var usPlayers = [{ name: 'Aether', elo: currentElo, rating: Engine.round(mainBaseRating, 2), adr: Math.round(mainBaseAdr), me: true }];
      mateNames.forEach(function (name) {
        var isFriend = friendNames.indexOf(name) !== -1;
        var elo = Math.round(currentElo - 6 + g() * 52);
        var rating = clamp(1.04 + (isFriend ? 0.02 : 0) + g() * 0.085, 0.82, 1.32);
        var adr = clamp(74 + (rating - 1.03) * 55 + g() * 4, 45, 122);
        usPlayers.push({ name: name, elo: elo, rating: Engine.round(rating, 2), adr: Math.round(adr) });
      });

      var themNames = sampleNames(ENEMY_NAMES, 5, []);
      var oppRatingCenter = clamp(1.0 + s.oppOffset / 450 + g() * 0.05, 0.86, 1.3);
      var themPlayers = themNames.map(function (name) {
        var elo = Math.round(currentElo + s.oppOffset + g() * 52);
        var rating = clamp(oppRatingCenter + g() * 0.075, 0.8, 1.35);
        var adr = clamp(73 + (rating - 1.0) * 55 + g() * 4, 45, 125);
        return { name: name, elo: elo, rating: Engine.round(rating, 2), adr: Math.round(adr) };
      });

      var usAvg = Engine.teamAverages({ players: usPlayers });
      var themAvg = Engine.teamAverages({ players: themPlayers });
      var E = 1 / (1 + Math.pow(10, -(usAvg.elo - themAvg.elo) / 400));
      var S = won ? 1 : draw ? 0.5 : 0;
      var streakUnits = won ? Math.min(3, streak) : 0;
      var delta = draw ? 0 : Math.round(30 * (S - E) + 16 * (s.rating - 1) + 2.5 * streakUnits + g() * 1.8);
      var eloBefore = currentElo;
      var eloAfter = eloBefore + delta;

      var margin = s.scoreUs - s.scoreThem;
      var match = {
        id: 'demo-' + (i + 1 < 10 ? '0' : '') + (i + 1),
        date: s.date, map: s.map, mode: '天梯绿色对局', party: s.party,
        result: result, scoreUs: s.scoreUs, scoreThem: s.scoreThem,
        kills: s.k, deaths: s.d, assists: s.a,
        adr: s.adr, rws: s.rws, rating: s.rating, we: s.we,
        eloBefore: eloBefore, eloAfter: eloAfter,
        us: { players: usPlayers, econ: makeEcon(won, draw, margin) },
        them: { players: themPlayers, econ: makeEcon(!won && !draw, draw, -margin) }
      };
      matches.push(match);
      currentElo = eloAfter;
      streak = won ? streak + 1 : 0;
    }
    return matches;
  }

  return { generate: generate, SPECS: SPECS };
});
