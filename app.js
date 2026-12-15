
/* ENDGAME — Chess.com importer + Stockfish 19 game review */

let stockfish = null;
let engineReady = false;
let engineQueue = Promise.resolve();

const $ = s => document.querySelector(s);
let games = [];
let currentTab = "overview";

const ARCHIVE = "https://api.chess.com/pub/player/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";

const moveCategories = [
  "Brilliant",
  "Great",
  "Best",
  "Excellent",
  "Good",
  "Inaccuracy",
  "Mistake",
  "Blunder",
  "Missed win"
];

const moveIcons = {
  "Brilliant": "!!",
  "Great": "!",
  "Best": "★",
  "Excellent": "✓",
  "Good": "●",
  "Inaccuracy": "?!",
  "Mistake": "?",
  "Blunder": "??",
  "Missed win": "✕"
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

/* STOCKFISH */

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
    if (!engineReady) {
      reject(new Error("Stockfish is not ready. Refresh and try again."));
      return;
    }

    let score = null;

    const handler = event => {
      const message = String(event.data);

      if (message.startsWith("info") && message.includes("score")) {
        const cp = message.match(/score cp (-?\d+)/);
        const mate = message.match(/score mate (-?\d+)/);

        if (cp) score = { type: "cp", value: Number(cp[1]) };
        if (mate) score = { type: "mate", value: Number(mate[1]) };
      }

      if (message.startsWith("bestmove")) {
        stockfish.removeEventListener("message", handler);
        resolve({
          score,
          bestmove: message.split(/\s+/)[1]
        });
      }
    };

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
    return Math.sign(score.value) * (10000 - Math.abs(score.value) * 10);
  }

  return score.value;
}

/* MOVE CLASSIFICATION */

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

async function analysePGN(pgn, progress) {
  if (!engineReady) {
    throw new Error("Stockfish is still starting. Wait a moment and try again.");
  }

  const parsed = new Chess();

  if (!parsed.load_pgn(pgn)) {
    throw new Error("Could not read this game's PGN.");
  }

  const sans = parsed.history();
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
    const best = before.bestmove === uci;
    const category = classifyMove(loss, best);

    rows.push({
      number: i + 1,
      color: played.color,
      san: played.san,
      uci,
      beforeFen,
      afterFen,
      bestmove: before.bestmove,
      loss,
      category
    });
  }

  return rows;
}

/* CHESS.COM IMPORTER */

const resultFor = (g, username) => {
  const u = username.toLowerCase();
  const white = (g.white?.username || "").toLowerCase() === u;
  const mine = white ? g.white : g.black;
  const theirs = white ? g.black : g.white;

  let result = "draw";

  if (g.white?.result === "win") result = white ? "win" : "loss";
  else if (g.black?.result === "win") result = white ? "loss" : "win";
  else if (["checkmated", "timeout", "resigned", "abandoned", "kingofthehill", "threecheck"].includes(mine?.result)) result = "loss";
  else if (["checkmated", "timeout", "resigned", "abandoned"].includes(theirs?.result)) result = "win";

  return {
    white,
    result,
    opponent: theirs?.username || "Unknown"
  };
};

function pgnOpening(pgn) {
  const m = pgn.match(/\[Opening "([^"]+)"\]/);
  if (m) return m[1];

  const eco = pgn.match(/\[ECO "([^"]+)"\]/);
  return eco ? `ECO ${eco[1]}` : "Unclassified";
}

function escapeHTML(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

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
    throw new Error("No public game archives found for this player.");
  }

  const recent = archives.slice(-12).reverse();
  let collected = [];

  for (let i = 0; i < recent.length; i++) {
    status.textContent = `Importing archive ${i + 1} of ${recent.length}…`;

    const res = await fetch(recent[i]);
    if (!res.ok) continue;

    const data = await res.json();
    collected.push(...(data.games || []));
  }

  return collected
    .sort((a, b) => (b.end_time || 0) - (a.end_time || 0))
    .slice(0, 500);
}

