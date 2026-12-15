
/* ENDGAME - Chess.com importer + Stockfish 19 analysis + Lichess explorer */

let stockfish = null;
let engineReady = false;
let engineQueue = Promise.resolve();

const $ = s => document.querySelector(s);
let games = [];
let currentTab = "overview";

const ARCHIVE = "https://api.chess.com/pub/player/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";

/* ---------------- STOCKFISH ENGINE ---------------- */

function startStockfish() {
  stockfish = new Worker("./stockfish-19-lite-single.js");

  stockfish.onmessage = event => {
    const message = String(event.data);
    console.log("Stockfish:", message);

    if (message === "uciok") {
      stockfish.postMessage("isready");
    }

    if (message === "readyok") {
      engineReady = true;
      console.log("Stockfish 19 is ready for game analysis.");
    }
  };

  stockfish.onerror = error => {
    console.error("Stockfish error:", error);
    engineReady = false;
  };

  stockfish.postMessage("uci");
}

startStockfish();

/* Evaluate one FEN position. Score is from the side-to-move perspective. */

function evaluatePosition(fen, depth = 12) {
  return new Promise((resolve, reject) => {
    if (!engineReady) {
      reject(new Error("Stockfish is not ready. Refresh and try again."));
      return;
    }

    let latestScore = null;

    const handler = event => {
      const message = String(event.data);

      if (message.startsWith("info") && message.includes("score")) {
        const cp = message.match(/score cp (-?\d+)/);
        const mate = message.match(/score mate (-?\d+)/);

        if (cp) {
          latestScore = {
            type: "cp",
            value: Number(cp[1])
          };
        } else if (mate) {
          latestScore = {
            type: "mate",
            value: Number(mate[1])
          };
        }
      }

      if (message.startsWith("bestmove")) {
        stockfish.removeEventListener("message", handler);

        if (!latestScore) {
          reject(new Error("Stockfish returned no evaluation."));
        } else {
          resolve(latestScore);
        }
      }
    };

    stockfish.addEventListener("message", handler);
    stockfish.postMessage("position fen " + fen);
    stockfish.postMessage("go depth " + depth);
  });
}

/* Simple test available from the browser console: testEngine() */

window.testEngine = async () => {
  try {
    const result = await evaluatePosition(
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    );

    console.log("Position evaluation:", result);
    return result;
  } catch (error) {
    console.error(error);
  }
};

/* ---------------- EVALUATION HELPERS ---------------- */

function scoreForMover(score) {
  if (score.type === "mate") {
    return score.value > 0 ? 10000 : -10000;
  }

  return score.value;
}

function classifyMove(loss) {
  if (loss <= 30) return "Best";
  if (loss <= 70) return "Excellent";
  if (loss <= 120) return "Good";
  if (loss <= 200) return "Inaccuracy";
  if (loss <= 400) return "Mistake";
  return "Blunder";
}

/* ---------------- GAME ANALYSIS ---------------- */

window.analyseGame = async index => {
  const game = games[index];
  const output = $("#analysisResults");
  const button = $("#analyseButton");

  if (!game || !game.pgn) {
    alert("This game has no PGN available.");
    return;
  }

  if (!engineReady) {
    alert("Stockfish is still starting. Please try again in a moment.");
    return;
  }

  if (!window.Chess) {
    alert("Chess.js could not be loaded. Check your internet connection.");
    return;
  }

  button.disabled = true;
  button.textContent = "Analysing game...";
  output.innerHTML = '<p class="muted">Preparing game...</p>';

  try {
    const parsedGame = new Chess();

    if (!parsedGame.load_pgn(game.pgn)) {
      throw new Error("Could not read this game's PGN.");
    }

    const moves = parsedGame.history({ verbose: true });

    if (!moves.length) {
      throw new Error("No moves were found in this game.");
    }

    const replay = new Chess();
    const results = [];

    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      const beforeFen = replay.fen();

      const beforeScore = await evaluatePosition(beforeFen, 12);

      replay.move(move);
      const afterFen = replay.fen();

      const afterScore = await evaluatePosition(afterFen, 12);

      const beforeValue = scoreForMover(beforeScore);
      const afterValue = -scoreForMover(afterScore);

      const loss = Math.max(0, beforeValue - afterValue);
      const label = classifyMove(loss);

      results.push({
        number: Math.floor(i / 2) + 1,
        color: i % 2 === 0 ? "White" : "Black",
        san: move.san,
        loss,
        label,
        fen: beforeFen,
        bestMove: beforeScore
      });

      output.innerHTML =
        `<p class="muted">Analysing move ${i + 1} of ${moves.length}...</p>`;
    }

    displayAnalysis(results);

  } catch (error) {
    console.error("Game analysis failed:", error);
    output.innerHTML =
      `<p class="muted">Analysis error: ${escapeHTML(error.message)}</p>`;
  } finally {
    button.disabled = false;
    button.textContent = "Analyse with Stockfish";
  }
};

