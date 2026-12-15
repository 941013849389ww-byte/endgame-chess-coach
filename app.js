/* =========================================================
   ENDGAME — CHESS.COM + STOCKFISH 19 + CHESSCHICKEN
   Full app.js replacement.
   Requires chess.js 0.10.3 and Stockfish files in repo root.
   ========================================================= */

"use strict";

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let stockfish = null;
let engineReady = false;
let engineQueue = Promise.resolve();
let engineDepth = 10;

let games = [];
let currentTab = "overview";
let massAnalysisRunning = false;
let massAnalysisResults = [];
let mistakeQueue = [];
let trainerIndex = 0;
let trainerSolved = false;
let practiceGame = null;
let practiceHumanColor = "w";
let practiceOpeningMoves = [];
let practiceLevel = 5;
let chatHistory = [];
let currentReviewRows = [];
let currentReviewGame = -1;

const ARCHIVE = "https://api.chess.com/pub/player/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";
const BOARD_IMAGE = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQkL3v28u3Kz-jd_OCEqRjvdli-vUejNgNS7BCEr9RMCg&s=10";
const CHICKEN_IMAGE = "https://png.pngtree.com/png-vector/20240303/ourmid/pngtree-chicken-image-without-background-png-image_11890694.png";
const PIECE_BASE = "https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/rhosgfx/";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const GROQ_API_KEY = "PASTE_YOUR_NEW_GROQ_KEY_HERE";

const moveCategories = ["Brilliant","Great","Best","Excellent","Good","Inaccuracy","Mistake","Blunder","Missed win"];
const moveIcons = {"Brilliant":"✦","Great":"⬆","Best":"★","Excellent":"✓","Good":"●","Inaccuracy":"△","Mistake":"!","Blunder":"✕","Missed win":"⚑"};
const categoryColors = {"Brilliant":"#26c6da","Great":"#16a085","Best":"#22c55e","Excellent":"#84cc16","Good":"#94a3b8","Inaccuracy":"#eab308","Mistake":"#f97316","Blunder":"#ef4444","Missed win":"#dc2626"};

const POPULAR_OPENINGS = [
  "Italian Game","Ruy Lopez","Sicilian Defense","French Defense","Caro-Kann Defense",
  "Queen's Gambit","King's Indian Defense","London System","Scandinavian Defense",
  "Pirc Defense","English Opening","Dutch Defense","Nimzo-Indian Defense",
  "Grunfeld Defense","Vienna Game","Scotch Game","Four Knights Game",
  "Alekhine Defense","Modern Defense","Bird's Opening"
];

const OPENING_LINES = {
  "italian game":"e4 e5 Nf3 Nc6 Bc4",
  "ruy lopez":"e4 e5 Nf3 Nc6 Bb5",
  "sicilian defense":"e4 c5",
  "french defense":"e4 e6 d4 d5",
  "caro-kann defense":"e4 c6 d4 d5",
  "queen's gambit":"d4 d5 c4",
  "london system":"d4 d5 Bf4 Nf6 e3",
  "scandinavian defense":"e4 d5",
  "pirc defense":"e4 d6 d4 Nf6 Nc3 g6",
  "english opening":"c4 e5",
  "dutch defense":"d4 f5",
  "nimzo-indian defense":"d4 Nf6 c4 e6 Nc3 Bb4",
  "grunfeld defense":"d4 Nf6 c4 g6 Nc3 d5",
  "vienna game":"e4 e5 Nc3",
  "scotch game":"e4 e5 Nf3 Nc6 d4",
  "four knights game":"e4 e5 Nf3 Nc6 Nc3 Nf6",
  "ale khine defense":"e4 Nf6",
  "modern defense":"e4 g6",
  "king's indian defense":"d4 Nf6 c4 g6 Nc3 Bg7 e4 d6",
  "bird's opening":"f4"
};

function safeText(selector, value) {
  const el = $(selector);
  if (el) el.textContent = value;
}

function escapeHTML(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[c]));
}

function yieldUI() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function getSavedUsername() {
  try { return localStorage.getItem("endgameUsername") || ""; }
  catch { return ""; }
}

function saveUsername(v) {
  try { localStorage.setItem("endgameUsername", v); }
  catch {}
}

function pgnHeaders(pgn) {
  const out = {};
  for (const m of String(pgn || "").matchAll(/^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"])*)"\]/gm)) {
    out[m[1]] = m[2].replace(/\\"/g, '"');
  }
  return out;
}

function slugToOpening(url) {
  if (!url) return "";
  try {
    const slug = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  } catch {
    return "";
  }
}

function pgnOpening(pgn) {
  const h = pgnHeaders(pgn);
  if (h.Opening && !/^ECO\s/i.test(h.Opening)) return h.Opening;

  const fromUrl = slugToOpening(h.ECOUrl || h.OpeningUrl || h.URL);
  if (fromUrl) return fromUrl;

  const eco = h.ECO || "";
  const known = ECO_NAMES[eco];
  return known || (eco ? `Opening not identified (${eco})` : "Unclassified opening");
}

const ECO_NAMES = {
  B00:"King's Pawn Opening",B01:"Scandinavian Defense",B02:"Alekhine Defense",
  B06:"Modern Defense",B07:"Pirc Defense",B10:"Caro-Kann Defense",
  B12:"Caro-Kann Defense: Advance Variation",B20:"Sicilian Defense",
  B30:"Sicilian Defense: Rossolimo Variation",B33:"Sicilian Defense: Sveshnikov Variation",
  B40:"Sicilian Defense: French Variation",B50:"Sicilian Defense",
  B51:"Sicilian Defense: Moscow Variation",B90:"Sicilian Defense: Najdorf Variation",
  C00:"French Defense",C02:"French Defense: Advance Variation",C20:"King's Pawn Game",
  C23:"Bishop's Opening",C25:"Vienna Game",C40:"King's Knight Opening",
  C45:"Scotch Game",C50:"Italian Game",C51:"Evans Gambit",C53:"Italian Game",
  C60:"Ruy Lopez",C65:"Ruy Lopez: Berlin Defense",D00:"Queen's Pawn Game",
  D02:"Queen's Pawn Game: London System",D06:"Queen's Gambit",
  D10:"Slav Defense",D20:"Queen's Gambit Accepted",D30:"Queen's Gambit Declined",
  D35:"Queen's Gambit Declined",D40:"Queen's Gambit Declined: Semi-Tarrasch",
  E00:"Catalan Opening",E20:"Nimzo-Indian Defense",E60:"King's Indian Defense",
  E90:"King's Indian Defense",A04:"Réti Opening",A10:"English Opening",
  A40:"Queen's Pawn Game",A80:"Dutch Defense"
};

function resultFor(g, username) {
  const u = (username || "").toLowerCase();
  const white = (g.white?.username || "").toLowerCase() === u;
  const mine = white ? g.white : g.black;
  const theirs = white ? g.black : g.white;
  let result = "draw";

  if (g.white?.result === "win") result = white ? "win" : "loss";
  else if (g.black?.result === "win") result = white ? "loss" : "win";
  else if (["checkmated","timeout","resigned","abandoned","kingofthehill","threecheck"].includes(mine?.result)) result = "loss";
  else if (["checkmated","timeout","resigned","abandoned"].includes(theirs?.result)) result = "win";

  return { white, result, opponent: theirs?.username || "Unknown" };
}

function loadPGN(pgn) {
  const parsed = new Chess();
  try { parsed.load_pgn(pgn); }
  catch { throw new Error("Could not read this game's PGN."); }

  const sans = parsed.history();
  if (!sans.length) throw new Error("No readable moves were found in this PGN.");
  return sans;
}