$("#usernameForm").addEventListener("submit", async e => {
  e.preventDefault();

  const username = $("#username").value.trim();
  if (!username) return;

  const btn = e.submitter;
  btn.disabled = true;
  btn.textContent = "Importing…";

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
  } catch (err) {
    $("#importStatus").textContent = err.message;
    $("#importStatus").style.color = "var(--red)";
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Import games <span>↗</span>';
  }
});

/* DASHBOARD */

function renderDashboard() {
  const stats = games.map(g => ({
    g,
    ...resultFor(g, window.playerName)
  }));

  const w = stats.filter(x => x.result === "win").length;
  const d = stats.filter(x => x.result === "draw").length;
  const l = stats.filter(x => x.result === "loss").length;

  $("#gamesCount").textContent = games.length;
  $("#winRate").textContent = Math.round(w / games.length * 100) + "%";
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
      <small>${v.n} games · ${Math.round(v.w / v.n * 100)}% wins (small samples are noisy)</small>
    </div>
  `).join("") || '<p class="muted">No opening data in PGN headers.</p>';

  $("#focusList").innerHTML = `
    <div class="focus-item">
      <b>Review your lowest-scoring openings</b>
      <small>Use the Opening Lab to inspect common lines and compare them with master-game data.</small>
    </div>
    <div class="focus-item">
      <b>Analyse critical moments</b>
      <small>Use Stockfish to classify inaccuracies, mistakes and blunders.</small>
    </div>
    <div class="focus-item">
      <b>Turn errors into repetitions</b>
      <small>Use engine-verified positions to build repeatable exercises.</small>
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
    `).join("") || '<tr><td colspan="5" class="muted">No games match this filter.</td></tr>';
}

$("#gameFilter").addEventListener("change", renderGames);

/* MOVE REVIEW */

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
    <div style="
      display:flex;
      justify-content:space-between;
      align-items:center;
      padding:9px 10px;
      border-bottom:1px solid var(--border,#333);
    ">
      <span style="color:${categoryColors[category]}">
        ${moveIcons[category]} ${category}
      </span>
      <b>${counts[category]}</b>
    </div>
  `).join("");
}

function renderMoveBoard(fen) {
  const board = new Chess(fen);
  const pieces = board.board();

  const symbols = {
    wk: "♔", wq: "♕", wr: "♖", wb: "♗", wn: "♘", wp: "♙",
    bk: "♚", bq: "♛", br: "♜", bb: "♝", bn: "♞", bp: "♟"
  };

  return `
    <div style="
      display:grid;
      grid-template-columns:repeat(8,1fr);
      width:100%;
      max-width:440px;
      aspect-ratio:1;
      border:3px solid #333;
      border-radius:5px;
      overflow:hidden;
    ">
      ${pieces.flat().map((piece, index) => {
        const light = (Math.floor(index / 8) + index % 8) % 2 === 0;
        const key = piece ? piece.color + piece.type : "";

        return `
          <div style="
            display:flex;
            align-items:center;
            justify-content:center;
            background:${light ? "#f0d9b5" : "#b58863"};
            font-size:clamp(20px,5vw,43px);
            color:${piece?.color === "w" ? "#fff" : "#171717"};
            text-shadow:0 1px 3px #555;
          ">${symbols[key] || ""}</div>
        `;
      }).join("")}
    </div>
  `;
}

