
/* =========================================================
   ENDGAME — CHESS.COM + STOCKFISH 19
   Custom Board · SVG Pieces · Mass Analysis · Weaknesses
   ========================================================= */

let stockfish = null;
let engineReady = false;
let engineQueue = Promise.resolve();

const $ = s => document.querySelector(s);

let games = [];
let currentTab = "overview";
let massAnalysisRunning = false;
let massAnalysisResults = [];

const ARCHIVE = "https://api.chess.com/pub/player/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";

// Supplied chessboard image
const BOARD_IMAGE =
  "https://img.magnific.com/premium-vector/chessboard-black-white-vector-illustration-isolated-white_1418797-61.jpg?semt=ais_hybrid&w=740&q=80";

// Chessnut SVG pieces — Apache 2.0
const PIECE_BASE =
  "https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/chessnut/";

const moveCategories = [
  "Brilliant", "Great", "Best", "Excellent", "Good",
  "Inaccuracy", "Mistake", "Blunder", "Missed win"
];

const moveIcons = {
  "Brilliant": "✦",
  "Great": "⬆",
  "Best": "★",
  "Excellent": "✓",
  "Good": "●",
  "Inaccuracy": "△",
  "Mistake": "!",
  "Blunder": "✕",
  "Missed win": "⚑"
};

const categoryColors = {
  "Brilliant": "#26c6da",
  "Great": "#16a085",
  "Best": "#22c55e",
  "Excellent": "#84cc16",
  "Good": "#94a3b8",
  "Inaccuracy": "#eab308",
  "Mistake": "#f97316",
  "Blunder": "#ef4444",
  "Missed win": "#dc2626"
};

/* =========================================================
   STOCKFISH
   ========================================================= */

function startStockfish() {
  try {
    stockfish = new Worker("./stockfish-19-lite-single.js");

    stockfish.onmessage = event => {
      const message = String(event.data);

      if (message === "uciok") {
        stockfish.postMessage("isready");
      }

      if (message === "readyok") {
        engineReady = true;
        console.log("Stockfish 19 is ready.");
      }
    };

    stockfish.onerror = error => {
      console.error("Stockfish error:", error);
      engineReady = false;
    };

    stockfish.postMessage("uci");
  } catch (error) {
    console.error("Could not start Stockfish:", error);
  }
}

startStockfish();

function evaluatePosition(fen, depth = 12) {
  const run = () => new Promise((resolve, reject) => {
    if (!engineReady || !stockfish) {
      reject(new Error("Stockfish is not ready. Refresh and try again."));
      return;
    }

    let score = null;
    let finished = false;
    let timeout;

    const handler = event => {
      const message = String(event.data);

      if (message.startsWith("info") && message.includes("score")) {
        const cp = message.match(/score cp (-?\d+)/);
        const mate = message.match(/score mate (-?\d+)/);

        if (cp) score = { type: "cp", value: Number(cp[1]) };
        if (mate) score = { type: "mate", value: Number(mate[1]) };
      }

      if (message.startsWith("bestmove")) {
        finish({
          score,
          bestmove: message.split(/\s+/)[1]
        });
      }
    };

    function finish(result, error = null) {
      if (finished) return;
      finished = true;

      stockfish.removeEventListener("message", handler);
      clearTimeout(timeout);

      if (error) reject(error);
      else resolve(result);
    }

    timeout = setTimeout(() => {
      finish(null, new Error("Stockfish timed out. Try again."));
    }, 60000);

    stockfish.addEventListener("message", handler);
    stockfish.postMessage("position fen " + fen);
    stockfish.postMessage("go depth " + depth);
  });

  const result = engineQueue.then(run, run);
  engineQueue = result.catch(() => {});
  return result;
}

window.testEngine = async () => {
  const result = await evaluatePosition(
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
  );
  console.log("Stockfish test:", result);
};

function scoreToCp(score) {
  if (!score) return 0;

  if (score.type === "mate") {
    return Math.sign(score.value) *
      (10000 - Math.abs(score.value) * 10);
  }

  return score.value;
}

/* =========================================================
   MOVE CLASSIFICATION
   ========================================================= */

function classifyMove(loss, wasBest) {
  if (wasBest) return "Best";
  if (loss <= 0.03) return "Best";
  if (loss <= 0.08) return "Excellent";
  if (loss <= 0.18) return "Good";
  if (loss <= 0.35) return "Inaccuracy";
  if (loss <= 0.80) return "Mistake";
  return "Blunder";
}

function getAccuracy(rows) {
  if (!rows.length) return 0;

  const averageLoss =
    rows.reduce((sum, move) => sum + move.loss, 0) / rows.length;

  return Math.max(0, Math.min(100, 100 - averageLoss * 30));
}