/* ----------------------------- Stockfish ----------------------------- */

function startStockfish() {
  try {
    stockfish = new Worker("./stockfish-19-lite-single.js");
    stockfish.onmessage = e => {
      const m = String(e.data);
      if (m === "uciok") stockfish.postMessage("isready");
      if (m === "readyok") {
        engineReady = true;
        console.log("Stockfish 19 is ready.");
      }
    };
    stockfish.onerror = e => {
      console.error("Stockfish error", e);
      engineReady = false;
    };
    stockfish.postMessage("uci");
  } catch (e) {
    console.error("Could not start Stockfish", e);
  }
}
startStockfish();

function evaluatePosition(fen, depth = engineDepth, skillLevel = null) {
  const run = () => new Promise((resolve, reject) => {
    if (!engineReady || !stockfish) return reject(new Error("Stockfish is not ready yet."));

    let score = null, done = false, timer;

    const finish = (value, error) => {
      if (done) return;
      done = true;
      stockfish.removeEventListener("message", handler);
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };

    const handler = e => {
      const m = String(e.data);
      if (m.startsWith("info") && m.includes("score")) {
        const cp = m.match(/score cp (-?\d+)/);
        const mate = m.match(/score mate (-?\d+)/);
        if (cp) score = { type:"cp", value:Number(cp[1]) };
        if (mate) score = { type:"mate", value:Number(mate[1]) };
      }
      if (m.startsWith("bestmove")) finish({ score, bestmove:m.split(/\s+/)[1] });
    };

    timer = setTimeout(() => finish(null, new Error("Stockfish timed out.")), 90000);
    stockfish.addEventListener("message", handler);
    stockfish.postMessage("setoption name Skill Level value " + Math.max(0, Math.min(20, Number(skillLevel ?? 20))));
    stockfish.postMessage("position fen " + fen);
    stockfish.postMessage("go depth " + depth);
  });

  const result = engineQueue.then(run, run);
  engineQueue = result.catch(() => {});
  return result;
}

function scoreToCp(score) {
  if (!score) return 0;
  if (score.type === "mate") return Math.sign(score.value) * (10000 - Math.abs(score.value) * 10);
  return score.value;
}

window.testEngine = async () => console.log("Stockfish test", await evaluatePosition(new Chess().fen(), 10));

function classifyMove(loss, best) {
  if (best) return "Best";
  if (loss <= 0.03) return "Best";
  if (loss <= 0.08) return "Excellent";
  if (loss <= 0.18) return "Good";
  if (loss <= 0.35) return "Inaccuracy";
  if (loss <= 0.80) return "Mistake";
  return "Blunder";
}

function getAccuracy(rows) {
  if (!rows.length) return 0;
  const avg = rows.reduce((s, m) => s + m.loss, 0) / rows.length;
  return Math.max(0, Math.min(100, 100 - avg * 30));
}

function moveUci(m) {
  return m.from + m.to + (m.promotion || "");
}

function describeMistake(m) {
  const san = m.san || "the move";
  const cp = m.loss || 0;
  const best = m.bestmove || "the engine's suggested move";
  const why = cp >= 1.5
    ? "This gives up a large amount of evaluation. It may allow a tactical shot, leave material en prise, or expose your king."
    : cp >= 0.7
      ? "This noticeably worsens your position. The move likely misses an important threat, tactic, or defensive resource."
      : cp >= 0.3
        ? "This is a positional or tactical concession. A stronger move keeps more pressure, improves a piece, or prevents your opponent's plan."
        : "This is a small inaccuracy. The alternative keeps a little more activity or control.";

  return `You played ${san}. Stockfish prefers ${best}. The evaluation swing is about ${cp.toFixed(2)} pawns. ${why} Replay the position and look for forcing moves, undefended pieces, checks, captures and threats before choosing.`;
}

/* ----------------------------- Chess.com import ----------------------------- */

async function loadGames(username) {
  const status = $("#importStatus");
  if (status) status.textContent = "Connecting to Chess.com public archives…";

  const r = await fetch(ARCHIVE + encodeURIComponent(username.toLowerCase()) + "/games/archives");
  if (!r.ok) throw new Error(r.status === 404 ? "Player or public game archives not found." : `Chess.com request failed (${r.status}).`);

  const data = await r.json();
  const archives = Array.isArray(data.archives) ? data.archives : [];
  if (!archives.length) throw new Error("No public game archives found.");

  const collected = [];
  const recent = archives.slice(-12).reverse();

  for (let i = 0; i < recent.length; i++) {
    if (status) status.textContent = `Importing archive ${i + 1}/${recent.length}…`;
    try {
      const ar = await fetch(recent[i]);
      if (ar.ok) {
        const d = await ar.json();
        collected.push(...(d.games || []));
      }
    } catch (e) {
      console.warn(e);
    }
  }

  return collected.sort((a, b) => (b.end_time || 0) - (a.end_time || 0)).slice(0, 500);
}

async function handleImport(e) {
  e.preventDefault();
  const username = $("#username")?.value.trim();
  if (!username) return;

  const btn = e.submitter || $("#usernameForm")?.querySelector('[type="submit"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Importing…";
  }

  try {
    const imported = await loadGames(username);
    if (!imported.length) throw new Error("No games found in the most recent 12 archives.");

    games = imported;
    window.playerName = username;
    saveUsername(username);
    safeText("#profileName", username);
    $("#connectPanel")?.classList.add("hidden");
    $("#dashboard")?.classList.remove("hidden");
    renderDashboard();
    safeText("#importStatus", `Imported ${games.length} games.`);
    if ($("#importStatus")) $("#importStatus").style.color = "";
    buildChickenWidget();
  } catch (err) {
    safeText("#importStatus", err.message);
    if ($("#importStatus")) $("#importStatus").style.color = "var(--red)";
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Import games <span>↗</span>';
    }
  }
}

if ($("#usernameForm")) $("#usernameForm").addEventListener("submit", handleImport);