function renderReview(gameIndex, rows, selected = 0) {
  const game = games[gameIndex];
  const info = resultFor(game, window.playerName);

  const mineColor = info.white ? "w" : "b";
  const opponentColor = info.white ? "b" : "w";

  const mine = rows.filter(m => m.color === mineColor);
  const theirs = rows.filter(m => m.color === opponentColor);

  const mineAccuracy = getAccuracy(mine);
  const theirAccuracy = getAccuracy(theirs);

  const current = rows[selected];
  const displayedFen = current
    ? current.afterFen
    : rows.length ? rows[0].beforeFen : new Chess().fen();

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">ENDGAME · GAME REVIEW</div>

      <h2>${escapeHTML(game.white?.username)} vs ${escapeHTML(game.black?.username)}</h2>

      <p class="muted">
        ${escapeHTML(pgnOpening(game.pgn || ""))}
        · ${rows.length} moves analysed
      </p>

      <div style="
        display:grid;
        grid-template-columns:repeat(auto-fit,minmax(230px,1fr));
        gap:15px;
        margin:20px 0;
      ">
        <div class="focus-item">
          <h3>You</h3>
          <div style="font-size:34px;font-weight:bold">
            ${mineAccuracy.toFixed(1)}%
          </div>
          <small>Estimated accuracy</small>
          <div style="margin-top:12px">
            ${countList(rows, mineColor)}
          </div>
        </div>

        <div class="focus-item">
          <h3>${escapeHTML(info.opponent)}</h3>
          <div style="font-size:34px;font-weight:bold">
            ${theirAccuracy.toFixed(1)}%
          </div>
          <small>Estimated accuracy</small>
          <div style="margin-top:12px">
            ${countList(rows, opponentColor)}
          </div>
        </div>
      </div>

      <h3>Deep Analyse</h3>

      <div style="
        display:grid;
        grid-template-columns:repeat(auto-fit,minmax(280px,1fr));
        gap:20px;
        align-items:start;
      ">
        <div>
          <div id="reviewBoard">
            ${renderMoveBoard(displayedFen)}
          </div>

          <div style="
            display:flex;
            justify-content:space-between;
            gap:10px;
            margin:14px 0;
          ">
            <button class="action-btn" id="previousMove"
              ${selected === 0 ? "disabled" : ""}>
              ← Back
            </button>

            <button class="action-btn" id="nextMove"
              ${selected >= rows.length - 1 ? "disabled" : ""}>
              Forward →
            </button>
          </div>

          <div class="focus-item" id="selectedMoveInfo">
            ${current ? `
              <h3>Move ${current.number}</h3>
              <p style="font-size:20px;font-weight:bold">
                ${current.color === mineColor ? "Your move" : "Opponent's move"}
                · ${escapeHTML(current.san)}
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

          <div style="
            max-height:520px;
            overflow-y:auto;
            border:1px solid var(--border,#333);
            border-radius:8px;
          ">
            ${rows.map((move, index) => `
              <button
                class="review-move"
                data-move="${index}"
                style="
                  display:flex;
                  justify-content:space-between;
                  align-items:center;
                  gap:8px;
                  width:100%;
                  padding:11px;
                  text-align:left;
                  border:0;
                  border-bottom:1px solid var(--border,#333);
                  background:${index === selected ? "var(--panel,#333)" : "transparent"};
                  color:inherit;
                  cursor:pointer;
                "
              >
                <span>
                  <small>${move.number}. </small>
                  ${move.color === mineColor ? "You" : "Opponent"}
                  · <b>${escapeHTML(move.san)}</b>
                </span>
                <b style="color:${categoryColors[move.category]}">
                  ${moveIcons[move.category]} ${move.category}
                </b>
              </button>
            `).join("")}
          </div>
        </div>
      </div>

      <button class="action-btn" style="margin-top:20px"
        onclick="openGame(${gameIndex})">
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

/* GAME INSPECTOR */

window.openGame = i => {
  const game = games[i];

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

      <button class="action-btn" id="analyseButton">
        Deep Analyse
      </button>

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

/* TABS */

function showTab(tab) {
  currentTab = tab;

  document.querySelectorAll(".nav").forEach(n => {
    n.classList.toggle("active", n.dataset.tab === tab);
  });

  $("#dashboard").classList.toggle("hidden", tab !== "overview" || !games.length);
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
        <h2>Find the habits behind your losses.</h2>
        <p class="muted">Group errors by tactical motif, phase, move number and evaluation swing.</p>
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
        <p class="muted">The mistake trainer will use engine-verified positions and best-move answers.</p>
      </div>
    `
  };

  $("#tabContent").innerHTML = views[tab];
}

document.querySelectorAll(".nav").forEach(n => {
  n.addEventListener("click", () => showTab(n.dataset.tab));
});

/* LICHESS OPENING EXPLORER */

window.lookupOpening = async () => {
  const out = $("#openingResults");
  const fen = $("#fenInput").value.trim();

  out.innerHTML = '<p class="muted">Looking up public master-game statistics…</p>';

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