/* =========================================================
   GENERAL HELPERS
   ========================================================= */

function escapeHTML(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function pgnOpening(pgn) {
  const m = pgn.match(/\[Opening "([^"]+)"\]/);
  if (m) return m[1];

  const eco = pgn.match(/\[ECO "([^"]+)"\]/);
  return eco ? `ECO ${eco[1]}` : "Unclassified";
}

function loadPGN(pgn) {
  const parsed = new Chess();

  try {
    parsed.load_pgn(pgn);
  } catch (error) {
    throw new Error("Could not read this game's PGN.");
  }

  const sans = parsed.history();

  if (!sans.length) {
    throw new Error("No readable moves were found in this PGN.");
  }

  return sans;
}

/* =========================================================
   FULL GAME ANALYSIS
   ========================================================= */

async function analysePGN(pgn, progress) {
  if (!engineReady) {
    throw new Error("Stockfish is still starting. Wait and try again.");
  }

  const sans = loadPGN(pgn);
  const replay = new Chess();
  const rows = [];

  for (let i = 0; i < sans.length; i++) {
    const beforeFen = replay.fen();
    const played = replay.move(sans[i]);

    if (!played) continue;

    const afterFen = replay.fen();
    const uci = played.from + played.to + (played.promotion || "");

    if (progress) progress(i + 1, sans.length);

    const before = await evaluatePosition(beforeFen, 12);
    const after = await evaluatePosition(afterFen, 12);

    const beforeScore = scoreToCp(before.score);
    const afterScore = -scoreToCp(after.score);

    const loss = Math.max(0, (beforeScore - afterScore) / 100);

    rows.push({
      number: i + 1,
      color: played.color,
      san: played.san,
      uci,
      beforeFen,
      afterFen,
      bestmove: before.bestmove,
      loss,
      category: classifyMove(loss, before.bestmove === uci)
    });
  }

  return rows;
}

/* =========================================================
   CHESS.COM IMPORTER
   ========================================================= */

const resultFor = (g, username) => {
  const u = username.toLowerCase();
  const white = (g.white?.username || "").toLowerCase() === u;
  const mine = white ? g.white : g.black;
  const theirs = white ? g.black : g.white;

  let result = "draw";

  if (g.white?.result === "win") {
    result = white ? "win" : "loss";
  } else if (g.black?.result === "win") {
    result = white ? "loss" : "win";
  } else if (
    ["checkmated", "timeout", "resigned", "abandoned",
      "kingofthehill", "threecheck"].includes(mine?.result)
  ) {
    result = "loss";
  } else if (
    ["checkmated", "timeout", "resigned", "abandoned"]
      .includes(theirs?.result)
  ) {
    result = "win";
  }

  return {
    white,
    result,
    opponent: theirs?.username || "Unknown"
  };
};

async function loadGames(username) {
  const status = $("#importStatus");

  status.textContent = "Connecting to Chess.com public archives…";

  const archiveResponse = await fetch(
    ARCHIVE + encodeURIComponent(username.toLowerCase()) + "/games/archives"
  );

  if (!archiveResponse.ok) {
    throw new Error(
      archiveResponse.status === 404
        ? "Player or public game archives not found. Check the username."
        : `Chess.com archive request failed (HTTP ${archiveResponse.status}).`
    );
  }

  const archiveData = await archiveResponse.json();
  const archives = Array.isArray(archiveData.archives)
    ? archiveData.archives
    : [];

  if (!archives.length) {
    throw new Error("No public game archives found.");
  }

  const recent = archives.slice(-12).reverse();
  let collected = [];

  for (let i = 0; i < recent.length; i++) {
    status.textContent =
      `Importing archive ${i + 1} of ${recent.length}…`;

    const res = await fetch(recent[i]);
    if (!res.ok) continue;

    const data = await res.json();
    collected.push(...(data.games || []));
  }

  return collected
    .sort((a, b) => (b.end_time || 0) - (a.end_time || 0))
    .slice(0, 500);
}

/* =========================================================
   REMEMBER USERNAME + IMPORT FORM
   ========================================================= */

$("#usernameForm").addEventListener("submit", async e => {
  e.preventDefault();

  const username = $("#username").value.trim();
  if (!username) return;

  localStorage.setItem("endgameUsername", username);

  const btn = e.submitter ||
    $("#usernameForm").querySelector('[type="submit"]');

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Importing…";
  }

  try {
    games = await loadGames(username);

    if (!games.length) {
      throw new Error("No games found in the most recent 12 archives.");
    }

    window.playerName = username;

    $("#profileName").textContent = username;
    $("#connectPanel").classList.add("hidden");
    $("#dashboard").classList.remove("hidden");

    renderDashboard();

    $("#importStatus").textContent = `Imported ${games.length} games.`;
    $("#importStatus").style.color = "";
  } catch (err) {
    $("#importStatus").textContent = err.message;
    $("#importStatus").style.color = "var(--red)";
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Import games <span>↗</span>';
    }
  }
});