function restoreUsername() {
  const saved = getSavedUsername();
  if (saved && $("#username") && $("#usernameForm")) {
    $("#username").value = saved;
    setTimeout(() => $("#usernameForm")?.requestSubmit(), 0);
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", restoreUsername);
else restoreUsername();

/* ----------------------------- Dashboard ----------------------------- */

function renderDashboard() {
  const stats = games.map(g => ({ g, ...resultFor(g, window.playerName) }));
  const w = stats.filter(x => x.result === "win").length;
  const d = stats.filter(x => x.result === "draw").length;
  const l = stats.filter(x => x.result === "loss").length;

  safeText("#gamesCount", games.length);
  safeText("#winRate", Math.round(w / (games.length || 1) * 100) + "%");
  safeText("#recordText", `${w} wins · ${d} draws · ${l} losses`);

  const whites = stats.filter(x => x.white).length;
  safeText("#favColor", whites > games.length / 2 ? "White" : whites < games.length / 2 ? "Black" : "Even");

  if ($("#resultsBars")) {
    $("#resultsBars").innerHTML = stats.slice(0, 24).reverse().map((x, i) =>
      `<div class="bar-group"><div class="bar ${x.result}" style="height:${x.result === "win" ? 78 : x.result === "draw" ? 42 : 24}%"></div><small>${i + 1}</small></div>`
    ).join("");
  }

  renderOpeningSummary(stats);

  if ($("#focusList")) {
    $("#focusList").innerHTML = `
      <div class="focus-item"><b>Opening weaknesses</b><small>See which named openings give you the most trouble.</small></div>
      <div class="focus-item"><b>Critical decisions</b><small>Find real mistakes and compare your move with Stockfish's best move.</small></div>
      <div class="focus-item"><b>Personal practice</b><small>Turn your own mistakes into repeatable exercises.</small></div>
      <div class="focus-item" style="margin-top:16px">
        <h3>♟ Mass Game Analysis</h3>
        <p class="muted">Analyse up to your 100 most recent games, with live progress.</p>
        <button class="primary" id="massAnalyseButton" onclick="massAnalyse()" style="width:100%;padding:14px">✦ Analyse Last 100 Games</button>
        <p class="muted" id="massAnalyseProgress" aria-live="polite">Stockfish ${engineReady ? "is ready." : "is starting…"}</p>
        <div style="height:8px;background:var(--border,#333);border-radius:8px;overflow:hidden">
          <div id="massAnalysisBar" style="height:100%;width:0%;background:#22c55e;transition:width .2s"></div>
        </div>
      </div>`;
  }

  renderGames();
}

function renderOpeningSummary(stats) {
  const counts = {};
  stats.forEach(x => {
    const name = pgnOpening(x.g.pgn || "");
    counts[name] ??= { n:0, w:0, l:0, d:0 };
    counts[name].n++;
    counts[name][x.result === "win" ? "w" : x.result === "loss" ? "l" : "d"]++;
  });

  const sorted = Object.entries(counts).sort((a, b) => (a[1].w / a[1].n) - (b[1].w / b[1].n));

  if ($("#openingReport")) {
    $("#openingReport").innerHTML = sorted.slice(0, 6).map(([name, v]) =>
      `<div class="opening-row"><b>${escapeHTML(name)}</b><small>${v.n} games · ${Math.round(v.w / v.n * 100)}% wins · ${v.w}W ${v.d}D ${v.l}L</small></div>`
    ).join("") || '<p class="muted">No opening data in PGN headers.</p>';
  }
}

function renderGames() {
  const target = $("#gamesTable");
  if (!target) return;

  const filter = $("#gameFilter")?.value || "all";

  target.innerHTML = games.map((g, i) => ({ g, i, ...resultFor(g, window.playerName) }))
    .filter(x => filter === "all" || x.result === filter)
    .slice(0, 100)
    .map(x => `
      <tr>
        <td><b>${escapeHTML(x.opponent)}</b><br><small>${new Date((x.g.end_time || 0) * 1000).toLocaleDateString()}</small></td>
        <td>${x.white ? "White" : "Black"}</td>
        <td class="result-${x.result}">${x.result.toUpperCase()}</td>
        <td>${escapeHTML(pgnOpening(x.g.pgn || ""))}</td>
        <td><button class="action-btn" onclick="openGame(${x.i})">Inspect ↗</button></td>
      </tr>`
    ).join("") || '<tr><td colspan="5" class="muted">No games match this filter.</td></tr>';
}

$("#gameFilter")?.addEventListener("change", renderGames);

/* ----------------------------- Board renderer ----------------------------- */

function renderMoveBoard(fen, move = null, flip = false, interactive = false) {
  let board;
  try { board = new Chess(fen); }
  catch { board = new Chess(); }

  const matrix = board.board();
  const target = move?.uci?.slice(2, 4);
  const category = move?.category;
  let html = "";

  for (let dr = 0; dr < 8; dr++) {
    for (let dc = 0; dc < 8; dc++) {
      const row = flip ? 7 - dr : dr;
      const col = flip ? 7 - dc : dc;
      const p = matrix[row][col];
      const sq = "abcdefgh"[col] + (8 - row);
      const hi = sq === target;
      const key = p ? p.color + p.type.toUpperCase() : "";

      const piece = p ? `
        <img src="${PIECE_BASE}${key}.svg"
          alt="${p.color === "w" ? "White" : "Black"} ${p.type}"
          draggable="false"
          onerror="this.style.display='none';this.nextElementSibling.style.display='block'"
          style="width:88%;height:88%;object-fit:contain;z-index:2;pointer-events:none;filter:drop-shadow(0 1px 2px #0005)">
        <span style="display:none;font-size:clamp(22px,6vw,42px);z-index:2">
          ${p.color === "w"
            ? ({k:"♔",q:"♕",r:"♖",b:"♗",n:"♘",p:"♙"}[p.type])
            : ({k:"♚",q:"♛",r:"♜",b:"♝",n:"♞",p:"♟︎"}[p.type])}
        </span>` : "";

      html += `
        <div class="eg-square" data-square="${sq}" style="
          position:relative;display:flex;align-items:center;justify-content:center;
          min-width:0;min-height:0;overflow:hidden;
          background:${hi ? "rgba(244,190,45,.58)" : "transparent"};
          box-shadow:${hi ? "inset 0 0 0 3px #f4be2d" : "none"};
          cursor:${interactive ? "pointer" : "default"}">
          ${piece}
          ${hi && category ? `
            <span style="position:absolute;top:2%;right:2%;width:28%;height:28%;
              min-width:16px;min-height:16px;display:grid;place-items:center;
              border-radius:50%;background:${categoryColors[category]};color:#111;
              border:2px solid white;font-size:clamp(10px,2.4vw,15px);
              font-weight:900;z-index:4">${moveIcons[category]}</span>` : ""}
        </div>`;
    }
  }

  return `
    <div class="eg-board" style="position:relative;width:100%;max-width:440px;
      aspect-ratio:1;margin:0 auto;border-radius:5px;overflow:hidden;
      box-shadow:0 8px 24px #0005;background:#fff">
      <img src="${BOARD_IMAGE}" alt="Chessboard" draggable="false"
        onerror="this.style.display='none';this.parentElement.style.background='repeating-conic-gradient(#eee 0% 25%,#555 0% 50%) 50% / 25% 25%'"
        style="position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none">
      <div class="eg-board-grid" style="position:absolute;inset:0;display:grid;
        grid-template-columns:repeat(8,minmax(0,1fr));
        grid-template-rows:repeat(8,minmax(0,1fr))">${html}</div>
    </div>`;
}

/* ----------------------------- Full game analysis ----------------------------- */

async function analysePGN(pgn, progress, depth = 10) {
  if (!engineReady) throw new Error("Stockfish is still starting.");

  const sans = loadPGN(pgn);
  const replay = new Chess();
  const rows = [];

  for (let i = 0; i < sans.length; i++) {
    const beforeFen = replay.fen();
    const played = replay.move(sans[i]);
    if (!played) continue;

    const afterFen = replay.fen();
    const uci = moveUci(played);
    if (progress) progress(i + 1, sans.length);

    const before = await evaluatePosition(beforeFen, depth);
    const after = await evaluatePosition(afterFen, depth);
    const beforeScore = scoreToCp(before.score);
    const afterScore = -scoreToCp(after.score);
    const loss = Math.max(0, (beforeScore - afterScore) / 100);

    rows.push({
      number:i+1,color:played.color,san:played.san,uci,beforeFen,afterFen,
      bestmove:before.bestmove,loss,
      category:classifyMove(loss, before.bestmove === uci)
    });

    await yieldUI();
  }

  return rows;
}

function countList(rows, color) {
  const counts = Object.fromEntries(moveCategories.map(c => [c, 0]));
  rows.filter(m => m.color === color).forEach(m => counts[m.category]++);

  return moveCategories.map(c => `
    <div style="display:flex;justify-content:space-between;padding:8px;
      border-bottom:1px solid var(--border,#333);color:${categoryColors[c]}">
      <span>${moveIcons[c]} ${c}</span><b>${counts[c]}</b>
    </div>`).join("");
}
function renderReview(gameIndex, rows, selected = 0) {
  const game = games[gameIndex];
  const info = resultFor(game, window.playerName);
  const mineColor = info.white ? "w" : "b";
  const opp = mineColor === "w" ? "b" : "w";
  const current = rows[selected];

  currentReviewRows = rows;
  currentReviewGame = gameIndex;

  const fen = current ? current.afterFen : (rows[0]?.beforeFen || new Chess().fen());

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">ENDGAME · GAME REVIEW</div>
      <h2>${escapeHTML(game.white?.username)} vs ${escapeHTML(game.black?.username)}</h2>
      <p class="muted">${escapeHTML(pgnOpening(game.pgn || ""))} · ${rows.length} moves evaluated</p>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:15px;margin:20px 0">
        <div class="focus-item">
          <h3>You</h3>
          <h2>${getAccuracy(rows.filter(m => m.color === mineColor)).toFixed(1)}%</h2>
          <small>Estimated accuracy</small>
          ${countList(rows, mineColor)}
        </div>
        <div class="focus-item">
          <h3>${escapeHTML(info.opponent)}</h3>
          <h2>${getAccuracy(rows.filter(m => m.color === opp)).toFixed(1)}%</h2>
          <small>Estimated accuracy</small>
          ${countList(rows, opp)}
        </div>
      </div>

      <h3>Position review</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px;align-items:start">
        <div>
          <div id="reviewBoard">${renderMoveBoard(fen, current, !info.white)}</div>
          <div style="display:flex;justify-content:space-between;margin:12px 0">
            <button class="action-btn" id="previousMove" ${selected === 0 ? "disabled" : ""}>← Back</button>
            <button class="action-btn" id="nextMove" ${selected >= rows.length - 1 ? "disabled" : ""}>Forward →</button>
          </div>
          <div class="focus-item" id="selectedMoveInfo">
            ${current ? `
              <h3>Move ${current.number} · ${escapeHTML(current.san)}</h3>
              <h3 style="color:${categoryColors[current.category]}">${moveIcons[current.category]} ${current.category}</h3>
              <p>Best move: <b>${escapeHTML(current.bestmove || "Unavailable")}</b></p>
              <p>Estimated loss: ${current.loss.toFixed(2)} pawns</p>
              <p>${escapeHTML(describeMistake(current))}</p>
              <button class="primary" onclick="startTrainerFromMove(${gameIndex},${selected})">Practise this position</button>
            ` : "No moves available."}
          </div>
        </div>

        <div>
          <h3>Move list</h3>
          <div style="max-height:520px;overflow:auto;border:1px solid var(--border,#333);border-radius:8px">
            ${rows.map((m, i) => `
              <button class="review-move" data-move="${i}" style="
                display:flex;justify-content:space-between;gap:8px;width:100%;
                padding:10px;border:0;border-bottom:1px solid var(--border,#333);
                background:${i === selected ? "var(--panel,#333)" : "transparent"};
                color:inherit;text-align:left">
                <span>${m.number}. ${m.color === mineColor ? "You" : "Opponent"} · <b>${escapeHTML(m.san)}</b></span>
                <b style="color:${categoryColors[m.category]}">${moveIcons[m.category]} ${m.category}</b>
              </button>`).join("")}
          </div>
        </div>
      </div>

      <button class="action-btn" style="margin-top:18px" onclick="openGame(${gameIndex})">← Back to game</button>
    </div>`;

  const go = i => {
    if (i >= 0 && i < rows.length) renderReview(gameIndex, rows, i);
  };

  $("#previousMove")?.addEventListener("click", () => go(selected - 1));
  $("#nextMove")?.addEventListener("click", () => go(selected + 1));
  $$(".review-move").forEach(b => b.addEventListener("click", () => go(Number(b.dataset.move))));
}

window.openGame = i => {
  const g = games[i];
  if (!g) return;

  showTab("games");

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">GAME INSPECTOR</div>
      <h2>${escapeHTML(g.white?.username)} vs ${escapeHTML(g.black?.username)}</h2>
      <p class="muted">${escapeHTML(pgnOpening(g.pgn || ""))} · ${new Date((g.end_time || 0) * 1000).toLocaleString()}</p>
      <button class="primary" id="analyseButton">Deep Analyse with Stockfish</button>
      <p class="muted" id="analysisProgress">Stockfish ${engineReady ? "ready" : "starting…"}</p>
    </div>`;

  $("#analyseButton").addEventListener("click", () => window.analyseGame(i));
};

window.analyseGame = async i => {
  const btn = $("#analyseButton");
  const p = $("#analysisProgress");
  if (!btn || !p) return;

  btn.disabled = true;
  btn.textContent = "Analysing…";

  try {
    const rows = await analysePGN(
      games[i].pgn,
      (n, t) => p.textContent = `Evaluating move ${n}/${t}…`,
      10
    );
    renderReview(i, rows, 0);
  } catch (e) {
    p.textContent = e.message;
    btn.disabled = false;
    btn.textContent = "Try again";
  }
};

/* ----------------------------- Mass analysis ----------------------------- */

async function analyseOwnMoves(pgn, mineColor, onMove, depth = 7) {
  const sans = loadPGN(pgn);
  const replay = new Chess();
  const rows = [];

  for (let i = 0; i < sans.length; i++) {
    const beforeFen = replay.fen();
    const played = replay.move(sans[i]);
    if (!played) continue;

    const afterFen = replay.fen();
    const uci = moveUci(played);

    if (played.color === mineColor) {
      if (onMove) onMove(rows.length + 1);

      const before = await evaluatePosition(beforeFen, depth);
      const after = await evaluatePosition(afterFen, depth);
      const loss = Math.max(0, (scoreToCp(before.score) + scoreToCp(after.score)) / 100);

      rows.push({
        number:i+1,color:played.color,san:played.san,uci,beforeFen,afterFen,
        bestmove:before.bestmove,loss,
        category:classifyMove(loss, before.bestmove === uci)
      });

      await yieldUI();
    }
  }

  return rows;
}

window.massAnalyse = async () => {
  if (massAnalysisRunning) return;
  if (!engineReady) {
    alert("Stockfish is still starting. Wait a moment and try again.");
    return;
  }
  if (!games.length) {
    alert("Import your Chess.com games first.");
    return;
  }

  massAnalysisRunning = true;

  const batch = games.slice(0, 100);
  const results = [];
  const btn = $("#massAnalyseButton");
  const progress = $("#massAnalyseProgress");
  const bar = $("#massAnalysisBar");

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Scanning…";
  }
  if (bar) bar.style.width = "0%";

  try {
    for (let i = 0; i < batch.length; i++) {
      const game = batch[i];
      const info = resultFor(game, window.playerName);
      const color = info.white ? "w" : "b";

      if (progress) progress.textContent = `Game ${i + 1}/${batch.length} · ${info.opponent} · starting`;
      await yieldUI();

      try {
        const rows = await analyseOwnMoves(game.pgn, color, n => {
          if (progress) progress.textContent = `Game ${i + 1}/${batch.length} · ${info.opponent} · your move ${n}`;
        }, 7);

        const counts = Object.fromEntries(moveCategories.map(c => [c, 0]));
        rows.forEach(m => counts[m.category]++);

        const mistakes = rows.filter(m =>
          ["Inaccuracy", "Mistake", "Blunder", "Missed win"].includes(m.category)
        );

        results.push({
          gameIndex:games.indexOf(game),
          opening:pgnOpening(game.pgn || ""),
          result:info.result,
          opponent:info.opponent,
          accuracy:getAccuracy(rows),
          counts,
          mistakes,
          moves:rows.length
        });
      } catch (e) {
        console.warn("Skipped game", i, e);
      }

      if (bar) bar.style.width = `${(i + 1) / batch.length * 100}%`;
      await yieldUI();
    }

    massAnalysisResults = results;
    mistakeQueue = results.flatMap(r =>
      r.mistakes.map(m => ({
        ...m,
        gameIndex:r.gameIndex,
        opponent:r.opponent,
        opening:r.opening
      }))
    ).sort((a, b) => b.loss - a.loss);

    renderMassResults(results);
    if (progress) progress.textContent = `Finished: ${results.length} games analysed.`;
  } catch (e) {
    if (progress) progress.textContent = e.message;
  } finally {
    massAnalysisRunning = false;
    const b = $("#massAnalyseButton");
    if (b) {
      b.disabled = false;
      b.textContent = "✦ Analyse Last 100 Games";
    }
  }
};

function renderMassResults(results) {
  const total = results.length;
  const all = results.flatMap(r => r.mistakes);
  const sum = results.reduce((s, r) => s + r.moves, 0);
  const counts = Object.fromEntries(moveCategories.map(c =>
    [c, results.reduce((s, r) => s + r.counts[c], 0)]
  ));
  const avg = total ? results.reduce((s, r) => s + r.accuracy, 0) / total : 0;

  const opening = {};
  results.forEach(r => {
    opening[r.opening] ??= { n:0, loss:0, mistakes:0 };
    opening[r.opening].n++;
    opening[r.opening].loss += r.accuracy;
    opening[r.opening].mistakes += r.mistakes.length;
  });

  const weak = Object.entries(opening)
    .filter(([, v]) => v.n >= 2)
    .map(([name, v]) => ({ name, ...v, accuracy:v.loss / v.n }))
    .sort((a, b) => a.accuracy - b.accuracy)
    .slice(0, 8);

  const worst = all.sort((a, b) => b.loss - a.loss).slice(0, 20);

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">ENDGAME · WEAKNESS REPORT</div>
      <h2>What is costing you games.</h2>
      <p class="muted">Stockfish depth 7 · Your moves only · Estimated engine accuracy (not Chess.com accuracy).</p>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin:20px 0">
        <div class="focus-item"><small>Games analysed</small><h2>${total}</h2></div>
        <div class="focus-item"><small>Average accuracy</small><h2>${avg.toFixed(1)}%</h2></div>
        <div class="focus-item"><small>Mistakes + blunders</small><h2>${counts.Mistake + counts.Blunder}</h2></div>
        <div class="focus-item"><small>Inaccuracies</small><h2>${counts.Inaccuracy}</h2></div>
      </div>

      <p class="muted">${sum.toLocaleString()} of your moves evaluated. The list below contains actual positions from your games.</p>

      <h3>Move breakdown</h3>
      <div class="focus-item">
        ${moveCategories.map(c => `
          <div style="display:flex;justify-content:space-between;padding:8px;border-bottom:1px solid var(--border,#333);color:${categoryColors[c]}">
            <span>${moveIcons[c]} ${c}</span><b>${counts[c]}</b>
          </div>`).join("")}
      </div>

      <h3 style="margin-top:24px">Examples of mistakes from your games</h3>
      ${worst.length ? worst.map((m, i) => `
        <div class="focus-item" style="margin:12px 0">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <b>${escapeHTML(m.opponent)} · ${escapeHTML(m.opening)}</b>
            <b style="color:${categoryColors[m.category]}">${m.category} · −${m.loss.toFixed(2)}</b>
          </div>
          <p>You played <b>${escapeHTML(m.san)}</b>; Stockfish preferred <b>${escapeHTML(m.bestmove || "unavailable")}</b>.</p>
          <p class="muted">${escapeHTML(describeMistake(m))}</p>
          <button class="action-btn" onclick="openMistakeInGame(${m.gameIndex},${m.number - 1})">See position & review ↗</button>
          <button class="action-btn" onclick="addMistakeToTrainer(${i})">Practise this mistake</button>
        </div>`).join("") : '<p class="muted">No significant mistakes were detected in the analysed moves.</p>'}

      <h3 style="margin-top:24px">Opening struggles</h3>
      ${weak.length ? weak.map(o => `
        <div class="opening-row">
          <b>${escapeHTML(o.name)}</b>
          <small>${o.n} games · ${o.accuracy.toFixed(1)}% average estimated accuracy · ${o.mistakes} inaccuracies/mistakes/blunders</small>
        </div>`).join("") : '<p class="muted">Not enough repeated opening samples yet.</p>'}

      <button class="primary" onclick="showTab('trainer')" style="margin-top:20px">Train these mistakes</button>
    </div>`;
}

window.openMistakeInGame = async (gameIndex, ply) => {
  try {
    const rows = await analysePGN(games[gameIndex].pgn, null, 8);
    const idx = rows.findIndex(r => r.number === ply + 1);
    showTab("games");
    renderReview(gameIndex, rows, Math.max(0, idx));
  } catch (e) {
    alert(e.message);
  }
};

window.addMistakeToTrainer = i => {
  const m = mistakeQueue[i];
  if (!m) return;
  trainerQueueSet([m]);
  showTab("trainer");
};

/* ----------------------------- Mistake trainer ----------------------------- */

function trainerQueueSet(items) {
  mistakeQueue = items.slice();
  trainerIndex = 0;
  trainerSolved = false;
  renderTrainer();
}

window.startTrainerFromMove = (gameIndex, rowIndex) => {
  const row = currentReviewRows[rowIndex];
  if (!row) return;

  const item = {
    ...row,
    gameIndex,
    opponent:resultFor(games[gameIndex], window.playerName).opponent,
    opening:pgnOpening(games[gameIndex].pgn || "")
  };

  trainerQueueSet([item]);
  showTab("trainer");
};

function renderTrainer() {
  const m = mistakeQueue[trainerIndex];

  if (!m) {
    $("#tabContent").innerHTML = `
      <div class="tab-panel">
        <h2>Mistake trainer</h2>
        <p>No mistakes loaded yet. Run Mass Analysis or open a game review and select “Practise this position”.</p>
        <button class="primary" onclick="showTab('overview')">Go to dashboard</button>
      </div>`;
    return;
  }

  trainerSolved = false;
  const chess = new Chess(m.beforeFen);

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">PERSONALISED MISTAKE TRAINER</div>
      <h2>Find the better move.</h2>
      <p class="muted">From your game against ${escapeHTML(m.opponent || "your opponent")} · ${escapeHTML(m.opening || "")}</p>

      <div class="focus-item">
        <b>Original move:</b> ${escapeHTML(m.san)} ·
        <b style="color:${categoryColors[m.category]}">${m.category}</b>
        <p class="muted">Find a stronger move in this exact position. Click a piece, then a destination square.</p>
      </div>

      <div id="trainerBoard">${renderMoveBoard(m.beforeFen, null, false, true)}</div>
      <p id="trainerFeedback" class="muted" aria-live="polite">Your turn. Find the best move.</p>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <button class="action-btn" id="trainerHint">Hint</button>
        <button class="action-btn" id="trainerSolution">Show best move</button>
        <button class="primary" id="trainerNext">Next mistake</button>
      </div>
    </div>`;

  let selected = null;
  const legal = chess.moves({ verbose:true });
  const grid = $("#trainerBoard .eg-board-grid");

  grid?.addEventListener("click", async e => {
    if (trainerSolved) return;

    const cell = e.target.closest("[data-square]");
    if (!cell) return;

    const sq = cell.dataset.square;
    const piece = chess.get(sq);

    if (!selected) {
      if (piece && piece.color === chess.turn()) {
        selected = sq;
        $("#trainerFeedback").textContent = `Selected ${sq}. Choose a destination.`;
      }
      return;
    }

    const move = legal.find(x => x.from === selected && x.to === sq);

    if (!move) {
      selected = piece && piece.color === chess.turn() ? sq : null;
      $("#trainerFeedback").textContent = selected ? `Selected ${sq}. Choose a destination.` : "That is not a legal move.";
      return;
    }

    const uci = move.from + move.to + (move.promotion || "");
    const best = (m.bestmove || "").slice(0, 4);

    if (uci === best) {
      trainerSolved = true;
      $("#trainerFeedback").innerHTML = `<b style="color:#22c55e">Correct!</b> Stockfish's best move is ${escapeHTML(m.bestmove)}. You found the engine move.`;
      $("#trainerBoard").innerHTML = renderMoveBoard(chess.fen(), { uci, category:"Best" });
      return;
    }

    const trial = new Chess(m.beforeFen);
    trial.move(move);
    const ev = await evaluatePosition(trial.fen(), 8).catch(() => null);

    $("#trainerFeedback").textContent = `Not the engine's top choice. ${ev?.score ? "Try to improve the position further." : "Look for checks, captures and threats."}`;
    selected = null;
  });

  $("#trainerHint")?.addEventListener("click", () => {
    $("#trainerFeedback").textContent = `Hint: Stockfish's top move begins with ${String(m.bestmove || "").slice(0, 2)}. Look for forcing moves.`;
  });

  $("#trainerSolution")?.addEventListener("click", () => {
    $("#trainerFeedback").innerHTML = `Best move: <b>${escapeHTML(m.bestmove || "unknown")}</b>. ${escapeHTML(describeMistake(m))}`;
    trainerSolved = true;
  });

  $("#trainerNext")?.addEventListener("click", () => {
    trainerIndex++;
    if (trainerIndex >= mistakeQueue.length) trainerIndex = 0;
    renderTrainer();
  });
}
/* ----------------------------- Opening lab ----------------------------- */

function openingStats() {
  const map = {};

  games.forEach(g => {
    const info = resultFor(g, window.playerName);
    const name = pgnOpening(g.pgn || "");

    map[name] ??= { name, games:0, wins:0, losses:0, draws:0 };
    map[name].games++;
    map[name][info.result === "win" ? "wins" : info.result === "loss" ? "losses" : "draws"]++;
  });

  return Object.values(map)
    .map(o => ({ ...o, score:(o.wins + o.draws * 0.5) / o.games * 100 }))
    .sort((a, b) => a.score - b.score);
}

function renderOpeningLab() {
  const stats = openingStats();

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">OPENING LAB · YOUR GAMES + PUBLIC EXPLORER</div>
      <h2>Your opening repertoire.</h2>
      <p class="muted">Opening names are read from Chess.com PGN headers and ECO URL metadata when available. Results update whenever you import more games.</p>

      <h3>Openings you struggle against</h3>
      ${stats.length ? stats.slice(0, 12).map(o => `
        <div class="opening-row">
          <b>${escapeHTML(o.name)}</b>
          <small>${o.games} games · ${o.score.toFixed(0)}% score · ${o.wins}W ${o.draws}D ${o.losses}L</small>
        </div>`).join("") : '<p class="muted">Import games to build your opening report.</p>'}

      <h3 style="margin-top:24px">Look up an opening to practise</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px">
        <input id="openingSearch" list="openingSuggestions" placeholder="e.g. Caro-Kann Defense">
        <datalist id="openingSuggestions">
          ${POPULAR_OPENINGS.map(x => `<option value="${escapeHTML(x)}">`).join("")}
        </datalist>
        <button class="primary" id="openingSearchButton">Load opening</button>
      </div>

      <div id="openingLookupResults" class="focus-item" style="margin-top:14px">
        <p class="muted">Choose an opening to explore master-game moves and set up Stockfish practice.</p>
      </div>

      <h3 style="margin-top:24px">Stockfish practice level</h3>
      <label for="practiceLevel">Engine strength (1 easiest – 20 strongest)</label>
      <input id="practiceLevel" type="range" min="1" max="20" value="${practiceLevel}">
      <p class="muted" id="practiceLevelLabel">Level ${practiceLevel}</p>
      <div id="openingPractice"></div>
    </div>`;

  $("#openingSearchButton")?.addEventListener("click", () => searchOpening($("#openingSearch").value));

  $("#practiceLevel")?.addEventListener("input", e => {
    practiceLevel = Number(e.target.value);
    safeText("#practiceLevelLabel", `Level ${practiceLevel}`);
  });
}

async function searchOpening(name) {
  name = (name || "").trim();
  if (!name) return;

  const out = $("#openingLookupResults");
  out.innerHTML = `<p>Finding opening moves for ${escapeHTML(name)}…</p>`;

  const found = games.find(g => pgnOpening(g.pgn || "").toLowerCase() === name.toLowerCase());
  let pgn = found?.pgn || "";

  if (!pgn) {
    const norm = name.toLowerCase();
    const eco = Object.entries(ECO_NAMES).find(([, v]) => v.toLowerCase() === norm)?.[0];
    const byEco = eco ? games.find(g => pgnHeaders(g.pgn || "").ECO === eco) : null;
    if (byEco) pgn = byEco.pgn;
  }

  if (pgn) {
    const c = new Chess();
    try { c.load_pgn(pgn); } catch {}
    practiceOpeningMoves = c.history({ verbose:true }).slice(0, 16).map(m => ({
      san:m.san, from:m.from, to:m.to, promotion:m.promotion
    }));
  } else {
    practiceOpeningMoves = [];
    const line = OPENING_LINES[name.toLowerCase()];

    if (line) {
      const c = new Chess();
      for (const san of line.split(/\s+/)) {
        const mv = c.move(san);
        if (!mv) break;
        practiceOpeningMoves.push({
          san:mv.san, from:mv.from, to:mv.to, promotion:mv.promotion
        });
      }
    }
  }

  let explorerHTML = "";

  try {
    const r = await fetch(
      OPENING_API + "?variant=standard&fen=" + encodeURIComponent(new Chess().fen()) + "&moves=12"
    );

    if (r.ok) {
      const d = await r.json();
      explorerHTML = (d.moves || []).slice(0, 10).map(m => `
        <button class="action-btn opening-move" data-san="${escapeHTML(m.san)}">
          ${escapeHTML(m.san)} · ${m.white + m.draws + m.black} master games
        </button>`).join(" ");
    }
  } catch {}

  out.innerHTML = `
    <b>${escapeHTML(name)}</b>
    <p class="muted">
      ${pgn
        ? "Found a matching line in your imported Chess.com PGN."
        : "No exact PGN line found in your imported games. You can still start from the standard position and play against Stockfish."}
    </p>
    ${practiceOpeningMoves.length ? `<p>Line: ${practiceOpeningMoves.map(m => m.san).join(" ")}</p>` : ""}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="primary" id="startOpeningPractice">Practise this opening vs Stockfish</button>
      <button class="action-btn" id="startFreePractice">Start from initial position</button>
    </div>
    <p class="muted" style="margin-top:12px">Popular master moves from the initial position (explorer sample):</p>
    ${explorerHTML || '<small class="muted">Public explorer data unavailable right now.</small>'}`;

  $("#startOpeningPractice")?.addEventListener("click", () => startOpeningPractice(practiceOpeningMoves));
  $("#startFreePractice")?.addEventListener("click", () => startOpeningPractice([]));

  $$(".opening-move").forEach(b => b.addEventListener("click", () => {
    const c = new Chess();
    const mv = c.move(b.dataset.san);
    if (mv) startOpeningPractice([{ san:mv.san, from:mv.from, to:mv.to }]);
  }));
}

function startOpeningPractice(line) {
  practiceGame = new Chess();
  const applied = [];

  for (const item of (line || [])) {
    const m = practiceGame.move(item.san);
    if (!m) break;
    applied.push(m);
  }

  practiceOpeningMoves = applied.map(m => ({
    san:m.san, from:m.from, to:m.to
  }));

  practiceHumanColor = practiceGame.turn();
  renderPracticeBoard();
}

function renderPracticeBoard() {
  const host = $("#openingPractice");
  if (!host || !practiceGame) return;

  host.innerHTML = `
    <div class="focus-item" style="margin-top:14px">
      <h3>Play against Stockfish · Level ${practiceLevel}</h3>
      <p class="muted">
        ${practiceGame.turn() === "w" ? "White" : "Black"} to move.
        You play ${practiceHumanColor === "w" ? "White" : "Black"}.
      </p>
      <div id="practiceBoard">${renderMoveBoard(practiceGame.fen(), null, false, true)}</div>
      <p id="practiceStatus" class="muted">Select a piece and destination square.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="action-btn" id="practiceReset">Restart</button>
        <button class="action-btn" id="practiceUndo">Undo</button>
      </div>
    </div>`;

  let selected = null;

  $("#practiceBoard .eg-board-grid")?.addEventListener("click", async e => {
    if (practiceGame.turn() !== practiceHumanColor || practiceGame.game_over()) return;

    const cell = e.target.closest("[data-square]");
    if (!cell) return;

    const sq = cell.dataset.square;
    const p = practiceGame.get(sq);

    if (!selected) {
      if (p && p.color === practiceHumanColor) {
        selected = sq;
        safeText("#practiceStatus", `Selected ${sq}. Choose a destination.`);
      }
      return;
    }

    const move = practiceGame.move({ from:selected, to:sq, promotion:"q" });

    if (!move) {
      selected = p && p.color === practiceHumanColor ? sq : null;
      safeText("#practiceStatus", "Illegal move. Select a legal destination.");
      return;
    }

    selected = null;
    renderPracticeBoard();

    if (practiceGame.game_over()) {
      safeText("#practiceStatus", "Game over.");
      return;
    }

    safeText("#practiceStatus", "Stockfish is thinking…");

    try {
      const result = await evaluatePosition(
        practiceGame.fen(),
        Math.max(4, Math.round(practiceLevel / 2) + 4),
        practiceLevel
      );

      const uci = result.bestmove;

      if (uci && uci !== "(none)") {
        const reply = practiceGame.move({
          from:uci.slice(0, 2),
          to:uci.slice(2, 4),
          promotion:uci[4] || "q"
        });

        renderPracticeBoard();
        safeText("#practiceStatus", reply ? `Stockfish played ${reply.san}.` : "Engine returned an invalid move.");
      }
    } catch (err) {
      safeText("#practiceStatus", err.message);
    }
  });

  $("#practiceReset")?.addEventListener("click", () => startOpeningPractice(practiceOpeningMoves));

  $("#practiceUndo")?.addEventListener("click", () => {
    practiceGame.undo();
    practiceGame.undo();
    renderPracticeBoard();
  });
}

/* ----------------------------- Public explorer ----------------------------- */

window.lookupOpening = async () => {
  const out = $("#openingResults");
  const fen = $("#fenInput")?.value.trim();
  if (!out || !fen) return;

  out.innerHTML = '<p class="muted">Looking up public master-game statistics…</p>';

  try {
    const r = await fetch(
      OPENING_API + "?variant=standard&fen=" + encodeURIComponent(fen) + "&moves=12"
    );

    if (!r.ok) throw new Error("Explorer request failed");

    const d = await r.json();
    const total = (d.white || 0) + (d.draws || 0) + (d.black || 0);

    out.innerHTML = `
      <p class="muted">
        Master-game sample: ${total.toLocaleString()} games ·
        White ${d.white || 0} · Draws ${d.draws || 0} · Black ${d.black || 0}
      </p>
      ${(d.moves || []).slice(0, 20).map(m => `
        <div class="opening-row">
          <b>${escapeHTML(m.san)}</b>
          <small>
            ${m.white + m.draws + m.black} games ·
            ${m.white} white wins · ${m.draws} draws · ${m.black} black wins
          </small>
        </div>`).join("") || '<p class="muted">No explorer lines returned.</p>'}`;
  } catch (e) {
    out.innerHTML = `<p class="muted">${escapeHTML(e.message)}</p>`;
  }
};

/* ----------------------------- Tabs ----------------------------- */

function showTab(tab) {
  currentTab = tab;

  $$(".nav").forEach(n => n.classList.toggle("active", n.dataset.tab === tab));
  $("#dashboard")?.classList.toggle("hidden", tab !== "overview" || !games.length);
  $("#tabContent")?.classList.toggle("hidden", tab === "overview");

  const titles = {
    overview:"Your improvement, <em>measured.</em>",
    games:"Game <em>analysis.</em>",
    patterns:"Your recurring <em>patterns.</em>",
    repertoire:"Build your <em>repertoire.</em>",
    trainer:"Train your <em>mistakes.</em>"
  };

  if ($("#pageTitle")) $("#pageTitle").innerHTML = titles[tab] || titles.overview;

  if (tab === "overview") {
    if (!games.length) $("#connectPanel")?.classList.remove("hidden");
    return;
  }

  if (tab === "patterns") {
    if (massAnalysisResults.length) renderMassResults(massAnalysisResults);
    else renderWeaknessPlaceholder();
    return;
  }

  if (tab === "repertoire") {
    renderOpeningLab();
    return;
  }

  if (tab === "trainer") {
    renderTrainer();
    return;
  }

  if (tab === "games") {
    $("#tabContent").innerHTML = `
      <div class="tab-panel">
        <div class="eyebrow">GAME ANALYSIS</div>
        <h2>Choose a game to inspect.</h2>
        <p class="muted">Open a game from the dashboard's imported games table, then run Stockfish analysis.</p>
        <button class="action-btn" onclick="showTab('overview')">← Dashboard</button>
      </div>`;
  }
}

function renderWeaknessPlaceholder() {
  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">WEAKNESS DETECTION</div>
      <h2>Your real recurring weaknesses.</h2>
      <p class="muted">
        Run Mass Analysis on the dashboard. This report will show positions from your games,
        the move you played, Stockfish's better move and why the decision lost evaluation.
      </p>
      <button class="primary" onclick="showTab('overview')">Go to dashboard</button>
    </div>`;
}

$$(".nav").forEach(n => n.addEventListener("click", () => showTab(n.dataset.tab)));

/* ----------------------------- ChessChicken AI ----------------------------- */

function buildChickenWidget() {
  if ($("#chessChickenRoot")) return;

  const style = document.createElement("style");

  style.textContent = `
    #chessChickenRoot{position:fixed;right:22px;bottom:22px;z-index:99999;font-family:inherit}
    #chickenLaunch{display:flex;align-items:center;gap:9px;border:0;border-radius:999px;padding:8px 15px 8px 8px;background:#f4c542;color:#201b0b;font-weight:800;box-shadow:0 5px 22px #0005;cursor:pointer}
    #chickenLaunch img{width:42px;height:42px;object-fit:contain;border-radius:50%;background:#fff}
    #chickenChat{display:none;position:absolute;right:0;bottom:62px;width:min(370px,calc(100vw - 28px));height:min(540px,72vh);background:#151923;color:#f6f7fb;border:1px solid #3a4150;border-radius:16px;box-shadow:0 12px 50px #0009;overflow:hidden;flex-direction:column}
    #chickenChat.open{display:flex}
    #chickenHead{padding:12px 14px;background:#202735;display:flex;align-items:center;gap:9px}
    #chickenHead img{width:38px;height:38px;border-radius:50%;object-fit:contain;background:white}
    #chickenMessages{padding:12px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:10px}
    .cc-msg{padding:10px 12px;border-radius:12px;max-width:92%;white-space:pre-wrap;line-height:1.45;font-size:13px}
    .cc-user{align-self:flex-end;background:#7657d5;color:white}
    .cc-bot{align-self:flex-start;background:#283142;color:#f6f7fb}
    #chickenForm{display:flex;gap:7px;padding:10px;border-top:1px solid #394253}
    #chickenInput{min-width:0;flex:1;padding:10px;border-radius:9px;border:1px solid #465064;background:#0f141d;color:white}
    #chickenSend{border:0;border-radius:9px;padding:0 14px;background:#f4c542;color:#211b09;font-weight:800}
    #chickenTools{display:flex;gap:6px;padding:0 10px 9px;flex-wrap:wrap}
    #chickenTools button{font-size:11px;padding:6px 8px;border-radius:7px;border:1px solid #465064;background:#202735;color:#eee}
  `;

  document.head.appendChild(style);

  const root = document.createElement("div");
  root.id = "chessChickenRoot";

  root.innerHTML = `
    <div id="chickenChat" role="dialog" aria-label="Ask ChessChicken">
      <div id="chickenHead">
        <img src="${CHICKEN_IMAGE}" alt="ChessChicken">
        <div style="flex:1">
          <b>ChessChicken</b>
          <div style="font-size:11px;opacity:.7">Groq AI + Stockfish 19</div>
        </div>
        <button id="chickenClose" aria-label="Close chat" style="background:none;border:0;color:white;font-size:22px">×</button>
      </div>
      <div id="chickenMessages"></div>
      <div id="chickenTools">
        <button type="button" id="chickenAnalyse">Analyse current position</button>
        <button type="button" id="chickenWeakness">My weaknesses</button>
      </div>
      <form id="chickenForm">
        <input id="chickenInput" placeholder="Ask a chess question…" autocomplete="off">
        <button id="chickenSend" type="submit">Send</button>
      </form>
    </div>
    <button id="chickenLaunch">
      <img src="${CHICKEN_IMAGE}" alt="">
      <span>Ask ChessChicken</span>
    </button>`;

  document.body.appendChild(root);

  $("#chickenLaunch").addEventListener("click", () => {
    $("#chickenChat").classList.add("open");
    $("#chickenInput").focus();
  });

  $("#chickenClose").addEventListener("click", () => $("#chickenChat").classList.remove("open"));
  $("#chickenForm").addEventListener("submit", sendChickenMessage);

  $("#chickenAnalyse").addEventListener("click", () =>
    sendChickenMessage(null, "Analyse the current standard starting position, or ask me to paste a FEN so you can analyse my position.")
  );

  $("#chickenWeakness").addEventListener("click", () =>
    sendChickenMessage(null, buildWeaknessContext())
  );

  addChickenMessage(
    "bot",
    "Hey! I'm ChessChicken 🐔 Ask me about tactics, openings, plans or your own games. I can ask Stockfish to calculate a position too."
  );
}

function addChickenMessage(role, text) {
  const box = $("#chickenMessages");
  if (!box) return;

  const el = document.createElement("div");
  el.className = "cc-msg " + (role === "user" ? "cc-user" : "cc-bot");
  el.textContent = text;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

function buildWeaknessContext() {
  if (!massAnalysisResults.length) {
    return "No mass analysis has been run yet. Explain how the user can run it to get a personal weakness report.";
  }

  const mistakes = mistakeQueue.slice(0, 8).map(m =>
    `${m.opening}: played ${m.san}, engine best ${m.bestmove}, loss ${m.loss.toFixed(2)} pawns`
  ).join("\n");

  return "Summarise my actual chess weaknesses based on these Stockfish results. Give practical training priorities:\n" + mistakes;
}

async function sendChickenMessage(event, preset) {
  if (event) event.preventDefault();

  const input = $("#chickenInput");
  const text = (preset || input?.value || "").trim();
  if (!text) return;

  if (input) input.value = "";
  addChickenMessage("user", text);

  const send = $("#chickenSend");
  if (send) {
    send.disabled = true;
    send.textContent = "…";
  }

  try {
    let engineContext = "";

    const fenMatch = text.match(/(?:FEN:\s*)?([rnbqkpRNBQKP1-8/]+ [wb] [KQkq-]+ [a-h1-8-]+ \d+ \d+)/);

    if (fenMatch && engineReady) {
      const ev = await evaluatePosition(fenMatch[1], 14);
      engineContext = `\nStockfish evaluation for supplied FEN: ${JSON.stringify(ev)}. Score is from side-to-move perspective.`;
    }

    const recentMistakes = mistakeQueue.slice(0, 6).map(m => ({
      opening:m.opening,
      move:m.san,
      best:m.bestmove,
      loss:Number(m.loss.toFixed(2)),
      category:m.category
    }));

    const system = `You are ChessChicken, a friendly but rigorous chess coach. Give accurate, practical explanations. Do not invent engine results or claim to have evaluated a position unless a Stockfish result is supplied. When no FEN is supplied, explain concepts and ask for a FEN/PGN if exact calculation is needed. The user plays Chess.com games under username ${window.playerName || "unknown"}. Use these real user mistake examples when relevant: ${JSON.stringify(recentMistakes)}. Groq is the conversational model; Stockfish is the move calculator. Prefer concise, structured coaching.`;

    chatHistory.push({ role:"user", content:text + engineContext });

    const messages = [
      { role:"system", content:system },
      ...chatHistory.slice(-12)
    ];

    if (!GROQ_API_KEY || GROQ_API_KEY === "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") {
      throw new Error("Add your replacement Groq API key in the GROQ_API_KEY setting near the top of app.js.");
    }

    const response = await fetch(GROQ_ENDPOINT, {
      method:"POST",
      headers:{
        "Content-Type":"application/json",
        "Authorization":"Bearer " + GROQ_API_KEY
      },
      body:JSON.stringify({
        model:GROQ_MODEL,
        messages,
        temperature:0.35,
        max_tokens:900
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || `Groq request failed (${response.status}).`);
    }

    const answer = data.choices?.[0]?.message?.content || "I couldn't produce an answer.";

    chatHistory.push({ role:"assistant", content:answer });
    addChickenMessage("bot", answer);

  } catch (e) {
    addChickenMessage("bot", `I hit a problem: ${e.message}\nCheck your Groq key, model availability and browser network access.`);
  } finally {
    if (send) {
      send.disabled = false;
      send.textContent = "Send";
    }
  }
}

/* ----------------------------- Boot ----------------------------- */

function bootEndgame() {
  if ($("#gameFilter")) renderGames();
  if (games.length) buildChickenWidget();
}

bootEndgame();
