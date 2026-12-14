/* LangNLGE — Tulip & Pretzel: The Golden Route
   Front-end app: Passport Home, Study Carriage, Quiz Platform, Collection Album, Admin Lounge. */
(() => {
  "use strict";

  const LANGS = { nl: window.LANG_NL, de: window.LANG_DE };
  const SETS_PER_LANG = 50;
  const Q_PER_SET = 3;
  const STAMPS_PER_PACK = 5;
  const TIERS = [
    { id: "bronze", name: "Bronze Explorer", packs: [1, 2] },
    { id: "silver", name: "Silver Traveller", packs: [3, 4] },
    { id: "gold", name: "Gold Pathfinder", packs: [5, 6] },
    { id: "heritage", name: "Platinum Heritage", packs: [7, 8] },
    { id: "iconic", name: "Iconic Legend", packs: [9, 10] },
  ];
  const STATIONS = ["Amsterdam", "Utrecht", "Arnhem", "Cologne", "Frankfurt", "Leipzig", "Berlin", "Nuremberg", "Munich"];

  const S = {
    user: null,
    progress: null,
    view: "home",
    lang: "nl",
    study: null, // { pack, idx, flipped }
    quiz: null, // { set, qs, i, answers, picked }
    albumLang: "nl",
    albumTier: "all",
    adminFilter: "pending",
    adminUsers: null,
    authTab: "signin",
  };

  const $app = document.getElementById("app");
  const $modal = document.getElementById("modal");
  const $toast = document.getElementById("toast");

  // ---------- helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => $toast.classList.remove("show"), 2600);
  }
  function openModal(html) {
    $modal.innerHTML = `<div class="sheet">${html}</div>`;
    $modal.classList.remove("hidden");
  }
  function closeModal() {
    $modal.classList.add("hidden");
    $modal.innerHTML = "";
  }
  $modal.addEventListener("click", (e) => { if (e.target === $modal) closeModal(); });

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || "GET",
      headers: opts.body ? { "content-type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
    let data = {};
    try { data = await res.json(); } catch {}
    return { ok: res.ok, status: res.status, data };
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedOf(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function shuffle(arr, rnd) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  function speak(text, lang) {
    if (!("speechSynthesis" in window)) { toast("Audio isn't supported on this browser."); return; }
    const clean = String(text).replace(/\s*\(.*?\)\s*/g, " ").replace(/\.\.\./g, "").replace(/\s\/\s/g, ", ").trim();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = LANGS[lang].speech;
    u.rate = 0.85;
    const v = speechSynthesis.getVoices().find((x) => x.lang && x.lang.toLowerCase().startsWith(lang));
    if (v) u.voice = v;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  // ---------- progress ----------
  function blankLang() { return { perfect: [], tried: [], known: {}, attempts: 0, opened: 0 }; }
  function normaliseProgress(p) {
    p = p && typeof p === "object" ? p : {};
    for (const l of ["nl", "de"]) {
      p[l] = Object.assign(blankLang(), p[l] || {});
      if (!Array.isArray(p[l].perfect)) p[l].perfect = [];
      if (!Array.isArray(p[l].tried)) p[l].tried = [];
      if (typeof p[l].known !== "object" || !p[l].known) p[l].known = {};
    }
    p.streak = p.streak || { last: null, count: 0 };
    return p;
  }
  let saveTimer = null;
  function save() {
    try { localStorage.setItem("lg_progress_" + S.user.id, JSON.stringify(S.progress)); } catch {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const r = await api("/api/progress", { method: "PUT", body: S.progress });
      if (!r.ok && r.status === 401) { toast("Session ended — please sign in again."); boot(); }
    }, 600);
  }
  function touchStreak() {
    const t = todayStr();
    const st = S.progress.streak;
    if (st.last === t) return;
    const y = new Date(); y.setDate(y.getDate() - 1);
    st.count = st.last === todayStr(y) ? st.count + 1 : 1;
    st.last = t;
  }
  function currentStreak() {
    const st = S.progress.streak;
    if (!st.last) return 0;
    const y = new Date(); y.setDate(y.getDate() - 1);
    return st.last === todayStr() || st.last === todayStr(y) ? st.count : 0;
  }
  function allowedLangs() {
    const t = S.user.role === "admin" ? "both" : S.user.track;
    return t === "both" ? ["nl", "de"] : [t];
  }
  const stamps = (l) => S.progress[l].perfect.length;
  const unlockedPacks = (l) => Math.min(10, Math.floor(stamps(l) / STAMPS_PER_PACK));
  const packKnown = (l, p) => Object.keys(S.progress[l].known).filter((k) => k.startsWith(p + "-")).length;
  const packComplete = (l, p) => packKnown(l, p) >= 20;
  const nextSet = (l) => { for (let s = 0; s < SETS_PER_LANG; s++) if (!S.progress[l].perfect.includes(s)) return s; return null; };

  // ---------- quiz generation ----------
  function buildSet(l, s) {
    const L = LANGS[l];
    const p = Math.floor(s / 5), sub = s % 5;
    const cards = L.packs[p].cards;
    const perm = shuffle([...Array(20).keys()], mulberry32(seedOf(l + "-pack-" + p)));
    const picks = [perm[sub * 4], perm[sub * 4 + 1], perm[sub * 4 + 2 + (sub % 2)]];
    const rnd = mulberry32(seedOf(l + "-set-" + s));
    return picks.map((ci, qi) => {
      const c = cards[ci];
      const others = shuffle(cards.map((_, i) => i).filter((i) => i !== ci), rnd);
      let prompt, question, answer, pool;
      if (qi === 0) { prompt = `What does this ${L.name} phrase mean?`; question = c[0]; answer = c[1]; pool = others.map((i) => cards[i][1]); }
      else if (qi === 1) { prompt = `How do you say this in ${L.name}?`; question = c[1]; answer = c[0]; pool = others.map((i) => cards[i][0]); }
      else { prompt = "What does this sentence mean?"; question = c[3]; answer = c[4]; pool = others.map((i) => cards[i][4]); }
      const distract = [];
      for (const o of pool) { if (o !== answer && !distract.includes(o)) distract.push(o); if (distract.length === 3) break; }
      const options = shuffle([answer, ...distract], rnd);
      return { prompt, question, answer, options, card: c, speakQ: qi !== 1 };
    });
  }

  // ---------- rendering ----------
  function shell(inner) {
    const isAdmin = S.user.role === "admin";
    const pending = S.adminUsers ? S.adminUsers.filter((u) => u.status === "pending").length : 0;
    const tabs = [
      ["home", "🛂", "Passport"],
      ["study", "📚", "Study"],
      ["quiz", "🎫", "Quiz"],
      ["album", "🗺️", "Album"],
    ];
    if (isAdmin) tabs.push(["admin", "🛋️", "Admin"]);
    $app.innerHTML = `
      <header class="topbar">
        <div class="brand">Tulip &amp; Pretzel<small>LangNLGE · The Golden Route</small></div>
        <div class="spacer"></div>
        <span class="chip" title="Daily streak">🔥 ${currentStreak()}</span>
        <button class="iconbtn" data-act="account" aria-label="Account">🧳</button>
      </header>
      <main>${inner}</main>
      <nav class="nav">${tabs.map(([id, i, t]) => `<button data-nav="${id}" class="${S.view === id ? "active" : ""}"><span class="i">${i}</span>${t}${id === "admin" && pending ? `<span class="badge">${pending}</span>` : ""}</button>`).join("")}</nav>`;
  }

  function langSwitch(key) {
    const langs = allowedLangs();
    if (langs.length < 2) return "";
    return `<div class="langswitch">${langs.map((l) => `<button class="${l} ${S[key] === l ? "on" : ""}" data-lang="${l}" data-key="${key}">${l === "nl" ? "🌷" : "🥨"} ${LANGS[l].name}</button>`).join("")}</div>`;
  }

  function render() {
    if (!allowedLangs().includes(S.lang)) S.lang = allowedLangs()[0];
    if (!allowedLangs().includes(S.albumLang)) S.albumLang = allowedLangs()[0];
    const views = { home: viewHome, study: viewStudy, quiz: viewQuiz, album: viewAlbum, admin: viewAdmin };
    shell((views[S.view] || viewHome)());
    window.scrollTo({ top: 0 });
  }

  // ----- Passport Home -----
  function viewHome() {
    const langs = allowedLangs();
    const total = langs.reduce((a, l) => a + stamps(l), 0);
    const max = langs.length * SETS_PER_LANG;
    const frac = max ? total / max : 0;
    const cards = langs.reduce((a, l) => a + unlockedPacks(l) * 3, 0);
    const n = STATIONS.length;
    const xs = STATIONS.map((_, i) => 40 + (i * 920) / (n - 1));
    const ys = STATIONS.map((_, i) => 70 + (i % 2 ? -14 : 8));
    const reached = Math.floor(frac * (n - 1) + 1e-9);
    const path = xs.map((x, i) => `${i ? "L" : "M"}${x},${ys[i]}`).join(" ");
    const doneLen = frac;
    const first = S.user.name.split(" ")[0];
    const greet = S.lang === "de" && langs.length === 1 ? "Guten Tag" : langs.length === 1 ? "Goedendag" : "Hallo";

    const perLang = langs.map((l) => {
      const L = LANGS[l];
      const st = stamps(l);
      const nx = nextSet(l);
      const toward = st % STAMPS_PER_PACK;
      const packs = unlockedPacks(l);
      return `
        <div class="ticket">
          <div class="row" style="justify-content:space-between">
            <div><div class="label">${L.native} · ${L.mascot.emoji} ${esc(L.mascot.name)}</div>
            <div class="big">${st}<span class="muted" style="font-size:16px"> / ${SETS_PER_LANG} stamps</span></div></div>
            <div class="stamp"><b>${packs}</b>packs</div>
          </div>
          <div class="perf"></div>
          <div class="label">Next landmark pack</div>
          <div class="row" style="justify-content:space-between;margin-top:6px">
            <div class="stamps-row">${[0, 1, 2, 3, 4].map((i) => `<span class="dot ${i < toward ? "on" : ""}"></span>`).join("")}</div>
            <span class="muted" style="font-size:12px">${packs >= 10 ? "Album complete! 🏆" : `${STAMPS_PER_PACK - toward} more Golden Stamp${STAMPS_PER_PACK - toward === 1 ? "" : "s"}`}</span>
          </div>
          <div class="row" style="margin-top:14px">
            ${nx === null ? `<span class="muted">All 50 quiz sets perfect — wunderbaar!</span>` : `<button class="btn ${l === "nl" ? "orange" : ""}" data-startquiz="${l}:${nx}">Next quiz · Set ${nx + 1}</button>`}
            <button class="btn ghost" data-gostudy="${l}">Study</button>
          </div>
        </div>`;
    }).join("");

    return `
      <section class="hero">
        <div class="mascots">🦆🐕</div>
        <div class="hello">${greet}, traveller</div>
        <h1>Welcome aboard, ${esc(first)}!</h1>
        <div class="route">
          <svg viewBox="0 0 1000 110" preserveAspectRatio="none" aria-hidden="true">
            <path d="${path}" stroke="rgba(255,255,255,.25)" stroke-width="6" fill="none" stroke-linecap="round" stroke-dasharray="2 12"/>
            <path d="${path}" stroke="#D4A017" stroke-width="6" fill="none" stroke-linecap="round" pathLength="1" stroke-dasharray="${doneLen} 1"/>
            ${xs.map((x, i) => `<circle cx="${x}" cy="${ys[i]}" r="${i === 0 || i === n - 1 ? 11 : 8}" fill="${i <= reached ? "#D4A017" : "#14336A"}" stroke="#fff" stroke-width="3"/>`).join("")}
          </svg>
          <div class="train" style="left:${4 + frac * 92}%">🚂</div>
          <div class="row" style="justify-content:space-between;font-family:var(--mono);font-size:10px;opacity:.85;margin-top:-10px">
            <span>${STATIONS[0]}</span><span>→ ${STATIONS[Math.min(reached + 1, n - 1)]}</span><span>${STATIONS[n - 1]}</span>
          </div>
        </div>
        <div class="stats">
          <div class="stat"><b>${total}</b><span>Golden Stamps</span></div>
          <div class="stat"><b>${cards}</b><span>Landmark cards</span></div>
          <div class="stat"><b>${currentStreak()}</b><span>Day streak 🔥</span></div>
        </div>
      </section>
      <div class="section-title"><h2>Your rail passes</h2><span class="sub">Perfect 3/3 = one Golden Stamp</span></div>
      <div class="grid two">${perLang}</div>
      <div class="section-title"><h2>How the journey works</h2></div>
      <div class="card muted" style="font-size:14px;line-height:1.55">
        Study the <b>10 travel packs</b> (200 cards per language) in the Study Carriage. Each <b>quiz set</b> has 3 questions —
        get all 3 right to earn a <b>Golden Stamp</b> and move the train forward. Every <b>5 stamps</b> unlocks a pack of
        <b>3 landmark cards</b> for your Collection Album. Finish a study pack to mark its landmarks as <b>visited</b>.
      </div>`;
  }

  // ----- Study Carriage -----
  function viewStudy() {
    const l = S.lang, L = LANGS[l];
    if (S.study) return viewFlip();
    return `
      <div class="section-title"><h2>Study Carriage</h2><span class="sub">10 travel packs · 200 cards</span></div>
      ${langSwitch("lang")}
      <div class="grid packs">
        ${L.packs.map((p, i) => {
          const k = packKnown(l, i);
          return `<button class="pack ${k >= 20 ? "done" : ""}" data-pack="${i}">
            <span class="num">#${String(i + 1).padStart(2, "0")}</span>
            <div class="ic">${p.icon}</div><h3>${esc(p.title)}</h3>
            <div class="meta">${k}/20 learned</div>
            <div class="progressbar"><i style="width:${(k / 20) * 100}%"></i></div>
          </button>`;
        }).join("")}
      </div>`;
  }

  function viewFlip() {
    const l = S.lang, L = LANGS[l];
    const { pack, idx, flipped } = S.study;
    const P = L.packs[pack];
    const c = P.cards[idx];
    const key = `${pack}-${idx}`;
    const known = !!S.progress[l].known[key];
    return `
      <div class="row" style="justify-content:space-between">
        <button class="btn ghost small" data-act="backpacks">← Packs</button>
        <span class="counter">${P.icon} ${esc(P.title)} · ${idx + 1}/20 · ${packKnown(l, pack)} learned</span>
      </div>
      <div class="flipwrap">
        <div class="flip ${l} ${flipped ? "flipped" : ""}" data-act="flip" role="button" tabindex="0" aria-label="Flip card">
          <div class="face front">
            <div class="corner"><span>${L.native}</span><span>${known ? "✓ learned" : "card " + (idx + 1)}</span></div>
            <div class="center">
              <div class="icon">${P.icon}</div>
              <div class="phrase">${esc(c[0])}</div>
              <button class="audio" data-speak="${esc(c[0])}">🔊 Listen</button>
              <div class="hint">Tap the card to see the meaning</div>
            </div>
          </div>
          <div class="face back">
            <div class="corner"><span>${esc(c[0])}</span><span>English</span></div>
            <div class="meaning">${esc(c[1])}</div>
            <div class="pron">🗣️ ${esc(c[2])}</div>
            <div class="ex"><div class="t">${esc(c[3])} <button class="iconbtn" style="font-size:15px;padding:0 4px" data-speak="${esc(c[3])}" aria-label="Listen to example">🔊</button></div><div class="e">${esc(c[4])}</div></div>
            <div class="when"><b>When to use it:</b> ${esc(c[5])}</div>
            ${c[6] ? `<div class="tip">${L.mascot.emoji} <b>Tip:</b> ${esc(c[6])}</div>` : ""}
          </div>
        </div>
      </div>
      <div class="studybar">
        <button class="btn ghost small" data-act="prev" ${idx === 0 ? "disabled" : ""}>← Prev</button>
        <button class="btn ${known ? "" : "green"} small" data-act="known">${known ? "✓ Learned" : "I know this"}</button>
        <button class="btn ghost small" data-act="next" ${idx === 19 ? "disabled" : ""}>Next →</button>
      </div>`;
  }

  // ----- Quiz Platform -----
  function viewQuiz() {
    if (S.quiz) return viewQuestion();
    const l = S.lang, L = LANGS[l];
    const nx = nextSet(l);
    const pr = S.progress[l];
    return `
      <div class="section-title"><h2>Quiz Platform</h2><span class="sub">50 sets · 3 questions each</span></div>
      ${langSwitch("lang")}
      <div class="ticket" style="margin-bottom:6px">
        <div class="row" style="justify-content:space-between">
          <div><div class="label">${L.native} departures</div><div class="big">${stamps(l)} ★</div></div>
          ${nx === null ? "" : `<button class="btn ${l === "nl" ? "orange" : ""}" data-startquiz="${l}:${nx}">Board Set ${nx + 1}</button>`}
        </div>
      </div>
      ${L.packs.map((p, pi) => `
        <div class="packlabel">${p.icon} ${esc(p.title)}</div>
        <div class="sets">${[0, 1, 2, 3, 4].map((j) => {
          const s = pi * 5 + j;
          const cls = pr.perfect.includes(s) ? "perfect" : pr.tried.includes(s) ? "tried" : "";
          return `<button class="setbtn ${cls} ${s === nx ? "next" : ""}" data-startquiz="${l}:${s}" aria-label="Set ${s + 1}">${s + 1}</button>`;
        }).join("")}</div>`).join("")}`;
  }

  function viewQuestion() {
    const Q = S.quiz, L = LANGS[Q.lang];
    if (Q.i >= Q.qs.length) return viewQuizResult();
    const q = Q.qs[Q.i];
    const picked = Q.picked;
    return `
      <div class="row" style="justify-content:space-between">
        <button class="btn ghost small" data-act="quitquiz">← Platform</button>
        <span class="counter">${L.native} · Set ${Q.set + 1}</span>
      </div>
      <div class="qdots" style="margin:14px 0">${Q.qs.map((_, i) => `<i class="${i < Q.i ? (Q.answers[i] ? "ok" : "no") : i === Q.i ? "cur" : ""}"></i>`).join("")}</div>
      <div class="card">
        <div class="qprompt">Question ${Q.i + 1} of ${Q_PER_SET} · ${esc(q.prompt)}</div>
        <div class="q">${esc(q.question)} ${q.speakQ ? `<button class="iconbtn" style="font-size:18px" data-speak="${esc(q.question)}" data-speaklang="${Q.lang}" aria-label="Listen">🔊</button>` : ""}</div>
        <div class="options">
          ${q.options.map((o, i) => {
            let cls = "";
            if (picked !== null) { if (o === q.answer) cls = "right"; else if (i === picked) cls = "wrong"; }
            return `<button class="opt ${cls}" data-opt="${i}" ${picked !== null ? "disabled" : ""}>${esc(o)}</button>`;
          }).join("")}
        </div>
        ${picked !== null ? feedback(q, q.options[picked] === q.answer, L) : ""}
      </div>`;
  }

  function feedback(q, right, L) {
    const lines = right
      ? (L.code === "nl" ? ["Lekker! Spot on.", "Goed zo! Next station!", "Pieter flaps his wings — correct!"] : ["Sehr gut! Exactly on time.", "Richtig! Lotte approves.", "Prima — all aboard!"])
      : ["Not quite — try again at the next station.", "Close! Check the card and try again at the next station."];
    const line = lines[(q.question.length + (right ? 0 : 1)) % lines.length];
    return `
      <div class="mascot-say">
        <div class="m">${L.mascot.emoji}</div>
        <div class="bubble"><b>${esc(line)}</b><br>
          <span class="muted" style="font-size:13px">${esc(q.card[0])} — ${esc(q.card[1])} · <i>${esc(q.card[2])}</i></span>
        </div>
      </div>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="nextq">${S.quiz.i === Q_PER_SET - 1 ? "See result" : "Next question →"}</button></div>`;
  }

  function viewQuizResult() {
    const Q = S.quiz, L = LANGS[Q.lang];
    const score = Q.answers.filter(Boolean).length;
    const perfect = score === Q_PER_SET;
    const nx = nextSet(Q.lang);
    return `
      <div class="card" style="text-align:center;padding:26px 18px">
        ${perfect
          ? `<div class="stamp big"><b>★</b>Golden<br>Stamp</div>
             <h2 style="margin-top:18px">Perfect! ${Q.newStamp ? "Stamp earned." : "Already stamped."}</h2>
             <p class="muted">${esc(L.mascot.name)} punches your rail pass. The train rolls on! 🚂</p>`
          : `<div style="font-size:54px">${L.mascot.emoji}</div>
             <h2 style="margin-top:8px">${score} / ${Q_PER_SET}</h2>
             <p class="muted">Try again at the next station — a perfect score earns a Golden Stamp.</p>`}
        <div class="row" style="justify-content:center;margin-top:14px">
          ${perfect ? "" : `<button class="btn orange" data-startquiz="${Q.lang}:${Q.set}">Retry set ${Q.set + 1}</button>`}
          ${nx !== null && (perfect || nx !== Q.set) ? `<button class="btn" data-startquiz="${Q.lang}:${nx}">Next set ${nx + 1}</button>` : ""}
          <button class="btn ghost" data-act="quitquiz">Platform</button>
        </div>
      </div>`;
  }

  // ----- Collection Album -----
  function lmCard(l, k, i, locked) {
    const L = LANGS[l];
    const lm = L.landmarks[i];
    const packNo = Math.floor(i / 3);
    if (locked) {
      return `<div class="lm locked ${lm.tier}"><div class="art">❔</div><div class="nm">Locked</div>
        <div class="ct">Unlocks at ${(packNo + 1) * STAMPS_PER_PACK} perfect sets</div><div class="tier">Pack ${packNo + 1}</div></div>`;
    }
    const visited = packComplete(l, packNo);
    const country = l === "nl" ? "Netherlands" : "Germany";
    return `<button class="lm ${lm.tier} ${lm.heritage ? "memorial" : ""}" data-lm="${l}:${i}">
      ${visited ? `<span class="visited">${lm.heritage ? "REMEMBERED" : "VISITED"}</span>` : ""}
      <div class="art">${lm.icon}</div>
      <div class="nm">${esc(lm.name)}</div>
      <div class="ct">${esc(lm.city)}, ${country}</div>
      <div class="tier">${lm.heritage ? "Heritage · memorial" : TIERS.find((t) => t.id === lm.tier).name}</div>
    </button>`;
  }

  function viewAlbum() {
    const l = S.albumLang, L = LANGS[l];
    const unlocked = unlockedPacks(l);
    const tiers = S.albumTier === "all" ? TIERS : TIERS.filter((t) => t.id === S.albumTier);
    return `
      <div class="section-title"><h2>Collection Album</h2><span class="sub">${unlocked * 3} / 30 ${L.name} cards</span></div>
      ${langSwitch("albumLang")}
      <div class="filters">
        <button data-tier="all" class="${S.albumTier === "all" ? "on" : ""}">All tiers</button>
        ${TIERS.map((t) => `<button data-tier="${t.id}" class="${S.albumTier === t.id ? "on" : ""}">${t.name}</button>`).join("")}
      </div>
      ${tiers.map((t) => {
        const idx = [];
        for (const p of t.packs) for (let j = 0; j < 3; j++) idx.push((p - 1) * 3 + j);
        const have = idx.filter((i) => Math.floor(i / 3) < unlocked).length;
        return `<div class="tierhead">${t.name}<small>${have}/6 · packs ${t.packs.join("–")} · ${t.packs.map((p) => p * 5).join(" & ")} perfect sets</small></div>
          ${t.id === "heritage" ? `<div class="heritage-note">Some places in this tier are memorials. They are kept here as places of remembrance, not trophies.</div>` : ""}
          <div class="album">${idx.map((i) => lmCard(l, null, i, Math.floor(i / 3) >= unlocked)).join("")}</div>`;
      }).join("")}`;
  }

  function showLandmark(l, i) {
    const L = LANGS[l], lm = L.landmarks[i];
    const packNo = Math.floor(i / 3);
    const visited = packComplete(l, packNo);
    openModal(`
      <div class="lm ${lm.tier} ${lm.heritage ? "memorial" : ""}" style="box-shadow:none;min-height:0">
        <div class="art" style="height:140px;font-size:72px">${lm.icon}</div>
        <div class="nm" style="font-size:24px">${esc(lm.name)}</div>
        <div class="ct" style="font-size:13px">${esc(lm.city)}, ${l === "nl" ? "Netherlands" : "Germany"}</div>
        <p style="font-size:15px;line-height:1.5">${esc(lm.note)}</p>
        ${lm.heritage ? `<div class="heritage-note">A place of remembrance. If you visit, keep voices low and photos respectful.</div>` : ""}
        <div class="tier">${lm.heritage ? "Platinum Heritage · memorial" : TIERS.find((t) => t.id === lm.tier).name} · Pack ${packNo + 1}</div>
        <p class="muted" style="font-size:13px">${visited ? (lm.heritage ? "🕊️ Remembered — you completed the matching study pack." : "✅ Visited — you completed the matching study pack.") : `Finish study pack #${packNo + 1} (${esc(L.packs[packNo].title)}) to stamp this card as ${lm.heritage ? "remembered" : "visited"}.`}</p>
      </div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-act="close">Close</button></div>`);
  }

  function maybeRevealPacks() {
    for (const l of allowedLangs()) {
      const pr = S.progress[l];
      const un = unlockedPacks(l);
      if (un > pr.opened) {
        const packNo = pr.opened;
        pr.opened = packNo + 1;
        save();
        const L = LANGS[l];
        const idx = [packNo * 3, packNo * 3 + 1, packNo * 3 + 2];
        const tier = TIERS.find((t) => t.packs.includes(packNo + 1));
        const hasMemorial = idx.some((i) => L.landmarks[i].heritage);
        openModal(`
          <div style="text-align:center">
            <div class="label" style="font-family:var(--mono);font-size:11px;letter-spacing:2px;color:var(--ink-soft)">${L.native} · ${tier.name}</div>
            <h2 style="margin:6px 0">${hasMemorial ? "New Heritage pack" : "🎉 Landmark pack unlocked!"}</h2>
            <p class="muted" style="margin:0">Pack ${packNo + 1} of 10 · ${(packNo + 1) * STAMPS_PER_PACK} Golden Stamps</p>
          </div>
          <div class="reveal">${idx.map((i) => lmCard(l, null, i, false)).join("")}</div>
          ${hasMemorial ? `<div class="heritage-note">This pack includes a memorial site, kept in your album as a place of remembrance.</div>` : ""}
          <div class="row" style="justify-content:flex-end"><button class="btn" data-act="closereveal">Add to album</button></div>`);
        return true;
      }
    }
    return false;
  }

  // ----- Admin Lounge -----
  function viewAdmin() {
    if (!S.adminUsers) { loadAdmin(); return `<div class="section-title"><h2>Admin Lounge</h2></div><p class="muted">Loading the guest list…</p>`; }
    const counts = { pending: 0, approved: 0, rejected: 0 };
    S.adminUsers.forEach((u) => counts[u.status] = (counts[u.status] || 0) + 1);
    const list = S.adminUsers.filter((u) => S.adminFilter === "all" || u.status === S.adminFilter);
    const trackName = { nl: "Dutch", de: "German", both: "Dutch + German" };
    const fmt = (t) => t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";
    return `
      <div class="section-title"><h2>Admin Lounge</h2><span class="sub">Approve travel passes</span></div>
      <div class="filters">
        ${["pending", "approved", "rejected", "all"].map((f) => `<button data-afilter="${f}" class="${S.adminFilter === f ? "on" : ""}">${f[0].toUpperCase() + f.slice(1)}${f !== "all" ? ` (${counts[f] || 0})` : ""}</button>`).join("")}
        <button data-act="refreshadmin">↻ Refresh</button>
      </div>
      ${list.length === 0 ? `<div class="card muted">${S.adminFilter === "pending" ? "No one waiting at the gate. 🦆🐕" : "Nobody here yet."}</div>` : ""}
      <div class="grid">
        ${list.map((u) => `
          <div class="card adm-user">
            <div class="top">
              <div><div class="nm">${esc(u.name)}</div><div class="em">${esc(u.email)}</div></div>
              <div class="row" style="gap:4px">${u.role === "admin" ? `<span class="pill admin">admin</span>` : ""}<span class="pill ${u.status}">${u.status}</span></div>
            </div>
            <div class="muted" style="font-size:13px">Track: <b>${trackName[u.track] || u.track}</b> · Requested ${fmt(u.created_at)}${u.last_login ? ` · Last sign-in ${fmt(u.last_login)}` : ""}</div>
            ${u.reason && u.role !== "admin" ? `<div style="font-size:13px;background:var(--paper);padding:8px 10px;border-radius:8px">“${esc(u.reason)}”</div>` : ""}
            ${u.status === "approved" ? `
              <div class="adm-stats">
                <div><b>${u.summary.nl.stamps}</b>NL stamps</div>
                <div><b>${u.summary.de.stamps}</b>DE stamps</div>
                <div><b>${u.summary.nl.cards + u.summary.de.cards}</b>cards</div>
                <div><b>${u.summary.nl.studied + u.summary.de.studied}</b>learned</div>
              </div>` : ""}
            ${u.role === "admin" ? "" : `<div class="row">
              ${u.status !== "approved" ? `<button class="btn green small" data-admin="approve:${u.id}">Approve</button>` : ""}
              ${u.status === "pending" ? `<button class="btn danger small" data-admin="reject:${u.id}">Reject</button>` : ""}
              ${u.status === "approved" ? `<button class="btn ghost small" data-admin="resetpin:${u.id}">Reset PIN</button><button class="btn danger small" data-admin="reject:${u.id}">Revoke</button>` : ""}
              ${u.status === "rejected" ? `<button class="btn ghost small" data-admin="delete:${u.id}">Delete</button>` : ""}
            </div>`}
          </div>`).join("")}
      </div>`;
  }

  async function loadAdmin() {
    const r = await api("/api/admin/users");
    if (r.ok) { S.adminUsers = r.data.users; if (S.view === "admin") render(); }
    else toast(r.data.error || "Couldn't load users.");
  }

  function mailto(to, subject, body) {
    return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  async function adminDo(action, id) {
    const u = S.adminUsers.find((x) => x.id === id);
    if (action === "delete" && !confirm(`Delete ${u.email} permanently?`)) return;
    if (action === "reject" && u.status === "approved" && !confirm(`Revoke access for ${u.email}?`)) return;
    const r = await api("/api/admin/action", { method: "POST", body: { id, action } });
    if (!r.ok) { toast(r.data.error || "Action failed."); return; }
    const site = location.origin;
    if (action === "approve") {
      const body = `Hi ${u.name},\n\nGood news — your LangNLGE travel pass has been approved! 🚂\n\nSign in at ${site} with this email and the 6-digit travel PIN you chose when you requested access.\n\nGoede reis & gute Reise!\n`;
      openModal(`<h2>Pass approved ✅</h2><p>${esc(u.name)} can now sign in. Send them a quick note:</p>
        <div class="row"><a class="btn green" href="${esc(mailto(u.email, "Your LangNLGE travel pass is approved", body))}">✉️ Email ${esc(u.name.split(" ")[0])}</a><button class="btn ghost" data-act="close">Done</button></div>`);
    } else if (action === "resetpin") {
      const body = `Hi ${u.name},\n\nYour LangNLGE travel PIN has been reset. Your temporary PIN is: ${r.data.tempPin}\n\nSign in at ${site} and change it from the 🧳 menu.\n`;
      openModal(`<h2>Temporary PIN</h2><p>Give ${esc(u.name)} this one-time PIN. It is shown only once.</p>
        <div class="ticket" style="text-align:center"><div class="big pin">${esc(r.data.tempPin)}</div></div>
        <div class="row" style="margin-top:14px"><a class="btn green" href="${esc(mailto(u.email, "Your LangNLGE PIN was reset", body))}">✉️ Email PIN</a><button class="btn ghost" data-act="close">Done</button></div>`);
    } else toast(action === "reject" ? "Access removed." : "Deleted.");
    await loadAdmin();
  }

  // ----- Account -----
  function showAccount() {
    const trackName = { nl: "Dutch", de: "German", both: "Dutch + German" };
    openModal(`
      <h2>Your travel pass 🧳</h2>
      <p class="muted" style="margin:6px 0 14px">${esc(S.user.name)} · ${esc(S.user.email)}<br>Track: ${trackName[S.user.role === "admin" ? "both" : S.user.track]}${S.user.role === "admin" ? " · Admin" : ""}</p>
      <form id="pinform">
        <div class="field"><label>Current PIN</label><input class="pin" name="current" inputmode="numeric" maxlength="6" pattern="\\d{6}" autocomplete="current-password" required></div>
        <div class="field"><label>New 6-digit PIN</label><input class="pin" name="next" inputmode="numeric" maxlength="6" pattern="\\d{6}" autocomplete="new-password" required></div>
        <div class="row"><button class="btn" type="submit">Change PIN</button></div>
      </form>
      <div class="perf" style="border-top:2px dashed var(--line);margin:18px 0"></div>
      <div class="row" style="justify-content:space-between"><button class="btn danger" data-act="logout">Sign out</button><button class="btn ghost" data-act="close">Close</button></div>`);
    $modal.querySelector("#pinform").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const r = await api("/api/pin", { method: "POST", body: { current: f.get("current"), next: f.get("next") } });
      if (r.ok) { closeModal(); toast("PIN changed. 🔐"); } else toast(r.data.error || "Couldn't change PIN.");
    });
  }

  // ---------- Auth screens ----------
  function renderAuth(message) {
    const t = S.authTab;
    $app.innerHTML = `
      <div class="auth">
        <div class="passcover">
          <div class="crest">🌷🚂🥨</div>
          <h1>Tulip &amp; Pretzel</h1>
          <p>The Golden Route · Amsterdam → Cologne → Berlin → Munich</p>
          <p style="margin-top:10px;font-family:var(--mono);font-size:11px;letter-spacing:2px;color:#f8e7b0">LANGNLGE · TRAVEL DUTCH &amp; GERMAN</p>
        </div>
        <div class="tabs">
          <button class="${t === "signin" ? "on" : ""}" data-auth="signin">Sign in</button>
          <button class="${t === "request" ? "on" : ""}" data-auth="request">Request your travel pass</button>
        </div>
        <div class="form">
          ${t === "signin" ? `
            <form id="signin">
              <div class="field"><label for="e1">Email</label><input id="e1" name="email" type="email" autocomplete="email" required></div>
              <div class="field"><label for="p1">6-digit travel PIN</label><input id="p1" class="pin" name="pin" inputmode="numeric" maxlength="6" pattern="\\d{6}" autocomplete="current-password" required></div>
              <button class="btn" type="submit" style="width:100%">Board the train 🚂</button>
            </form>
            <p class="muted" style="font-size:13px;margin-bottom:0">New here? Request a travel pass — an admin will approve it.</p>` : `
            <form id="request">
              <p style="margin-top:0">🦆 <b>Pieter</b> and 🐕 <b>Lotte</b> check every passenger. Tell us a little about you and we'll review your pass.</p>
              <div class="field"><label for="n2">Name</label><input id="n2" name="name" maxlength="80" autocomplete="name" required></div>
              <div class="field"><label for="e2">Email</label><input id="e2" name="email" type="email" autocomplete="email" required></div>
              <div class="field"><label for="t2">Language track</label>
                <select id="t2" name="track"><option value="both">Dutch + German</option><option value="nl">Dutch only</option><option value="de">German only</option></select></div>
              <div class="field"><label for="r2">Reason for joining <span class="muted">(optional)</span></label><textarea id="r2" name="reason" rows="2" maxlength="400" placeholder="e.g. Family trip to Europe in December"></textarea></div>
              <div class="field"><label for="p2">Choose a 6-digit travel PIN</label><input id="p2" class="pin" name="pin" inputmode="numeric" maxlength="6" pattern="\\d{6}" autocomplete="new-password" required>
                <span class="help">You'll use this with your email to sign in once approved.</span></div>
              <div class="field"><label for="p3">Confirm PIN</label><input id="p3" class="pin" name="pin2" inputmode="numeric" maxlength="6" pattern="\\d{6}" autocomplete="new-password" required></div>
              <button class="btn orange" type="submit" style="width:100%">Request my travel pass</button>
            </form>`}
          ${message || ""}
        </div>
      </div>`;
    const f1 = document.getElementById("signin");
    if (f1) f1.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(f1);
      const r = await api("/api/login", { method: "POST", body: { email: f.get("email"), pin: f.get("pin") } });
      if (r.ok) return boot();
      if (r.data.status === "pending") return renderAuth(`<div class="notice warn">🎟️ Your travel pass is still waiting for approval. Lotte will punch it soon!</div>`);
      if (r.data.status === "rejected") return renderAuth(`<div class="notice bad">This travel pass wasn't approved. You can send a new request.</div>`);
      renderAuth(`<div class="notice bad">${esc(r.data.error || "Sign-in failed.")}</div>`);
    });
    const f2 = document.getElementById("request");
    if (f2) f2.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(f2);
      if (f.get("pin") !== f.get("pin2")) return toast("PINs don't match.");
      const r = await api("/api/request", { method: "POST", body: { name: f.get("name"), email: f.get("email"), track: f.get("track"), reason: f.get("reason"), pin: f.get("pin") } });
      if (r.ok) {
        S.authTab = "signin";
        renderAuth(`<div class="notice info">🎫 Request received! ${r.data.note ? esc(r.data.note) : "An admin will review your travel pass. Once approved, sign in here with your email and PIN."}</div>`);
      } else toast(r.data.error || "Couldn't send request.");
    });
  }

  // ---------- events ----------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-nav],[data-act],[data-lang],[data-pack],[data-startquiz],[data-gostudy],[data-opt],[data-speak],[data-tier],[data-lm],[data-afilter],[data-admin],[data-auth]");
    if (!el) return;
    const d = el.dataset;

    if (d.auth) { S.authTab = d.auth; renderAuth(); return; }
    if (d.speak !== undefined) {
      e.stopPropagation();
      speak(d.speak, d.speaklang || (S.quiz ? S.quiz.lang : S.lang));
      return;
    }
    if (d.nav) { S.view = d.nav; S.study = null; S.quiz = null; if (d.nav === "admin") S.adminUsers = null; render(); return; }
    if (d.lang) { S[d.key] = d.lang; render(); return; }
    if (d.tier) { S.albumTier = d.tier; render(); return; }
    if (d.afilter) { S.adminFilter = d.afilter; render(); return; }
    if (d.pack !== undefined) { S.study = { pack: +d.pack, idx: 0, flipped: false }; render(); return; }
    if (d.gostudy) { S.lang = d.gostudy; S.view = "study"; S.study = null; render(); return; }
    if (d.lm) { const [l, i] = d.lm.split(":"); showLandmark(l, +i); return; }
    if (d.admin) { const [a, id] = d.admin.split(":"); adminDo(a, +id); return; }
    if (d.startquiz) {
      const [l, s] = d.startquiz.split(":");
      S.lang = l; S.view = "quiz";
      S.quiz = { lang: l, set: +s, qs: buildSet(l, +s), i: 0, answers: [], picked: null };
      closeModal(); render(); return;
    }
    if (d.opt !== undefined && S.quiz && S.quiz.picked === null) {
      const Q = S.quiz;
      Q.picked = +d.opt;
      const q = Q.qs[Q.i];
      Q.answers[Q.i] = q.options[Q.picked] === q.answer;
      render(); return;
    }
    switch (d.act) {
      case "account": showAccount(); break;
      case "close": closeModal(); break;
      case "closereveal": closeModal(); if (!maybeRevealPacks()) render(); break;
      case "logout": api("/api/logout", { method: "POST" }).then(() => { closeModal(); S.user = null; S.adminUsers = null; S.authTab = "signin"; renderAuth(); }); break;
      case "backpacks": S.study = null; render(); break;
      case "flip": S.study.flipped = !S.study.flipped; el.classList.toggle("flipped"); break;
      case "prev": S.study.idx--; S.study.flipped = false; render(); break;
      case "next": S.study.idx++; S.study.flipped = false; render(); break;
      case "known": {
        const key = `${S.study.pack}-${S.study.idx}`;
        const kn = S.progress[S.lang].known;
        const wasComplete = packComplete(S.lang, S.study.pack);
        if (kn[key]) delete kn[key]; else kn[key] = 1;
        touchStreak(); save();
        if (!wasComplete && packComplete(S.lang, S.study.pack)) toast(`Pack complete! Its landmark cards are now stamped ✓`);
        else if (kn[key] && S.study.idx < 19) { S.study.idx++; S.study.flipped = false; }
        render(); break;
      }
      case "nextq": {
        const Q = S.quiz;
        Q.i++; Q.picked = null;
        if (Q.i >= Q.qs.length) {
          const pr = S.progress[Q.lang];
          pr.attempts++;
          if (!pr.tried.includes(Q.set)) pr.tried.push(Q.set);
          const perfect = Q.answers.every(Boolean);
          Q.newStamp = perfect && !pr.perfect.includes(Q.set);
          if (Q.newStamp) pr.perfect.push(Q.set);
          touchStreak(); save();
          render();
          if (Q.newStamp) setTimeout(maybeRevealPacks, 900);
          return;
        }
        render(); break;
      }
      case "quitquiz": S.quiz = null; render(); break;
      case "refreshadmin": S.adminUsers = null; render(); break;
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$modal.classList.contains("hidden")) closeModal();
    if (S.view === "study" && S.study && $modal.classList.contains("hidden")) {
      if (e.key === " " || e.key === "Enter") { if (e.target.closest("button,input,textarea")) return; e.preventDefault(); S.study.flipped = !S.study.flipped; document.querySelector(".flip")?.classList.toggle("flipped"); }
      if (e.key === "ArrowRight" && S.study.idx < 19) { S.study.idx++; S.study.flipped = false; render(); }
      if (e.key === "ArrowLeft" && S.study.idx > 0) { S.study.idx--; S.study.flipped = false; render(); }
    }
  });

  // ---------- boot ----------
  async function boot() {
    const r = await api("/api/me");
    if (!r.ok) { renderAuth(); return; }
    S.user = r.data.user;
    let p = r.data.progress;
    if (!p) { try { p = JSON.parse(localStorage.getItem("lg_progress_" + S.user.id) || "null"); } catch {} }
    S.progress = normaliseProgress(p);
    S.lang = allowedLangs()[0];
    S.albumLang = S.lang;
    S.view = "home";
    render();
    if (S.user.role === "admin") loadAdmin().then(() => { if (S.view !== "admin") render(); });
    maybeRevealPacks();
  }
  if ("speechSynthesis" in window) speechSynthesis.getVoices();
  boot();
})();