// Restore only after the submit handler exists.
function restoreUsername() {
  const saved = localStorage.getItem("endgameUsername");

  if (saved && $("#username") && $("#usernameForm")) {
    $("#username").value = saved;
    $("#usernameForm").requestSubmit();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", restoreUsername);
} else {
  restoreUsername();
}

/* =========================================================
   DASHBOARD
   ========================================================= */

function renderDashboard() {
  const stats = games.map(g => ({
    g,
    ...resultFor(g, window.playerName)
  }));

  const w = stats.filter(x => x.result === "win").length;
  const d = stats.filter(x => x.result === "draw").length;
  const l = stats.filter(x => x.result === "loss").length;

  $("#gamesCount").textContent = games.length;
  $("#winRate").textContent =
    Math.round(w / games.length * 100) + "%";

  $("#recordText").textContent = `${w} wins · ${d} draws · ${l} losses`;

  const white = stats.filter(x => x.white).length;

  $("#favColor").textContent =
    white > games.length / 2 ? "White" :
    white < games.length / 2 ? "Black" : "Even";

  $("#resultsBars").innerHTML = stats.slice(0, 24).reverse().map((x, i) => `
    <div class="bar-group">
      <div class="bar ${x.result}"
        style="height:${x.result === "win" ? 78 : x.result === "draw" ? 42 : 24}%">
      </div>
      <small>${i + 1}</small>
    </div>
  `).join("");

  const openingCounts = {};

  stats.forEach(x => {
    const op = pgnOpening(x.g.pgn || "");
    openingCounts[op] ??= { n: 0, w: 0 };
    openingCounts[op].n++;
    if (x.result === "win") openingCounts[op].w++;
  });

  const sorted = Object.entries(openingCounts)
    .sort((a, b) => a[1].w / a[1].n - b[1].w / b[1].n);

  $("#openingReport").innerHTML = sorted.slice(0, 5).map(([name, v]) => `
    <div class="opening-row">
      <b>${escapeHTML(name)}</b>
      <small>
        ${v.n} games ·
        ${Math.round(v.w / v.n * 100)}% wins (small samples are noisy)
      </small>
    </div>
  `).join("") || '<p class="muted">No opening data in PGN headers.</p>';

  $("#focusList").innerHTML = `
    <div class="focus-item">
      <b>Review your lowest-scoring openings</b>
      <small>Inspect common lines and compare them with master-game data.</small>
    </div>

    <div class="focus-item">
      <b>Analyse critical moments</b>
      <small>Use Stockfish to classify inaccuracies, mistakes and blunders.</small>
    </div>

    <div class="focus-item">
      <b>Turn errors into repetitions</b>
      <small>Use engine-verified positions to build repeatable exercises.</small>
    </div>

    <div class="focus-item" style="margin-top:16px">
      <h3>♟ Mass Game Analysis</h3>
      <p class="muted">
        Evaluate every move you played in your 100 most recent games.
      </p>

      <button class="primary" id="massAnalyseButton"
        onclick="massAnalyse()" style="width:100%;padding:14px">
        ✦ Analyse Last 100 Games
      </button>

      <p class="muted" id="massAnalyseProgress" aria-live="polite">
        Stockfish ${engineReady ? "is ready." : "is starting…"}
      </p>

      <div style="height:8px;background:var(--border,#333);border-radius:8px;overflow:hidden">
        <div id="massAnalysisBar"
          style="height:100%;width:0%;background:#22c55e;transition:width .2s">
        </div>
      </div>
    </div>
  `;

  renderGames();
}

function renderGames() {
  const filter = $("#gameFilter").value;

  $("#gamesTable").innerHTML = games.map((g, i) => ({
    g,
    i,
    ...resultFor(g, window.playerName)
  }))
    .filter(x => filter === "all" || x.result === filter)
    .slice(0, 80)
    .map(x => `
      <tr>
        <td>
          <b>${escapeHTML(x.opponent)}</b><br>
          <small>${new Date((x.g.end_time || 0) * 1000).toLocaleDateString()}</small>
        </td>
        <td>${x.white ? "White" : "Black"}</td>
        <td class="result-${x.result}">${x.result.toUpperCase()}</td>
        <td>${escapeHTML(pgnOpening(x.g.pgn || ""))}</td>
        <td><button class="action-btn" onclick="openGame(${x.i})">Inspect ↗</button></td>
      </tr>
    `).join("") ||
    '<tr><td colspan="5" class="muted">No games match this filter.</td></tr>';
}

$("#gameFilter").addEventListener("change", renderGames);

/* =========================================================
   MOVE REVIEW HELPERS
   ========================================================= */

function moveCounts(rows, color) {
  const counts = Object.fromEntries(
    moveCategories.map(category => [category, 0])
  );

  rows.filter(move => move.color === color).forEach(move => {
    counts[move.category]++;
  });

  return counts;
}

function countList(rows, color) {
  const counts = moveCounts(rows, color);

  return moveCategories.map(category => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 10px;border-bottom:1px solid var(--border,#333)">
      <span style="display:inline-flex;align-items:center;gap:8px;color:${categoryColors[category]};font-weight:700">
        <span style="display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:7px;background:${categoryColors[category]}22">
          ${moveIcons[category]}
        </span>
        ${category}
      </span>
      <b>${counts[category]}</b>
    </div>
  `).join("");
}

/* =========================================================
   CUSTOM IMAGE BOARD + SVG PIECES
   ========================================================= */

function renderMoveBoard(fen, move = null, flip = false) {
  const board = new Chess(fen);
  const pieces = board.board();

  const highlightSquare = move?.uci?.slice(2, 4);
  const category = move?.category;
  const icon = category ? moveIcons[category] : "";
  const color = category ? categoryColors[category] : "";

  let squares = "";

  for (let displayRow = 0; displayRow < 8; displayRow++) {
    for (let displayCol = 0; displayCol < 8; displayCol++) {
      const row = flip ? 7 - displayRow : displayRow;
      const col = flip ? 7 - displayCol : displayCol;

      const piece = pieces[row][col];
      const square = "abcdefgh"[col] + (8 - row);
      const highlighted = square === highlightSquare;

      let pieceHTML = "";

      if (piece) {
        const pieceKey = piece.color + piece.type.toUpperCase();
        const pieceURL = PIECE_BASE + pieceKey + ".svg";

        pieceHTML = `
          <img
            src="${pieceURL}"
            alt="${piece.color === "w" ? "White" : "Black"} ${piece.type}"
            draggable="false"
            loading="eager"
            style="
              display:block;
              width:88%;
              height:88%;
              object-fit:contain;
              pointer-events:none;
              user-select:none;
              filter:drop-shadow(0 1px 1px rgba(0,0,0,.25));
              z-index:1;
            "
          >
        `;
      }

      squares += `
        <div data-square="${square}" style="
          position:relative;
          display:flex;
          align-items:center;
          justify-content:center;
          min-width:0;
          min-height:0;
          overflow:hidden;
          background:${highlighted ? "rgba(244,190,45,.55)" : "transparent"};
          box-shadow:${highlighted ? "inset 0 0 0 3px #f4be2d" : "none"};
        ">
          ${pieceHTML}

          ${highlighted && icon ? `
            <span style="
              position:absolute;
              top:3%;
              right:3%;
              width:27%;
              height:27%;
              min-width:16px;
              min-height:16px;
              display:flex;
              align-items:center;
              justify-content:center;
              border-radius:50%;
              background:${color};
              color:#111;
              border:2px solid white;
              font-size:clamp(10px,2.5vw,15px);
              font-weight:900;
              line-height:1;
              box-shadow:0 2px 5px #0008;
              z-index:3;
              pointer-events:none;
            ">${icon}</span>
          ` : ""}
        </div>
      `;
    }
  }

  return `
    <div style="
      position:relative;
      width:100%;
      max-width:440px;
      aspect-ratio:1;
      min-width:0;
      margin:0 auto;
      overflow:hidden;
      border-radius:5px;
      box-shadow:0 8px 24px #0005;
      background:#fff;
    ">
      <img
        src="${BOARD_IMAGE}"
        alt="Chessboard"
        draggable="false"
        style="
          position:absolute;
          inset:0;
          display:block;
          width:100%;
          height:100%;
          object-fit:fill;
          pointer-events:none;
          user-select:none;
        "
        onerror="this.style.display='none';this.parentElement.style.background='repeating-conic-gradient(#fff 0% 25%,#222 0% 50%) 50% / 25% 25%'"
      >

      <div style="
        position:absolute;
        inset:0;
        display:grid;
        grid-template-columns:repeat(8,minmax(0,1fr));
        grid-template-rows:repeat(8,minmax(0,1fr));
        width:100%;
        height:100%;
      ">
        ${squares}
      </div>
    </div>
  `;
}

/* =========================================================
   GAME REVIEW
   ========================================================= */

function renderReview(gameIndex, rows, selected = 0) {
  const game = games[gameIndex];
  const info = resultFor(game, window.playerName);

  const mineColor = info.white ? "w" : "b";
  const opponentColor = info.white ? "b" : "w";

  const mine = rows.filter(m => m.color === mineColor);
  const theirs = rows.filter(m => m.color === opponentColor);

  const current = rows[selected];

  const displayedFen = current
    ? current.afterFen
    : rows.length ? rows[0].beforeFen : new Chess().fen();

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">ENDGAME · GAME REVIEW</div>

      <h2>
        ${escapeHTML(game.white?.username)} vs
        ${escapeHTML(game.black?.username)}
      </h2>

      <p class="muted">
        ${escapeHTML(pgnOpening(game.pgn || ""))}
        · ${rows.length} moves analysed
      </p>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:15px;margin:20px 0">
        <div class="focus-item">
          <h3>You</h3>
          <div style="font-size:34px;font-weight:bold">${getAccuracy(mine).toFixed(1)}%</div>
          <small>Estimated accuracy</small>
          <div style="margin-top:12px">${countList(rows, mineColor)}</div>
        </div>

        <div class="focus-item">
          <h3>${escapeHTML(info.opponent)}</h3>
          <div style="font-size:34px;font-weight:bold">${getAccuracy(theirs).toFixed(1)}%</div>
          <small>Estimated accuracy</small>
          <div style="margin-top:12px">${countList(rows, opponentColor)}</div>
        </div>
      </div>

      <h3>Deep Analyse</h3>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px;align-items:start">
        <div>
          <div id="reviewBoard">
            ${renderMoveBoard(displayedFen, current, !info.white)}
          </div>

          <div style="display:flex;justify-content:space-between;gap:10px;margin:14px 0">
            <button class="action-btn" id="previousMove" ${selected === 0 ? "disabled" : ""}>← Back</button>
            <button class="action-btn" id="nextMove" ${selected >= rows.length - 1 ? "disabled" : ""}>Forward →</button>
          </div>

          <div class="focus-item" id="selectedMoveInfo">
            ${current ? `
              <h3>Move ${current.number}</h3>
              <p style="font-size:20px;font-weight:bold">
                ${current.color === mineColor ? "Your move" : "Opponent's move"} · ${escapeHTML(current.san)}
              </p>
              <h3 style="color:${categoryColors[current.category]}">
                ${moveIcons[current.category]} ${current.category}
              </h3>
              <small>Estimated evaluation loss: ${current.loss.toFixed(2)} pawns</small>
              <p class="muted">Best engine move: ${escapeHTML(current.bestmove || "Unavailable")}</p>
            ` : "No moves found."}
          </div>
        </div>

        <div>
          <h3>Every move</h3>
          <div style="max-height:520px;overflow-y:auto;border:1px solid var(--border,#333);border-radius:8px">
            ${rows.map((move, index) => `
              <button class="review-move" data-move="${index}" style="
                display:flex;justify-content:space-between;align-items:center;gap:8px;
                width:100%;padding:11px;text-align:left;border:0;
                border-bottom:1px solid var(--border,#333);
                background:${index === selected ? "var(--panel,#333)" : "transparent"};
                color:inherit;cursor:pointer
              ">
                <span>
                  <small>${move.number}. </small>
                  ${move.color === mineColor ? "You" : "Opponent"}
                  · <b>${escapeHTML(move.san)}</b>
                </span>
                <span style="color:${categoryColors[move.category]};font-weight:800;white-space:nowrap">
                  ${moveIcons[move.category]} ${move.category}
                </span>
              </button>
            `).join("")}
          </div>
        </div>
      </div>

      <button class="action-btn" style="margin-top:20px" onclick="openGame(${gameIndex})">
        ← Back to game
      </button>
    </div>
  `;

  const selectMove = index => {
    if (index < 0 || index >= rows.length) return;
    renderReview(gameIndex, rows, index);
  };

  $("#previousMove").addEventListener("click", () => selectMove(selected - 1));
  $("#nextMove").addEventListener("click", () => selectMove(selected + 1));

  document.querySelectorAll(".review-move").forEach(button => {
    button.addEventListener("click", () => {
      selectMove(Number(button.dataset.move));
    });
  });
}

/* =========================================================
   GAME INSPECTOR
   ========================================================= */

window.openGame = i => {
  const game = games[i];
  if (!game) return;

  showTab("games");

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">GAME INSPECTOR</div>
      <h2>${escapeHTML(game.white?.username)} vs ${escapeHTML(game.black?.username)}</h2>
      <p class="muted">
        ${escapeHTML(pgnOpening(game.pgn || ""))}
        · ${new Date((game.end_time || 0) * 1000).toLocaleString()}
      </p>
      <p>Analyse the entire game with Stockfish 19.</p>
      <button class="action-btn" id="analyseButton">Deep Analyse</button>
      <p class="muted" id="analysisProgress">
        Stockfish ${engineReady ? "is ready." : "is starting…"}
      </p>
    </div>
  `;

  $("#analyseButton").addEventListener("click", () => analyseGame(i));
};

window.analyseGame = async i => {
  const button = $("#analyseButton");
  const progress = $("#analysisProgress");

  if (!button || !progress) return;

  button.disabled = true;
  button.textContent = "Analysing…";

  try {
    const rows = await analysePGN(games[i].pgn, (done, total) => {
      progress.textContent = `Analysing move ${done} of ${total}…`;
    });

    renderReview(i, rows, 0);
  } catch (error) {
    progress.textContent = error.message;
    button.disabled = false;
    button.textContent = "Try again";
  }
};

/* =========================================================
   MASS ANALYSIS — EVERY PLAYER MOVE
   ========================================================= */

async function analysePGNFast(pgn, mineColor, onProgress) {
  const sans = loadPGN(pgn);
  const replay = new Chess();
  const rows = [];
  let ownMoveCount = 0;

  for (let i = 0; i < sans.length; i++) {
    const beforeFen = replay.fen();
    const played = replay.move(sans[i]);

    if (!played) continue;

    const afterFen = replay.fen();
    const uci = played.from + played.to + (played.promotion || "");

    if (played.color === mineColor) {
      ownMoveCount++;

      if (onProgress) onProgress(ownMoveCount);

      // Allow the browser to update the visible progress.
      await new Promise(resolve => setTimeout(resolve, 0));

      const before = await evaluatePosition(beforeFen, 6);
      const after = await evaluatePosition(afterFen, 6);

      const beforeScore = scoreToCp(before.score);
      const afterScore = -scoreToCp(after.score);

      const loss = Math.max(0, (beforeScore - afterScore) / 100);

      rows.push({
        number: i + 1,
        color: played.color,
        san: played.san,
        uci,
        beforeFen,
        afterFen,
        bestmove: before.bestmove,
        loss,
        category: classifyMove(loss, before.bestmove === uci)
      });
    }
  }

  return rows;
}

window.massAnalyse = async function () {
  if (massAnalysisRunning) return;

  if (!engineReady) {
    alert("Stockfish is still starting. Please wait.");
    return;
  }

  if (!games.length) {
    alert("Import your Chess.com games first.");
    return;
  }

  massAnalysisRunning = true;

  const batch = games.slice(0, 100);
  const results = [];

  const button = $("#massAnalyseButton");
  const progress = $("#massAnalyseProgress");
  const bar = $("#massAnalysisBar");

  if (button) {
    button.disabled = true;
    button.textContent = "Scanning games…";
  }

  if (progress) progress.textContent = "Preparing scan…";
  if (bar) bar.style.width = "0%";

  try {
    for (let gameIndex = 0; gameIndex < batch.length; gameIndex++) {
      const game = batch[gameIndex];
      const info = resultFor(game, window.playerName);
      const mineColor = info.white ? "w" : "b";

      if (progress) {
        progress.textContent =
          `Game ${gameIndex + 1}/${batch.length} · ${info.opponent}`;
      }

      if (bar) {
        bar.style.width = `${(gameIndex / batch.length) * 100}%`;
      }

      await new Promise(resolve => setTimeout(resolve, 0));

      try {
        const rows = await analysePGNFast(
          game.pgn,
          mineColor,
          move => {
            if (progress) {
              progress.textContent =
                `Game ${gameIndex + 1}/${batch.length} · Your move ${move}`;
            }
          }
        );

        const counts = Object.fromEntries(
          moveCategories.map(category => [category, 0])
        );

        rows.forEach(move => counts[move.category]++);

        const mistakes = rows.filter(move =>
          ["Inaccuracy", "Mistake", "Blunder", "Missed win"]
            .includes(move.category)
        );

        results.push({
          gameIndex: games.indexOf(game),
          opening: pgnOpening(game.pgn || ""),
          result: info.result,
          opponent: info.opponent,
          accuracy: getAccuracy(rows),
          counts,
          mistakes,
          moves: rows.length
        });
      } catch (error) {
        console.warn("Could not scan game:", error);
      }

      if (bar) {
        bar.style.width =
          `${((gameIndex + 1) / batch.length) * 100}%`;
      }
    }

    massAnalysisResults = results;

    renderMassResults(results);

    if (progress) {
      progress.textContent =
        `Finished! Scanned ${results.length} games.`;
    }
  } catch (error) {
    if (progress) progress.textContent = error.message;
  } finally {
    massAnalysisRunning = false;

    const newButton = $("#massAnalyseButton");

    if (newButton) {
      newButton.disabled = false;
      newButton.textContent = "✦ Analyse Last 100 Games";
    }
  }
};

/* =========================================================
   MASS ANALYSIS REPORT
   ========================================================= */

function renderMassResults(results) {
  const totalGames = results.length;
  const allMoves = results.flatMap(result => result.mistakes);

  const blunders = allMoves.filter(m => m.category === "Blunder").length;
  const mistakes = allMoves.filter(m => m.category === "Mistake").length;
  const inaccuracies = allMoves.filter(m => m.category === "Inaccuracy").length;

  const totalSampled = results.reduce((sum, game) => sum + game.moves, 0);

  const averageAccuracy = totalGames
    ? results.reduce((sum, game) => sum + game.accuracy, 0) / totalGames
    : 0;

  const openings = {};

  results.forEach(game => {
    if (!openings[game.opening]) {
      openings[game.opening] = {
        games: 0,
        mistakes: 0,
        accuracy: 0
      };
    }

    openings[game.opening].games++;
    openings[game.opening].mistakes += game.mistakes.length;
    openings[game.opening].accuracy += game.accuracy;
  });

  const weakestOpenings = Object.entries(openings)
    .filter(([, value]) => value.games >= 2)
    .map(([name, value]) => ({
      name,
      games: value.games,
      mistakes: value.mistakes,
      accuracy: value.accuracy / value.games
    }))
    .sort((a, b) => a.accuracy - b.accuracy)
    .slice(0, 8);

  const categorySummary = moveCategories.map(category => {
    const count = results.reduce(
      (sum, game) => sum + game.counts[category],
      0
    );

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:9px;border-bottom:1px solid var(--border,#333)">
        <span style="display:inline-flex;align-items:center;gap:8px;color:${categoryColors[category]}">
          ${moveIcons[category]} ${category}
        </span>
        <b>${count}</b>
      </div>
    `;
  }).join("");

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">ENDGAME · MASS ANALYSIS</div>

      <h2>Your last ${totalGames} games.</h2>

      <p class="muted">
        Stockfish depth 6 · Every move you played · Estimated accuracy
      </p>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin:20px 0">
        <div class="focus-item">
          <small>Average estimated accuracy</small>
          <h2>${averageAccuracy.toFixed(1)}%</h2>
        </div>
        <div class="focus-item">
          <small>Blunders</small>
          <h2 style="color:${categoryColors.Blunder}">${blunders}</h2>
        </div>
        <div class="focus-item">
          <small>Mistakes</small>
          <h2 style="color:${categoryColors.Mistake}">${mistakes}</h2>
        </div>
        <div class="focus-item">
          <small>Inaccuracies</small>
          <h2 style="color:${categoryColors.Inaccuracy}">${inaccuracies}</h2>
        </div>
      </div>

      <p class="muted">
        ${totalSampled.toLocaleString()} of your moves evaluated across ${totalGames} games.
      </p>

      <h3>Move category breakdown</h3>
      <div class="focus-item">${categorySummary}</div>

      <h3 style="margin-top:25px">Opening weaknesses</h3>

      ${weakestOpenings.length ? weakestOpenings.map(opening => `
        <div class="opening-row">
          <b>${escapeHTML(opening.name)}</b>
          <small>
            ${opening.games} games ·
            ${opening.accuracy.toFixed(1)}% estimated accuracy ·
            ${opening.mistakes} mistakes
          </small>
        </div>
      `).join("") : `
        <p class="muted">
          Not enough repeated opening data to identify reliable weaknesses.
        </p>
      `}

      <h3 style="margin-top:25px">Games needing attention</h3>

      ${results
        .filter(game => game.mistakes.length)
        .sort((a, b) => b.mistakes.length - a.mistakes.length)
        .slice(0, 20)
        .map(game => `
          <div class="opening-row" style="display:flex;justify-content:space-between;align-items:center;gap:12px">
            <div>
              <b>${escapeHTML(game.opponent)}</b>
              <small>
                ${escapeHTML(game.opening)} ·
                ${game.mistakes.length} mistakes
              </small>
            </div>
            <button class="action-btn" onclick="openGame(${game.gameIndex})">
              Review
            </button>
          </div>
        `).join("") || `
          <p class="muted">No major mistakes were found in the evaluated positions.</p>
        `}

      <h3 style="margin-top:25px">Your practice priorities</h3>
      <div class="focus-item">
        <p>1. Review your biggest blunders first.</p>
        <p>2. Practise openings with your lowest estimated accuracy.</p>
        <p>3. Revisit recurring mistake positions using Deep Analyse.</p>
      </div>

      <button class="action-btn" onclick="showTab('overview')" style="margin-top:20px">
        ← Dashboard
      </button>
    </div>
  `;
}

/* =========================================================
   TABS
   ========================================================= */

function showTab(tab) {
  currentTab = tab;

  document.querySelectorAll(".nav").forEach(n => {
    n.classList.toggle("active", n.dataset.tab === tab);
  });

  $("#dashboard").classList.toggle(
    "hidden",
    tab !== "overview" || !games.length
  );

  $("#tabContent").classList.toggle("hidden", tab === "overview");

  const titles = {
    overview: "Your improvement, <em>measured.</em>",
    games: "Game <em>analysis.</em>",
    patterns: "Your recurring <em>patterns.</em>",
    repertoire: "Build your <em>repertoire.</em>",
    trainer: "Train your <em>mistakes.</em>"
  };

  $("#pageTitle").innerHTML = titles[tab] || titles.overview;

  if (tab === "overview") {
    if (!games.length) $("#connectPanel").classList.remove("hidden");
    return;
  }

  if (tab === "patterns" && massAnalysisResults.length) {
    renderMassResults(massAnalysisResults);
    return;
  }

  const views = {
    games: `
      <div class="tab-panel">
        <div class="eyebrow">GAME ANALYSIS</div>
        <h2>Understand every critical decision.</h2>
        <p class="muted">Choose an imported game to see its move-by-move analysis.</p>
        <button class="action-btn" onclick="showTab('overview')">← Back to dashboard</button>
      </div>
    `,

    patterns: `
      <div class="tab-panel">
        <div class="eyebrow">WEAKNESS DETECTION</div>
        <h2>Your recurring weaknesses.</h2>
        <p class="muted">
          Run Mass Analysis from your dashboard to identify recurring mistakes
          and opening weaknesses.
        </p>
        <button class="primary" onclick="showTab('overview')">Go to dashboard</button>
      </div>
    `,

    repertoire: `
      <div class="tab-panel">
        <div class="eyebrow">OPENING LAB · PUBLIC DATA</div>
        <h2>Explore opening lines.</h2>
        <p class="muted">Query Lichess's public opening explorer using a FEN position.</p>

        <div class="input-row">
          <input id="fenInput" value="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1">
          <button class="primary" onclick="lookupOpening()">Explore position</button>
        </div>

        <div id="openingResults">
          <p class="muted">Opening explorer results will appear here.</p>
        </div>
      </div>
    `,

    trainer: `
      <div class="tab-panel">
        <div class="eyebrow">PERSONALISED REPETITION</div>
        <h2>Turn your mistakes into strengths.</h2>
        <p class="muted">
          Use Deep Analyse to inspect engine-evaluated positions
          and identify moves worth practising.
        </p>
      </div>
    `
  };

  $("#tabContent").innerHTML = views[tab];
}

document.querySelectorAll(".nav").forEach(n => {
  n.addEventListener("click", () => showTab(n.dataset.tab));
});

/* =========================================================
   LICHESS OPENING EXPLORER
   ========================================================= */

window.lookupOpening = async () => {
  const out = $("#openingResults");
  const fen = $("#fenInput").value.trim();

  out.innerHTML =
    '<p class="muted">Looking up public master-game statistics…</p>';

  try {
    const url = OPENING_API +
      "?variant=standard&fen=" + encodeURIComponent(fen) +
      "&moves=12";

    const r = await fetch(url);
    if (!r.ok) throw new Error("Explorer request failed");

    const d = await r.json();
    const total = d.white + d.draws + d.black;

    out.innerHTML = `
      <p class="muted">
        Master-game sample: ${total.toLocaleString()} games
        · White ${d.white}
        · Draws ${d.draws}
        · Black ${d.black}
      </p>

      ${(d.moves || []).slice(0, 20).map(m => `
        <div class="opening-row">
          <b>${escapeHTML(m.san)}</b>
          <small>
            ${m.white + m.draws + m.black} games
            · ${m.white} white wins
            · ${m.draws} draws
            · ${m.black} black wins
          </small>
        </div>
      `).join("") || '<p class="muted">No explorer lines returned for this position.</p>'}
    `;
  } catch (e) {
    out.innerHTML = `
      <p class="muted">
        ${escapeHTML(e.message)}.
        Try again later; the public service may be rate-limited.
      </p>
    `;
  }
};