function displayAnalysis(results) {
  const output = $("#analysisResults");

  const counts = {
    Best: 0,
    Excellent: 0,
    Good: 0,
    Inaccuracy: 0,
    Mistake: 0,
    Blunder: 0
  };

  results.forEach(move => counts[move.label]++);

  const rows = results.map(move => `
    <tr>
      <td>${move.number}${move.color === "Black" ? "..." : "."}</td>
      <td>${escapeHTML(move.color)}</td>
      <td><b>${escapeHTML(move.san)}</b></td>
      <td>${move.loss.toFixed(0)} cp</td>
      <td class="result-${move.label.toLowerCase()}">
        ${move.label}
      </td>
    </tr>
  `).join("");

  output.innerHTML = `
    <h3>Analysis results</h3>

    <p class="muted">
      ${results.length} moves analysed.
      Scores are approximate engine evaluation losses.
    </p>

    <div class="opening-row">
      <b>Best: ${counts.Best}</b>
      <b>Excellent: ${counts.Excellent}</b>
      <b>Good: ${counts.Good}</b>
      <b>Inaccuracies: ${counts.Inaccuracy}</b>
      <b>Mistakes: ${counts.Mistake}</b>
      <b>Blunders: ${counts.Blunder}</b>
    </div>

    <div style="overflow-x:auto">
      <table>
        <thead>
          <tr>
            <th>Move</th>
            <th>Player</th>
            <th>Played</th>
            <th>Evaluation loss</th>
            <th>Classification</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

/* ---------------- CHESS.COM IMPORTER ---------------- */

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
    ["checkmated", "timeout", "resigned", "abandoned"].includes(theirs?.result)
  ) {
    result = "win";
  }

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
  status.textContent = "Connecting to Chess.com public archives...";

  const archiveResponse = await fetch(
    ARCHIVE + encodeURIComponent(username.toLowerCase()) + "/games/archives"
  );

  if (!archiveResponse.ok) {
    throw new Error(
      archiveResponse.status === 404
        ? "Player or public game archives not found."
        : `Chess.com archive request failed (${archiveResponse.status}).`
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
    status.textContent = `Importing archive ${i + 1} of ${recent.length}...`;

    const response = await fetch(recent[i]);
    if (!response.ok) continue;

    const data = await response.json();
    collected.push(...(data.games || []));
  }

  return collected
    .sort((a, b) => (b.end_time || 0) - (a.end_time || 0))
    .slice(0, 500);
}

/* ---------------- IMPORT FORM ---------------- */

$("#usernameForm").addEventListener("submit", async e => {
  e.preventDefault();

  const username = $("#username").value.trim();
  if (!username) return;

  const btn = e.submitter;
  btn.disabled = true;
  btn.textContent = "Importing...";

  try {
    games = await loadGames(username);

    if (!games.length) {
      throw new Error("No games found in the most recent archives.");
    }

    window.playerName = username;

    $("#profileName").textContent = username;
    $("#connectPanel").classList.add("hidden");
    $("#dashboard").classList.remove("hidden");

    renderDashboard();

    $("#importStatus").textContent =
      `Imported ${games.length} games.`;

  } catch (error) {
    $("#importStatus").textContent = error.message;
    $("#importStatus").style.color = "var(--red)";
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Import games <span>↗</span>';
  }
});

/* ---------------- DASHBOARD ---------------- */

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

  $("#recordText").textContent =
    `${w} wins · ${d} draws · ${l} losses`;

  const white = stats.filter(x => x.white).length;

  $("#favColor").textContent =
    white > games.length / 2
      ? "White"
      : white < games.length / 2
        ? "Black"
        : "Even";

  $("#resultsBars").innerHTML = stats
    .slice(0, 24)
    .reverse()
    .map((x, i) => `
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

  $("#openingReport").innerHTML = sorted
    .slice(0, 5)
    .map(([name, v]) => `
      <div class="opening-row">
        <b>${escapeHTML(name)}</b>
        <small>${v.n} games · ${Math.round(v.w / v.n * 100)}% wins</small>
      </div>
    `).join("") ||
    '<p class="muted">No opening data available.</p>';

  $("#focusList").innerHTML = `
    <div class="focus-item">
      <b>Review your lowest-scoring openings</b>
      <small>Inspect common lines and compare them with master-game data.</small>
    </div>
    <div class="focus-item">
      <b>Analyse critical moments</b>
      <small>Use Stockfish to identify inaccuracies, mistakes and blunders.</small>
    </div>
    <div class="focus-item">
      <b>Turn errors into repetitions</b>
      <small>Use engine-verified positions for future training.</small>
    </div>
  `;

  renderGames();
}

