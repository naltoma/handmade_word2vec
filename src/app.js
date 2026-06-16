(function () {
  "use strict";

  // 問題集データ（ビルド時にインライン化される）
  var PROBLEMS = JSON.parse(document.getElementById("problems-data").textContent);

  // ===== 状態 =====
  var cur = null;            // 現在の問題
  var placements = {};       // id -> {x,y}（アンカー含む。0..1, y上向き）
  var remaining = 0;         // 残りチェック回数
  var history = [];          // [{n,total,score1,score2,placements,ts}]
  var st = {
    selTray: null,           // トレイで選択中の単語id
    dragId: null,            // ドラッグ中の単語id
    moved: false,
    downPt: null,
    locked: false,           // 編集ロック（プレビュー/アニメ/答え合わせ表示中）
    preview: false,
    backup: null,
    lastResult: null,        // 直近の採点結果
    aligned: null,           // 答え合わせ用の整合後座標 id->{x,y}
    overlay: false,          // 答え合わせ表示中か
    showAxis: false,         // 軸ヒントを表示中か（答え合わせ時のみ）
    animating: false         // アニメーション再生中か
  };

  // ===== DOM =====
  var $ = function (s) { return document.querySelector(s); };
  var svg = $("#plane");
  var trayEl = $("#tray");
  var hintEl = $("#hint");
  var checksEl = $("#checks");
  var introEl = $("#intro");
  var checkBtn = $("#checkBtn");
  var clearBtn = $("#clearBtn");
  var evalEl = $("#eval");
  var historyEl = $("#history");
  var bannerEl = $("#banner");
  var acbarEl = $("#acbar");
  var axisnoteEl = $("#axisnote");
  var selEl = $("#problemSel");
  var dotEls = {};           // id -> <g>

  // ===== ユーティリティ =====
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function dist(a, b) { var dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }
  function median(arr) {
    if (!arr.length) return 0;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function toast(msg) {
    var t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove("show"); }, 1800);
  }
  function svgPt(evt) {
    var pt = svg.createSVGPoint();
    pt.x = evt.clientX; pt.y = evt.clientY;
    var p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: clamp01(p.x / 100), y: clamp01(1 - p.y / 100) };
  }
  function sx(x) { return x * 100; }
  function sy(y) { return (1 - y) * 100; }

  function isAnchor(w) { return w.anchor != null; }
  function nonAnchorWords() { return cur.words.filter(function (w) { return !isAnchor(w); }); }
  function unplaced() { return nonAnchorWords().filter(function (w) { return !placements[w.id]; }); }
  function allPlaced() { return unplaced().length === 0; }

  // ===== 保存（sessionStorage：タブを閉じると消える一時保存）=====
  function storeKey() { return "w2v::" + cur.id; }
  function save() {
    try { sessionStorage.setItem(storeKey(), JSON.stringify({ remaining: remaining, history: history })); }
    catch (e) { /* 利用不可環境ではメモリのみ */ }
  }
  function load() {
    var data = null;
    try { data = JSON.parse(sessionStorage.getItem(storeKey())); } catch (e) {}
    if (data && typeof data.remaining === "number") { remaining = data.remaining; history = data.history || []; }
    else { remaining = cur.maxChecks || 3; history = []; }
  }

  // ===== 問題初期化 =====
  function initProblem(pid, presetPlacements) {
    cur = PROBLEMS.filter(function (p) { return p.id === pid; })[0] || PROBLEMS[0];
    placements = {};
    cur.words.forEach(function (w) { if (isAnchor(w)) placements[w.id] = { x: w.anchor.x, y: w.anchor.y }; });
    if (presetPlacements) {
      Object.keys(presetPlacements).forEach(function (id) { placements[id] = clone(presetPlacements[id]); });
    }
    load();
    st.selTray = null; st.locked = false; st.preview = false; st.backup = null;
    st.lastResult = null; st.aligned = null; st.overlay = false; st.showAxis = false; st.animating = false;
    evalEl.classList.add("hidden");
    bannerEl.classList.add("hidden");
    introEl.textContent = cur.intro || "";
    renderAll();
  }

  // ===== 描画 =====
  function renderAll() { renderPlane(); renderTray(); renderChecks(); renderHistory(); renderHint(); renderControls(); }

  function renderPlane() {
    dotEls = {};
    var ns = "http://www.w3.org/2000/svg";
    svg.innerHTML = "";
    for (var i = 1; i < 4; i++) {
      [["x", i * 25], ["y", i * 25]].forEach(function (g) {
        var ln = document.createElementNS(ns, "line");
        if (g[0] === "x") { ln.setAttribute("x1", g[1]); ln.setAttribute("x2", g[1]); ln.setAttribute("y1", 0); ln.setAttribute("y2", 100); }
        else { ln.setAttribute("x1", 0); ln.setAttribute("x2", 100); ln.setAttribute("y1", g[1]); ln.setAttribute("y2", g[1]); }
        ln.setAttribute("class", "grid"); svg.appendChild(ln);
      });
    }
    // 軸ラベルは「答え合わせ」表示中のみ
    if (st.showAxis && cur.axisHint) {
      if (cur.axisHint.x) {
        var xl = document.createElementNS(ns, "text");
        xl.setAttribute("class", "axislabel"); xl.setAttribute("x", 50); xl.setAttribute("y", 98);
        xl.setAttribute("text-anchor", "middle"); xl.textContent = cur.axisHint.x;
        svg.appendChild(xl);
      }
      if (cur.axisHint.y) {
        var yl = document.createElementNS(ns, "text");
        yl.setAttribute("class", "axislabel"); yl.setAttribute("x", 3.4); yl.setAttribute("y", 50);
        yl.setAttribute("text-anchor", "middle"); yl.setAttribute("transform", "rotate(-90 3.4 50)");
        yl.textContent = cur.axisHint.y; svg.appendChild(yl);
      }
    }
    cur.words.forEach(function (w) {
      var p = placements[w.id]; if (!p) return;
      var g = document.createElementNS(ns, "g");
      var kind = isAnchor(w) ? "anchor" : "user";
      g.setAttribute("class", "dot " + kind + (st.selTray === w.id ? " sel" : ""));
      g.setAttribute("transform", "translate(" + sx(p.x) + "," + sy(p.y) + ")");
      g.dataset.id = w.id; g.dataset.kind = kind;
      var c = document.createElementNS(ns, "circle");
      c.setAttribute("r", 3.4);
      if (w.color) {
        c.style.fill = w.color;
        if (isAnchor(w)) { c.style.stroke = "#1f2a44"; c.style.strokeWidth = "1"; c.style.strokeDasharray = "2 1.4"; }
      }
      g.appendChild(c);
      var t = document.createElementNS(ns, "text");
      t.setAttribute("class", "lab"); t.setAttribute("x", 0); t.setAttribute("y", 7.4);
      t.setAttribute("text-anchor", "middle"); t.textContent = w.label; g.appendChild(t);
      svg.appendChild(g); dotEls[w.id] = g;
    });
  }

  function renderTray() {
    trayEl.innerHTML = "";
    unplaced().forEach(function (w) {
      var b = document.createElement("button");
      b.className = "chip" + (st.selTray === w.id ? " sel" : "");
      b.textContent = w.label;
      b.onclick = function () {
        if (st.locked) return;
        st.selTray = (st.selTray === w.id) ? null : w.id;
        renderTray(); renderPlane(); renderHint();
      };
      trayEl.appendChild(b);
    });
  }

  function renderChecks() {
    checksEl.innerHTML = "残りチェック: <b>" + remaining + "</b> 回";
    checkBtn.disabled = !(allPlaced() && remaining > 0 && !st.locked);
  }

  function renderHint() {
    if (st.locked) { hintEl.textContent = ""; return; }
    if (st.selTray) {
      var w = cur.words.filter(function (x) { return x.id === st.selTray; })[0];
      hintEl.textContent = "「" + w.label + "」をどこに置く？ 地図をタップしてね";
    } else if (unplaced().length) {
      hintEl.textContent = "下の言葉を選んでから地図をタップして置こう（置いた点はドラッグで微調整できます）";
    } else {
      hintEl.textContent = "全部置けました。「チェック」してみよう";
    }
  }

  function renderHistory() {
    var html = "<h2>これまでのチェック</h2>";
    if (!history.length) {
      html += '<p class="empty">まだチェックしていません。</p>';
    } else {
      html += "<ul>";
      history.forEach(function (h, i) {
        html += '<li class="item" data-i="' + i + '"><span class="n">' + h.n + "回目</span>" +
          '<span class="sc">' + h.total + "点</span></li>";
      });
      html += "</ul>";
      html += '<p class="empty">行をタップすると、その時の配置に戻せます（チェック回数は減りません）。</p>';
    }
    historyEl.innerHTML = html;
    Array.prototype.forEach.call(historyEl.querySelectorAll(".item"), function (li) {
      li.onclick = function () { previewHistory(parseInt(li.dataset.i, 10)); };
    });
  }

  // 答え合わせバー＆軸ノート（チェック上限に達したら表示）
  function renderControls() {
    if (remaining <= 0 && history.length > 0) {
      acbarEl.classList.remove("hidden");
      acbarEl.innerHTML = '<button class="btn primary" id="acBtn">' +
        (st.overlay ? "自分の配置に戻す" : "答え合わせ") + "</button>";
      $("#acBtn").onclick = toggleAnswer;
    } else {
      acbarEl.classList.add("hidden"); acbarEl.innerHTML = "";
    }
    if (st.showAxis && cur.axisHint) {
      var parts = [];
      if (cur.axisHint.x) parts.push("横: <b>" + cur.axisHint.x + "</b>");
      if (cur.axisHint.y) parts.push("縦: <b>" + cur.axisHint.y + "</b>");
      axisnoteEl.innerHTML = "お手本はこんな軸で並べているよ ―― " + parts.join(" ／ ");
      axisnoteEl.classList.remove("hidden");
    } else {
      axisnoteEl.classList.add("hidden");
    }
  }

  // ===== 配置操作 =====
  function setPlacement(id, x, y) { placements[id] = { x: x, y: y }; }

  svg.addEventListener("pointerdown", function (e) {
    if (st.locked) return;
    st.downPt = svgPt(e); st.moved = false;
    var g = e.target.closest ? e.target.closest("[data-id]") : null;
    if (g && g.dataset.kind === "user") {
      st.dragId = g.dataset.id;
      try { svg.setPointerCapture(e.pointerId); } catch (er) {}
    } else { st.dragId = null; }
  });
  svg.addEventListener("pointermove", function (e) {
    if (st.locked || !st.dragId) return;
    var p = svgPt(e);
    if (st.downPt && dist(p, st.downPt) > 0.015) st.moved = true;
    setPlacement(st.dragId, p.x, p.y);
    var g = dotEls[st.dragId];
    if (g) g.setAttribute("transform", "translate(" + sx(p.x) + "," + sy(p.y) + ")");
  });
  svg.addEventListener("pointerup", function (e) {
    if (st.locked) return;
    if (st.dragId) { st.dragId = null; renderChecks(); renderHint(); return; }
    if (st.moved) return;
    if (st.selTray) {
      var p = svgPt(e);
      setPlacement(st.selTray, p.x, p.y);
      st.selTray = null;
      renderAll();
    }
  });

  clearBtn.onclick = function () {
    if (st.locked) return;
    nonAnchorWords().forEach(function (w) { delete placements[w.id]; });
    st.selTray = null; evalEl.classList.add("hidden");
    st.aligned = null; st.overlay = false; st.showAxis = false;
    renderAll();
  };

  // ===== 採点 =====
  function procrustes(P, R) {
    var n = P.length, mp = { x: 0, y: 0 }, mr = { x: 0, y: 0 }, i;
    for (i = 0; i < n; i++) { mp.x += P[i].x; mp.y += P[i].y; mr.x += R[i].x; mr.y += R[i].y; }
    mp.x /= n; mp.y /= n; mr.x /= n; mr.y /= n;
    var Pc = [], Rc = [], normP = 0, normR = 0;
    for (i = 0; i < n; i++) {
      var px = P[i].x - mp.x, py = P[i].y - mp.y, rx = R[i].x - mr.x, ry = R[i].y - mr.y;
      Pc.push({ x: px, y: py }); Rc.push({ x: rx, y: ry });
      normP += px * px + py * py; normR += rx * rx + ry * ry;
    }
    normP = Math.sqrt(normP); normR = Math.sqrt(normR);
    if (normP < 1e-9 || normR < 1e-9) return { score: 0, aligned: [] };
    var h00 = 0, h01 = 0, h10 = 0, h11 = 0;
    for (i = 0; i < n; i++) {
      h00 += Pc[i].x * Rc[i].x; h01 += Pc[i].x * Rc[i].y;
      h10 += Pc[i].y * Rc[i].x; h11 += Pc[i].y * Rc[i].y;
    }
    var rotTrace = Math.hypot(h00 + h11, h10 - h01);
    var refTrace = Math.hypot(h00 - h11, h10 + h01);
    var maxTrace, theta, Q;
    if (rotTrace >= refTrace) {
      maxTrace = rotTrace; theta = Math.atan2(h10 - h01, h00 + h11);
      Q = [Math.cos(theta), -Math.sin(theta), Math.sin(theta), Math.cos(theta)];
    } else {
      maxTrace = refTrace; theta = Math.atan2(h10 + h01, h00 - h11);
      Q = [Math.cos(theta), Math.sin(theta), Math.sin(theta), -Math.cos(theta)];
    }
    var sim = maxTrace / (normP * normR);
    sim = sim < 0 ? 0 : sim > 1 ? 1 : sim;
    var scale = maxTrace / (normP * normP);
    var aligned = [];
    for (i = 0; i < n; i++) {
      var vx = Pc[i].x, vy = Pc[i].y;
      aligned.push({ x: mr.x + scale * (vx * Q[0] + vy * Q[2]), y: mr.y + scale * (vx * Q[1] + vy * Q[3]) });
    }
    return { score: Math.round(100 * sim), aligned: aligned };
  }

  function ruleScore(pairs) {
    if (!pairs || !pairs.length) return { score: 100, ok: 0, total: 0 };
    var ids = cur.words.map(function (w) { return w.id; });
    var dists = [];
    for (var a = 0; a < ids.length; a++) for (var b = a + 1; b < ids.length; b++) {
      dists.push(dist(placements[ids[a]], placements[ids[b]]));
    }
    var m = median(dists), ok = 0;
    pairs.forEach(function (pr) {
      var d = dist(placements[pr.a], placements[pr.b]);
      if (pr.relation === "near" && d <= m) ok++;
      else if (pr.relation === "far" && d > m) ok++;
    });
    return { score: Math.round(100 * ok / pairs.length), ok: ok, total: pairs.length };
  }

  function computeScore() {
    var P = [], R = [];
    cur.words.forEach(function (w) { P.push(placements[w.id]); R.push(w.ref); });
    var pr = procrustes(P, R);
    var rs = ruleScore(cur.pairs);
    var w = cur.weights || { ref: 0.7, rule: 0.3 };
    var total = Math.round(w.ref * pr.score + w.rule * rs.score);
    var alignedMap = {};
    cur.words.forEach(function (word, i) { alignedMap[word.id] = pr.aligned[i]; });
    return { score1: pr.score, score2: rs.score, total: total, rule: rs, aligned: alignedMap };
  }

  // ===== チェック =====
  checkBtn.onclick = function () {
    if (checkBtn.disabled) return;
    var res = computeScore();
    remaining = Math.max(0, remaining - 1);
    history.push({
      n: history.length + 1, total: res.total, score1: res.score1, score2: res.score2,
      placements: clone(placements), ts: Date.now()
    });
    st.lastResult = res; st.aligned = res.aligned; st.overlay = false;
    save();
    renderChecks(); renderHistory(); renderControls();
    showEval(res);
    evalEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  function comment(r) {
    var c = { cls: "ok", txt: "" };
    if (r.total >= 90) c.txt = "素晴らしい！ほぼお手本どおりに置けたね。";
    else if (r.total >= 70) { c.cls = "mid"; c.txt = "いい感じ！あと少しで満点だよ。"; }
    else { c.cls = "low"; c.txt = "もう一度チャレンジしてみよう。"; }
    if (r.score1 >= 80 && r.score2 < 60) { c.cls = "mid"; c.txt = "全体の形はバッチリ！「近い／遠い」のペアをもう少し意識してみよう。"; }
    else if (r.score2 >= 80 && r.score1 < 60) { c.cls = "mid"; c.txt = "ルールはOK！全体の形をお手本に近づけるともっと良くなるよ。"; }
    return c;
  }

  function showEval(r) {
    var c = comment(r);
    var more = remaining > 0
      ? '<p class="explain">残り ' + remaining + ' 回チェックできます。配置を直してもう一度試そう。</p>'
      : '<p class="explain">チェックは終わりました。上の「答え合わせ」でお手本と重ねて見てみよう。</p>';
    evalEl.innerHTML =
      '<h2>結果</h2>' +
      '<div class="score-big">' + r.total + '<small> 点</small></div>' +
      '<div class="bars">' +
        bar("お手本との形の一致 (score1)", r.score1) +
        '<p class="explain">お手本の「言葉の地図」とどれだけ同じ形に置けたか。地図は回したり大きさを変えてもOK ―― 大事なのは言葉どうしの位置関係です。</p>' +
        bar("近い・遠いのルール (score2)", r.score2) +
        '<p class="explain">「近いはず」のペアは近くに、「遠いはず」のペアは遠くに置けたかの達成率（' + r.rule.ok + "/" + r.rule.total + "）。</p>" +
      '</div>' +
      '<p class="comment ' + c.cls + '">' + c.txt + '</p>' +
      more;
    evalEl.classList.remove("hidden");
    setTimeout(function () {
      Array.prototype.forEach.call(evalEl.querySelectorAll(".scorebar > span"), function (s) { s.style.width = s.dataset.w + "%"; });
    }, 30);
  }
  function bar(label, val) {
    return '<div class="barrow"><div class="lbl"><span>' + label + '</span><span>' + val + '点</span></div>' +
      '<div class="scorebar"><span data-w="' + val + '" style="width:0%"></span></div></div>';
  }

  // ===== 答え合わせアニメーション =====
  function animate(from, to, done) {
    var dur = 850, t0 = performance.now();
    function step(now) {
      var k = Math.min(1, (now - t0) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      cur.words.forEach(function (w) {
        var a = from[w.id], b = to[w.id], g = dotEls[w.id];
        if (!a || !b || !g) return;
        var x = a.x + (b.x - a.x) * e, y = a.y + (b.y - a.y) * e;
        g.setAttribute("transform", "translate(" + sx(x) + "," + sy(y) + ")");
      });
      if (k < 1) requestAnimationFrame(step); else if (done) done();
    }
    requestAnimationFrame(step);
  }

  function toggleAnswer() {
    if (st.animating) return;
    if (st.overlay) {
      st.animating = true;
      animate(st.aligned, placements, function () {
        st.overlay = false; st.showAxis = false; st.locked = false; st.animating = false;
        renderPlane(); renderControls(); renderHint();
      });
      return;
    }
    if (!allPlaced()) { toast("全部置いてから答え合わせしてね"); return; }
    // 答え＝各語のお手本(ref)位置。固定アンカーはref=現在位置なので動かない。
    st.aligned = {};
    cur.words.forEach(function (w) { st.aligned[w.id] = { x: w.ref.x, y: w.ref.y }; });
    st.animating = true; st.locked = true;
    svg.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(function () {
      st.showAxis = true;
      renderPlane();     // 軸ラベルを表示した状態で再描画
      renderControls();  // 軸ノート表示＋ボタン文言
      renderHint();
      animate(placements, st.aligned, function () {
        st.overlay = true; st.locked = true; st.animating = false;
        renderControls();
        toast("お手本に重ねたよ。形が合っていればピッタリ重なる！");
      });
    }, 420);
  }

  // ===== 履歴：プレビュー＆巻き戻し =====
  function previewHistory(i) {
    if (st.locked && !st.preview) {
      if (st.overlay) toast("先に「自分の配置に戻す」を押してね");
      return;
    }
    var h = history[i];
    if (!st.preview) st.backup = clone(placements);
    placements = clone(h.placements);
    cur.words.forEach(function (w) { if (isAnchor(w)) placements[w.id] = { x: w.anchor.x, y: w.anchor.y }; });
    st.preview = true; st.locked = true; st.selTray = null;
    st.aligned = null; st.overlay = false; st.showAxis = false;
    evalEl.classList.add("hidden");
    renderPlane(); renderTray(); renderHint(); renderChecks(); renderControls();
    bannerEl.innerHTML =
      '<span>' + h.n + '回目（' + h.total + '点）の配置を表示中</span>' +
      '<button id="bKeep" style="background:#3f6fe6;color:#fff">この配置で続ける</button>' +
      '<button id="bCancel" style="background:#eef2fc;color:#1f2a44">元に戻す</button>';
    bannerEl.classList.remove("hidden");
    $("#bKeep").onclick = function () {
      st.preview = false; st.locked = false; st.backup = null;
      bannerEl.classList.add("hidden"); renderAll();
      toast("この配置から続けられます（チェック回数はそのまま）");
    };
    $("#bCancel").onclick = function () {
      placements = st.backup || placements; st.backup = null;
      st.preview = false; st.locked = false;
      bannerEl.classList.add("hidden"); renderAll();
    };
  }

  // ===== 問題切替 =====
  function buildSelect() {
    selEl.innerHTML = "";
    PROBLEMS.forEach(function (p) {
      var o = document.createElement("option");
      o.value = p.id;
      o.textContent = ["", "★", "★★", "★★★"][p.difficulty || 1] + " " + p.title;
      selEl.appendChild(o);
    });
    selEl.onchange = function () { location.hash = ""; initProblem(selEl.value); };
  }

  // ===== 起動 =====
  buildSelect();
  initProblem(PROBLEMS[0].id);

})();