/* ---------------- GAME LIST ---------------- */

function renderGames() {
  const filter = $("#gameFilter").value;

  $("#gamesTable").innerHTML = games
    .map((g, i) => ({ g, i, ...resultFor(g, window.playerName) }))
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
        <td>
          <button class="action-btn" onclick="openGame(${x.i})">
            Inspect ↗
          </button>
        </td>
      </tr>
    `).join("") ||
    '<tr><td colspan="5" class="muted">No games match this filter.</td></tr>';
}

$("#gameFilter").addEventListener("change", renderGames);

/* ---------------- GAME INSPECTOR ---------------- */

window.openGame = i => {
  const g = games[i];
  showTab("games");

  $("#tabContent").innerHTML = `
    <div class="tab-panel">
      <div class="eyebrow">GAME INSPECTOR</div>

      <h2>
        ${escapeHTML(g.white?.username)}
        vs
        ${escapeHTML(g.black?.username)}
      </h2>

      <p class="muted">
        ${escapeHTML(pgnOpening(g.pgn || ""))}
        ·
        ${new Date((g.end_time || 0) * 1000).toLocaleString()}
      </p>

      <div class="game-detail">
        <div>
          <div class="board-placeholder">
            Board rendering can be added with chessground.
            <br>♜ ♞ ♝ ♛ ♚
          </div>
        </div>

        <div>
          <h3>Game moves (PGN)</h3>

          <div class="line-list">
            ${escapeHTML(g.pgn || "No PGN supplied.")}
          </div>

          <p class="muted">
            Analyse this game using Stockfish 19.
          </p>

          <button
            id="analyseButton"
            class="action-btn"
            onclick="analyseGame(${i})">
            Analyse with Stockfish
          </button>
        </div>
      </div>

      <div id="analysisResults"></div>
    </div>
  `;
};

/* ---------------- NAVIGATION ---------------- */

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

  const views = {
    games: `
      <div class="tab-panel">
        <div class="eyebrow">GAME ANALYSIS</div>
        <h2>Understand every critical decision.</h2>
        <p class="muted">
          Select a game from your dashboard to analyse it with Stockfish.
        </p>
        <button class="action-btn" onclick="showTab('overview')">
          ← Back to dashboard
        </button>
      </div>
    `,

    patterns: `
      <div class="tab-panel">
        <div class="eyebrow">WEAKNESS DETECTION</div>
        <h2>Find the habits behind your losses.</h2>
        <p class="muted">
          Move classifications are available in individual game analysis.
          Tactical pattern detection is a future feature.
        </p>
      </div>
    `,

    repertoire: `
      <div class="tab-panel">
        <div class="eyebrow">OPENING LAB · PUBLIC DATA</div>
        <h2>Explore opening lines.</h2>

        <p class="muted">
          Query Lichess's public opening explorer using a FEN position.
        </p>

        <div class="input-row">
          <input
            id="fenInput"
            value="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
          >
          <button class="primary" onclick="lookupOpening()">
            Explore position
          </button>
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
          Spaced-repetition training is not yet implemented.
          First analyse your games and identify mistakes.
        </p>
      </div>
    `
  };

  $("#tabContent").innerHTML = views[tab];
}

document.querySelectorAll(".nav").forEach(n => {
  n.addEventListener("click", () => showTab(n.dataset.tab));
});

/* ---------------- LICHESS OPENING EXPLORER ---------------- */

window.lookupOpening = async () => {
  const out = $("#openingResults");
  const fen = $("#fenInput").value.trim();

  out.innerHTML =
    '<p class="muted">Looking up public master-game statistics...</p>';

  try {
    const url =
      OPENING_API +
      "?variant=standard&fen=" +
      encodeURIComponent(fen) +
      "&moves=12";

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("Explorer request failed");
    }

    const data = await response.json();
    const total = data.white + data.draws + data.black;

    out.innerHTML = `
      <p class="muted">
        Master-game sample: ${total.toLocaleString()} games
        · White ${data.white}
        · Draws ${data.draws}
        · Black ${data.black}
      </p>
    ` + (data.moves || []).slice(0, 20).map(m => `
      <div class="opening-row">
        <b>${escapeHTML(m.san)}</b>
        <small>
          ${m.white + m.draws + m.black} games
          · ${m.white} white wins
          · ${m.draws} draws
          · ${m.black} black wins
        </small>
      </div>
    `).join("") ||
      '<p class="muted">No explorer lines returned.</p>';

  } catch (error) {
    out.innerHTML =
      `<p class="muted">${escapeHTML(error.message)}. Try again later.</p>`;
  }
};
