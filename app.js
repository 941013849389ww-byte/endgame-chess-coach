/* =========================================================
   ENDGAME — CHESS.COM + STOCKFISH 19 + CHESSCHICKEN
   Complete app.js replacement.
   Requires chess.js 0.10.3 and Stockfish files in repo root.
   ========================================================= */

"use strict";

/* ----------------------------- Configuration ----------------------------- */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const BOARD_IMAGE = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQkL3v28u3Kz-jd_OCEqRjvdli-vUejNgNS7BCEr9RMCg&s=10";
const CHICKEN_IMAGE = "https://png.pngtree.com/png-vector/20240303/ourmid/pngtree-chicken-image-without-background-png-image_11890694.png";
const REACTION_SHEET = "https://chesscom.shop/cdn/shop/files/accesories-sticker-sheet-reactions-00.jpg?v=1790005476";
const PIECE_BASE = "https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/rhosgfx/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";
const CHESSCOM_API = "https://api.chess.com/pub";
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const GROQ_API_KEY = "gsk_QT8UgL1DMjySjx16xSZ5WGdyb3FYQyAbHGJBuTMsMrs6ZGTDGBO";

const STOCKFISH_JS = "./stockfish-19-lite-single.js";

const STORAGE = {
  username: "endgameUsername",
  games: "endgameGames",
  puzzles: "endgamePersonalPuzzles",
  settings: "endgameSettings"
};

const PIECE_NAMES = {
  p: "pawn", n: "knight", b: "bishop",
  r: "rook", q: "queen", k: "king"
};

const PIECE_VALUES = {
  p: 1, n: 3, b: 3.2, r: 5, q: 9, k: 0
};

/* ----------------------------- Application State ----------------------------- */

let games = [];
let analysedGames = [];
let allMoveAnalyses = [];
let personalPuzzles = [];
let currentGame = null;
let currentGameIndex = 0;
let currentTrainerPuzzle = null;
let currentTrainerGame = null;
let currentTrainerPly = 0;
let currentTrainerChess = null;
let selectedTrainerSquare = null;
let trainerLegalTargets = [];
let dailyPuzzle = null;
let dailyPuzzleChess = null;
let dailyPuzzleMoves = [];
let dailyPuzzleIndex = 0;
let openingResults = [];
let openingPractice = null;
let chickenMessages = [];
let stockfishReady = false;
let stockfishWorker = null;
let engineQueue = Promise.resolve();
let engineRequestId = 0;
let massAnalysisRunning = false;
let activeTab = "dashboard";
let selectedGameMoves = [];
let gameBoardChess = null;
let gameBoardPly = 0;
let gameBoardOrientation = "white";

let settings = {
  depth: 14,
  skill: 10,
  username: localStorage.getItem(STORAGE.username) || ""
};

try {
  const savedGames = JSON.parse(localStorage.getItem(STORAGE.games) || "[]");
  if (Array.isArray(savedGames)) games = savedGames;
} catch (_) {}

try {
  const savedPuzzles = JSON.parse(localStorage.getItem(STORAGE.puzzles) || "[]");
  if (Array.isArray(savedPuzzles)) personalPuzzles = savedPuzzles;
} catch (_) {}

try {
  settings = {
    ...settings,
    ...JSON.parse(localStorage.getItem(STORAGE.settings) || "{}")
  };
} catch (_) {}

/* ----------------------------- Helpers ----------------------------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[ch]);
}

function saveSettings() {
  localStorage.setItem(STORAGE.settings, JSON.stringify(settings));
}

function saveGames() {
  try {
    localStorage.setItem(STORAGE.games, JSON.stringify(games));
  } catch (error) {
    console.warn("Could not save games locally:", error);
  }
}

function savePuzzles() {
  try {
    localStorage.setItem(STORAGE.puzzles, JSON.stringify(personalPuzzles));
  } catch (error) {
    console.warn("Could not save puzzles locally:", error);
  }
}

function setText(selector, value) {
  const element = $(selector);
  if (element) element.textContent = value;
}

function setHTML(selector, value) {
  const element = $(selector);
  if (element) element.innerHTML = value;
}

function showMessage(message, type = "info") {
  let toast = $("#endgameToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "endgameToast";
    document.body.appendChild(toast);
  }
  toast.className = `endgame-toast ${type}`;
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(showMessage.timer);
  showMessage.timer = setTimeout(() => toast.classList.remove("visible"), 3500);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function formatDate(value) {
  if (!value) return "Unknown date";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString();
}

function formatEval(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const pawns = value / 100;
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(2)}`;
}

function playerColorForGame(game, username = settings.username) {
  const white = (game.white?.username || game.white?.["@id"] || "").toLowerCase();
  const black = (game.black?.username || game.black?.["@id"] || "").toLowerCase();
  const target = String(username || "").toLowerCase();
  if (white === target) return "w";
  if (black === target) return "b";
  return "w";
}

function gameResultForPlayer(game, color) {
  const result = game.white?.result || "";
  const blackResult = game.black?.result || "";
  if (color === "w") {
    if (result === "win") return "Win";
    if (result === "checkmated" || result === "lose") return "Loss";
  } else {
    if (blackResult === "win") return "Win";
    if (blackResult === "checkmated" || blackResult === "lose") return "Loss";
  }
  if (result === "agreed" || blackResult === "agreed") return "Draw";
  return "—";
}

function safeChess() {
  if (typeof Chess !== "function") {
    showMessage("Chess.js did not load. Check the chess.js script in index.html.", "error");
    return null;
  }
  return new Chess();
}

/* ----------------------------- Injected Styling ----------------------------- */

(function injectEndgameStyles() {
  if ($("#endgameInjectedStyles")) return;

  const style = document.createElement("style");
  style.id = "endgameInjectedStyles";
  style.textContent = `
    :root {
      --eg-bg:#101419; --eg-panel:#191f26; --eg-panel2:#222a33;
      --eg-text:#edf1f5; --eg-muted:#9ba8b5; --eg-accent:#d9a441;
      --eg-border:rgba(255,255,255,.09); --eg-green:#59b987;
      --eg-red:#e16f70; --eg-blue:#72aee6;
    }
    #endgameToast {
      position:fixed; z-index:99999; bottom:22px; left:50%;
      transform:translate(-50%,20px); opacity:0; pointer-events:none;
      background:#26313b; color:white; padding:12px 18px;
      border-radius:12px; box-shadow:0 8px 30px #0006;
      transition:.2s; max-width:90vw; font-size:14px;
    }
    #endgameToast.visible {opacity:1; transform:translate(-50%,0)}
    #endgameToast.error {background:#7d3338}
    #endgameToast.success {background:#276448}
    .eg-card,.weakness-card,.trainer-card,.stat-card,.opening-card {
      background:var(--eg-panel); border:1px solid var(--eg-border);
      border-radius:14px; padding:16px; color:var(--eg-text);
    }
    .eg-muted {color:var(--eg-muted)}
    .eg-row {display:flex; gap:12px; flex-wrap:wrap; align-items:center}
    .eg-grid {display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
    .eg-button,.eg-card button,.trainer-card button {
      background:var(--eg-accent); color:#171717; border:0;
      border-radius:9px; padding:9px 13px; font-weight:700; cursor:pointer;
    }
    .eg-button.secondary {background:var(--eg-panel2);color:var(--eg-text);border:1px solid var(--eg-border)}
    .eg-button:disabled {opacity:.45;cursor:not-allowed}
    .eg-progress {height:8px;background:#303943;border-radius:20px;overflow:hidden}
    .eg-progress span {display:block;height:100%;background:var(--eg-accent);width:0;transition:width .2s}
    .eg-board {
      display:grid;grid-template-columns:repeat(8,1fr);width:min(100%,520px);
      aspect-ratio:1;border:5px solid #342e29;border-radius:4px;overflow:hidden;
      background:#ddd;
    }
    .eg-square {position:relative;display:grid;place-items:center;aspect-ratio:1;cursor:pointer}
    .eg-square.light {background:#eee3cf}
    .eg-square.dark {background:#9a7659}
    .eg-square.selected {box-shadow:inset 0 0 0 4px #e8c34d}
    .eg-square.target:after {content:"";position:absolute;width:25%;height:25%;border-radius:50%;background:#286b46aa}
    .eg-square img {width:90%;height:90%;object-fit:contain;pointer-events:none;z-index:1}
    .eg-square .coordinate {position:absolute;font-size:9px;left:3px;bottom:2px;color:#51483d;opacity:.7}
    .eg-move-list {display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
    .eg-move {background:var(--eg-panel2);padding:5px 8px;border-radius:6px;font-size:13px}
    .eg-badge {display:inline-block;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:800}
    .eg-badge.Best,.eg-badge.Brilliant {background:#225d46;color:#a9f1ca}
    .eg-badge.Excellent {background:#285c70;color:#b9e8ff}
    .eg-badge.Good {background:#3e6040;color:#d0f0c9}
    .eg-badge.Inaccuracy {background:#806a2d;color:#ffe7a1}
    .eg-badge.Mistake {background:#8c4d28;color:#ffd0a6}
    .eg-badge.Blunder {background:#85363b;color:#ffd0d0}
    .eg-sticker {width:34px;height:34px;object-fit:cover;object-position:center;border-radius:8px}
    .eg-line {display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--eg-border)}
    .eg-chat {position:fixed;right:20px;bottom:20px;z-index:9000}
    .eg-chat-toggle {width:68px;height:68px;border:0;border-radius:50%;background:#e8c45b;cursor:pointer;box-shadow:0 6px 25px #0006}
    .eg-chat-toggle img {width:90%;height:90%;object-fit:contain}
    .eg-chat-panel {display:none;width:min(360px,calc(100vw - 32px));height:440px;background:var(--eg-panel);border:1px solid var(--eg-border);border-radius:16px;overflow:hidden;box-shadow:0 10px 40px #0008;margin-bottom:10px;color:var(--eg-text)}
    .eg-chat-panel.open {display:flex;flex-direction:column}
    .eg-chat-head {padding:12px;background:var(--eg-panel2);font-weight:800}
    .eg-chat-log {padding:12px;overflow:auto;flex:1}
    .eg-chat-msg {padding:9px 11px;border-radius:10px;background:var(--eg-panel2);margin:7px 0;white-space:pre-wrap;font-size:13px}
    .eg-chat-msg.user {background:#465b6b}
    .eg-chat-form {display:flex;padding:10px;gap:6px}
    .eg-chat-form input {min-width:0;flex:1;background:#101419;color:white;border:1px solid var(--eg-border);border-radius:8px;padding:9px}
    @media(max-width:650px) {
      .eg-board {width:100%}
      .eg-chat {right:12px;bottom:12px}
      .eg-chat-toggle {width:58px;height:58px}
    }
  `;
  document.head.appendChild(style);
})();

/* ----------------------------- Stockfish 19 ----------------------------- */

function startStockfish() {
  if (stockfishWorker) return Promise.resolve();

  return new Promise((resolve, reject) => {
    try {
      stockfishWorker = new Worker(STOCKFISH_JS);
      const timeout = setTimeout(() => {
        if (!stockfishReady) reject(new Error("Stockfish took too long to start."));
      }, 20000);

      stockfishWorker.onmessage = event => {
        const line = typeof event.data === "string" ? event.data : "";
        if (line.includes("uciok")) {
          stockfishWorker.postMessage("isready");
        }
        if (line.includes("readyok")) {
          stockfishReady = true;
          clearTimeout(timeout);
          console.info("Stockfish 19 is ready.");
          resolve();
        }
      };

      stockfishWorker.onerror = error => {
        clearTimeout(timeout);
        reject(error);
      };

      stockfishWorker.postMessage("uci");
    } catch (error) {
      reject(error);
    }
  });
}

function engineCommand(command, waitFor) {
  return new Promise((resolve, reject) => {
    if (!stockfishWorker || !stockfishReady) {
      reject(new Error("Stockfish is not ready."));
      return;
    }

    const requestId = ++engineRequestId;
    const lines = [];
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Stockfish evaluation timed out."));
    }, 45000);

    const previousHandler = stockfishWorker.onmessage;

    function cleanup() {
      clearTimeout(timeout);
      stockfishWorker.onmessage = previousHandler;
    }

    stockfishWorker.onmessage = event => {
      const line = typeof event.data === "string" ? event.data : "";
      lines.push(line);
      if (line.includes(waitFor)) {
        cleanup();
        resolve(lines);
      }
    };

    stockfishWorker.postMessage(command);
    engineCommand.lastRequest = requestId;
  });
}

async function evaluatePosition(fen, depth = settings.depth) {
  await startStockfish();
  const queued = engineQueue.then(async () => {
    await engineCommand("ucinewgame", "readyok").catch(() => []);
    await engineCommand("isready", "readyok");
    await engineCommand(`position fen ${fen}`, "readyok").catch(() => []);
    const lines = await engineCommand(`go depth ${clamp(depth, 1, 25)}`, "bestmove");
    return parseEngineOutput(lines);
  });

  engineQueue = queued.catch(() => {});
  return queued;
}

function parseEngineOutput(lines) {
  let best = null;
  let bestMove = null;
  let pv = [];
  let depth = 0;

  for (const line of lines) {
    if (line.startsWith("info ")) {
      const depthMatch = line.match(/\bdepth (\d+)/);
      if (depthMatch) depth = Math.max(depth, Number(depthMatch[1]));

      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
      const pvMatch = line.match(/\bpv (.+)$/);

      if (scoreMatch) {
        const type = scoreMatch[1];
        const value = Number(scoreMatch[2]);
        const score = type === "mate"
          ? (value > 0 ? 10000 - value : -10000 - value)
          : value;
        if (best === null || depth >= parseEngineOutput.bestDepth) {
          best = score;
          parseEngineOutput.bestDepth = depth;
          if (pvMatch) pv = pvMatch[1].trim().split(/\s+/);
        }
      }
    }

    if (line.startsWith("bestmove ")) {
      bestMove = line.split(/\s+/)[1] || null;
    }
  }

  parseEngineOutput.bestDepth = 0;
  return { score: best ?? 0, bestMove, pv, depth };
}

function evaluatePositionSafe(fen, depth) {
  return evaluatePosition(fen, depth).catch(error => {
    console.error(error);
    return { score: 0, bestMove: null, pv: [], depth: 0, error: error.message };
  });
}

/* ----------------------------- Chess.com Importer ----------------------------- */

async function fetchJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status}): ${url}`);
  return response.json();
}

function normalizeChessComGame(raw) {
  return {
    ...raw,
    pgn: raw.pgn || "",
    url: raw.url || "",
    time_control: raw.time_control || "",
    end_time: raw.end_time || 0,
    rated: raw.rated ?? false,
    time_class: raw.time_class || "unknown",
    white: raw.white || {},
    black: raw.black || {}
  };
}

async function importChessComGames(username, onProgress = () => {}) {
  const cleanUsername = String(username || "").trim();
  if (!cleanUsername) throw new Error("Enter your Chess.com username.");

  const archivesData = await fetchJSON(
    `${CHESSCOM_API}/player/${encodeURIComponent(cleanUsername)}/games/archives`
  );

  const archives = archivesData.archives || [];
  if (!archives.length) throw new Error("No public game archives were found.");

  const imported = [];
  const selectedArchives = archives.slice(-12);

  for (let i = 0; i < selectedArchives.length; i++) {
    onProgress(i + 1, selectedArchives.length);
    try {
      const data = await fetchJSON(selectedArchives[i]);
      for (const raw of (data.games || [])) {
        imported.push(normalizeChessComGame(raw));
      }
    } catch (error) {
      console.warn("Could not import archive:", selectedArchives[i], error);
    }
  }

  const unique = new Map();
  for (const game of imported) {
    const key = game.url || `${game.end_time}-${game.pgn.slice(0, 60)}`;
    unique.set(key, game);
  }

  return [...unique.values()].sort((a, b) => b.end_time - a.end_time);
}

async function handleImportGames() {
  const input = $("#chessUsername") || $("#usernameInput") || $("#username");
  const username = (input?.value || settings.username || "").trim();

  if (!username) {
    showMessage("Enter your Chess.com username first.", "error");
    return;
  }

  settings.username = username;
  localStorage.setItem(STORAGE.username, username);
  saveSettings();

  const button = $("#importGamesBtn") || $("#importBtn");
  if (button) {
    button.disabled = true;
    button.textContent = "Importing...";
  }

  try {
    const imported = await importChessComGames(username, (done, total) => {
      setText("#importStatus", `Importing archive ${done} of ${total}...`);
      setText("#importProgressText", `${done}/${total}`);
    });

    games = imported;
    saveGames();
    showMessage(`Imported ${games.length} public games.`, "success");
    renderGames();
    renderDashboard();
    renderOpeningLab();
    setText("#importStatus", `Imported ${games.length} games.`);
  } catch (error) {
    console.error(error);
    showMessage(error.message || "Could not import games.", "error");
    setText("#importStatus", error.message);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Import games";
    }
  }
}

function getGamePgn(game) {
  return game?.pgn || "";
}

function parseGame(game) {
  const chess = safeChess();
  if (!chess) return null;
  try {
    const ok = chess.load_pgn(getGamePgn(game), { sloppy: true });
    if (!ok) return null;
    return chess;
  } catch (error) {
    console.warn("Could not parse PGN:", error);
    return null;
  }
}

function getGameHeaders(game) {
  const chess = parseGame(game);
  return chess ? chess.header() : {};
}

function getOpeningName(game) {
  const headers = getGameHeaders(game);
  return headers.Opening || headers.ECO || "Unknown opening";
}

function getPlayerName(game, color) {
  return game?.[color]?.username ||
    game?.[color]?.["@id"]?.split("/").pop() ||
    headersName(game, color);
}

function headersName(game, color) {
  const headers = getGameHeaders(game);
  return headers[color === "white" ? "White" : "Black"] || "Unknown";
}
/* ----------------------------- Engine Evaluation Fix ----------------------------- */

// UCI position and ucinewgame commands do not return readyok.
// This evaluation function waits only for commands that produce a response.
async function evaluatePosition(fen, depth = settings.depth) {
  await startStockfish();

  const queued = engineQueue.then(async () => {
    stockfishWorker.postMessage("ucinewgame");
    await engineCommand("isready", "readyok");
    stockfishWorker.postMessage(`position fen ${fen}`);

    const lines = await engineCommand(
      `go depth ${clamp(depth, 1, 25)}`,
      "bestmove"
    );

    return parseEngineOutput(lines);
  });

  engineQueue = queued.catch(() => {});
  return queued;
}

/* ----------------------------- Move Quality Classification ----------------------------- */

function classifyMove(loss, isBestMove = false, brilliant = false) {
  if (brilliant) return "Brilliant";
  if (isBestMove || loss <= 0.03) return "Best";
  if (loss <= 0.10) return "Excellent";
  if (loss <= 0.30) return "Good";
  if (loss <= 1.00) return "Inaccuracy";
  if (loss <= 2.00) return "Mistake";
  return "Blunder";
}

function classifyMoveIcon(category) {
  const icons = {
    Brilliant: "!!",
    Best: "★",
    Excellent: "!",
    Good: "✓",
    Inaccuracy: "?!",
    Mistake: "?",
    Blunder: "??"
  };
  return icons[category] || "—";
}

function getMoveLoss(before, after) {
  // Scores are always from the perspective of the player to move.
  // After the played move, the opponent is to move, so invert that score.
  return Math.max(0, (before.score + after.score) / 100);
}

function isMaterialSacrifice(chess, move) {
  if (!move || !move.captured || move.captured === "p") return false;

  const after = safeChess();
  if (!after) return false;

  try {
    after.load(chess.fen());
    const played = after.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion || "q"
    });
    if (!played) return false;

    const movedPiece = after.get(move.to);
    if (!movedPiece || movedPiece.type === "p" || movedPiece.type === "k") {
      return false;
    }

    const enemy = movedPiece.color === "w" ? "b" : "w";
    const attackers = after.attackers(move.to, enemy);
    return attackers.length > 0;
  } catch (_) {
    return false;
  }
}

function sameUciMove(move, uci) {
  if (!move || !uci) return false;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci[4] || "";
  return move.from === from &&
    move.to === to &&
    (move.promotion || "") === promotion;
}

function moveDescription(move) {
  if (!move) return "Unknown move";
  return `${move.color === "w" ? "White" : "Black"} played ${move.san}`;
}

function explainMove(category, loss, move, bestMove) {
  const amount = `${loss.toFixed(2)} pawns`;

  if (category === "Brilliant") {
    return "A strong engine move that appears to offer material while creating a tactical opportunity. This is an Endgame heuristic, not Chess.com's official Brilliant classification.";
  }
  if (category === "Best") {
    return "This matches the engine's top choice or is effectively equal to it.";
  }
  if (category === "Excellent") {
    return "A very accurate move. The evaluation changed only slightly.";
  }
  if (category === "Good") {
    return "A sound move that keeps most of the position's value.";
  }
  if (category === "Inaccuracy") {
    return `This gave away about ${amount} compared with the engine's preferred continuation.`;
  }
  if (category === "Mistake") {
    return `This lost about ${amount}. The engine preferred ${bestMove || "another continuation"}.`;
  }
  if (category === "Blunder") {
    return `A serious error, losing about ${amount}. Look for the opponent's strongest reply.`;
  }
  return "The position was evaluated by Stockfish.";
}

/* ----------------------------- Analyse a Complete Game ----------------------------- */

async function analyseSingleGame(game, options = {}) {
  const chess = parseGame(game);
  if (!chess) throw new Error("This game's PGN could not be read.");

  const history = chess.history({ verbose: true });
  const start = safeChess();
  if (!start) throw new Error("Chess.js is unavailable.");

  const playerColor = playerColorForGame(game);
  const records = [];
  const replay = start;

  for (let i = 0; i < history.length; i++) {
    const move = history[i];
    const beforeFen = replay.fen();
    const beforeColor = replay.turn();

    if (beforeColor === playerColor) {
      const before = await evaluatePositionSafe(beforeFen, options.depth || settings.depth);
      const played = replay.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion || "q"
      });

      if (!played) continue;

      const after = await evaluatePositionSafe(
        replay.fen(),
        options.depth || settings.depth
      );

      const loss = getMoveLoss(before, after);
      const isBest = sameUciMove(move, before.bestMove);
      const brilliant = isBest && isMaterialSacrifice(
        (() => {
          const temp = safeChess();
          temp.load(beforeFen);
          return temp;
        })(),
        move
      );

      const category = classifyMove(loss, isBest, brilliant);

      records.push({
        gameUrl: game.url || "",
        gameDate: game.end_time || 0,
        opening: getOpeningName(game),
        playerColor,
        ply: i,
        moveNumber: move.moveNumber || Math.floor(i / 2) + 1,
        san: move.san,
        from: move.from,
        to: move.to,
        promotion: move.promotion || "",
        fen: beforeFen,
        afterFen: replay.fen(),
        beforeScore: before.score,
        afterScore: after.score,
        loss,
        category,
        bestMove: before.bestMove,
        bestLine: before.pv || [],
        explanation: explainMove(category, loss, move, before.bestMove)
      });
    } else {
      replay.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion || "q"
      });
    }

    if (options.onProgress) {
      options.onProgress(i + 1, history.length);
    }
  }

  return {
    game,
    playerColor,
    opening: getOpeningName(game),
    moves: records,
    totalPlies: history.length
  };
}

async function analyseCurrentGame() {
  const game = currentGame || games[currentGameIndex];
  if (!game) {
    showMessage("Select a game to analyse.", "error");
    return;
  }

  const button = $("#analyseGameBtn");
  if (button) {
    button.disabled = true;
    button.textContent = "Analysing...";
  }

  try {
    const result = await analyseSingleGame(game, {
      onProgress: (done, total) => {
        setText("#analysisProgress", `Analysing move ${done} of ${total}...`);
      }
    });

    currentGameAnalysis = result;
    renderGameAnalysis(result);
    showMessage("Game analysis complete.", "success");
  } catch (error) {
    console.error(error);
    showMessage(error.message || "Game analysis failed.", "error");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Analyse game";
    }
  }
}

let currentGameAnalysis = null;

function renderGameAnalysis(result) {
  const counts = countCategories(result.moves);
  const target = $("#gameAnalysis") || $("#analysisResults") || $("#gameReview");
  if (!target) return;

  const rows = result.moves.map((item, index) => `
    <div class="eg-line">
      <div>
        <strong>${item.moveNumber}${item.playerColor === "w" ? "." : "..."} ${escapeHTML(item.san)}</strong>
        <span class="eg-muted"> ${escapeHTML(item.opening)}</span>
        <div class="eg-muted">${escapeHTML(item.explanation)}</div>
      </div>
      <div style="text-align:right">
        <span class="eg-badge ${item.category}">${item.category}</span>
        <div class="eg-muted">${item.loss.toFixed(2)} pawns</div>
      </div>
    </div>
  `).join("");

  target.innerHTML = `
    <div class="eg-grid">
      ${Object.entries(counts).map(([name, count]) => `
        <div class="stat-card">
          <div class="eg-muted">${name}</div>
          <strong style="font-size:25px">${count}</strong>
        </div>
      `).join("")}
    </div>
    <h3 style="margin-top:22px">Your moves</h3>
    ${rows || "<p>No player moves were found.</p>"}
  `;

  renderMoveList(result.moves);
}

function countCategories(moves) {
  const names = [
    "Brilliant", "Best", "Excellent", "Good",
    "Inaccuracy", "Mistake", "Blunder"
  ];
  const counts = Object.fromEntries(names.map(name => [name, 0]));
  for (const move of moves || []) {
    if (Object.prototype.hasOwnProperty.call(counts, move.category)) {
      counts[move.category]++;
    }
  }
  return counts;
}

/* ----------------------------- Mass Analysis / Weakness Scan ----------------------------- */

function getWeaknessGroups(records) {
  const groups = {
    "Missed tactics": [],
    "Blunders": [],
    "Mistakes": [],
    "Inaccuracies": [],
    "Opening problems": [],
    "Endgame problems": []
  };

  for (const item of records) {
    if (item.category === "Blunder") groups.Blunders.push(item);
    if (item.category === "Mistake") groups.Mistakes.push(item);
    if (item.category === "Inaccuracy") groups.Inaccuracies.push(item);

    if (item.moveNumber <= 12 && item.loss >= 0.3) {
      groups["Opening problems"].push(item);
    }
    if (item.moveNumber >= 30 && item.loss >= 0.3) {
      groups["Endgame problems"].push(item);
    }
    if (item.loss >= 1 && item.bestMove) {
      groups["Missed tactics"].push(item);
    }
  }

  return groups;
}

function summarizeWeaknesses(records) {
  const groups = getWeaknessGroups(records);
  const summaries = [];

  for (const [name, items] of Object.entries(groups)) {
    if (!items.length) continue;

    const average = items.reduce((sum, item) => sum + item.loss, 0) / items.length;
    summaries.push({
      name,
      count: items.length,
      averageLoss: average,
      examples: [...items].sort((a, b) => b.loss - a.loss).slice(0, 5)
    });
  }

  return summaries.sort((a, b) =>
    (b.count * b.averageLoss) - (a.count * a.averageLoss)
  );
}

async function runWeaknessScan() {
  if (!games.length) {
    showMessage("Import your Chess.com games first.", "error");
    return;
  }
  if (massAnalysisRunning) return;

  massAnalysisRunning = true;
  allMoveAnalyses = [];
  analysedGames = [];

  const button = $("#weaknessScanBtn") || $("#analyseAllBtn");
  if (button) {
    button.disabled = true;
    button.textContent = "Scanning...";
  }

  const progress = $("#weaknessProgress");
  const bar = $("#weaknessProgressBar");

  try {
    const sample = games.slice(0, 100);

    for (let i = 0; i < sample.length; i++) {
      const game = sample[i];
      setText("#weaknessProgressText", `Analysing game ${i + 1} of ${sample.length}`);
      if (progress) progress.style.display = "block";
      if (bar) bar.style.width = `${((i + 1) / sample.length) * 100}%`;

      try {
        const result = await analyseSingleGame(game, { depth: settings.depth });
        analysedGames.push(result);
        allMoveAnalyses.push(...result.moves);
      } catch (error) {
        console.warn("Skipping game:", error);
      }

      if (i % 2 === 0) await sleep(20);
    }

    personalPuzzles = allMoveAnalyses
      .filter(item => item.loss >= 0.3)
      .sort((a, b) => b.loss - a.loss)
      .map((item, index) => ({
        ...item,
        id: `${item.gameDate}-${item.ply}-${index}`,
        solved: false
      }));

    savePuzzles();
    renderWeaknessReport();
    renderPersonalPuzzles();
    renderStatistics();
    showMessage("Your weakness scan is complete.", "success");
  } catch (error) {
    console.error(error);
    showMessage(error.message || "Weakness scan failed.", "error");
  } finally {
    massAnalysisRunning = false;
    if (button) {
      button.disabled = false;
      button.textContent = "Scan my games";
    }
    setText("#weaknessProgressText", `Analysed ${analysedGames.length} games.`);
  }
}

function renderWeaknessReport() {
  const target = $("#weaknessReport") || $("#weaknessResults") || $("#weaknessContent");
  if (!target) return;

  const summaries = summarizeWeaknesses(allMoveAnalyses);
  if (!summaries.length) {
    target.innerHTML = "<p>No significant recurring weaknesses were found in the analysed games.</p>";
    return;
  }

  target.innerHTML = summaries.map(summary => `
    <section class="weakness-card" style="margin:12px 0">
      <div class="eg-row" style="justify-content:space-between">
        <h3>${escapeHTML(summary.name)}</h3>
        <span class="eg-badge Mistake">${summary.count} examples</span>
      </div>
      <p class="eg-muted">Average evaluation loss: ${summary.averageLoss.toFixed(2)} pawns.</p>
      ${summary.examples.map(item => `
        <div class="eg-line">
          <div>
            <strong>Move ${item.moveNumber}: ${escapeHTML(item.san)}</strong>
            <div class="eg-muted">${escapeHTML(item.opening)}</div>
            <div class="eg-muted">${escapeHTML(item.explanation)}</div>
          </div>
          <div style="text-align:right">
            <span class="eg-badge ${item.category}">${item.category}</span>
            <div class="eg-muted">${item.loss.toFixed(2)}</div>
            <button class="eg-button secondary" onclick="openPuzzleById('${escapeHTML(item.gameDate + "-" + item.ply)}')">Study</button>
          </div>
        </div>
      `).join("")}
    </section>
  `).join("");
}

function openPuzzleById(partialId) {
  const puzzle = personalPuzzles.find(item =>
    String(item.id).startsWith(partialId)
  ) || personalPuzzles.find(item =>
    String(item.gameDate) === String(partialId).split("-")[0] &&
    String(item.ply) === String(partialId).split("-")[1]
  );

  if (!puzzle) {
    showMessage("That position is no longer in the puzzle queue.", "error");
    return;
  }

  startTrainerPuzzle(puzzle);
}
/* ----------------------------- Chessboard Rendering ----------------------------- */

function pieceImage(piece) {
  if (!piece) return "";
  const color = piece.color === "w" ? "w" : "b";
  const name = PIECE_NAMES[piece.type];
  return `${PIECE_BASE}${color}${name}.svg`;
}

function renderBoard(chess, options = {}) {
  if (!chess) return "";
  const orientation = options.orientation || "white";
  const selected = options.selected || null;
  const targets = options.targets || [];
  const interactive = Boolean(options.interactive);
  const files = orientation === "black"
    ? ["h", "g", "f", "e", "d", "c", "b", "a"]
    : ["a", "b", "c", "d", "e", "f", "g", "h"];
  const ranks = orientation === "black"
    ? [1, 2, 3, 4, 5, 6, 7, 8]
    : [8, 7, 6, 5, 4, 3, 2, 1];

  let html = `<div class="eg-board" style="background-image:url('${BOARD_IMAGE}');background-size:cover">`;

  ranks.forEach((rank, row) => {
    files.forEach((file, col) => {
      const square = `${file}${rank}`;
      const piece = chess.get(square);
      const light = (row + col) % 2 === 0;
      const isSelected = selected === square;
      const isTarget = targets.includes(square);

      html += `
        <div class="eg-square ${light ? "light" : "dark"} ${isSelected ? "selected" : ""} ${isTarget ? "target" : ""}"
          data-square="${square}" ${interactive ? 'role="button" tabindex="0"' : ""}>
          ${piece ? `<img draggable="false" alt="${piece.color}${piece.type}" src="${pieceImage(piece)}">` : ""}
          ${col === 0 ? `<span class="coordinate">${rank}</span>` : ""}
          ${row === 7 ? `<span class="coordinate" style="left:auto;right:3px;top:2px;bottom:auto">${file}</span>` : ""}
        </div>`;
    });
  });

  html += "</div>";
  return html;
}

function bindBoardClicks(container, callback) {
  if (!container) return;
  container.querySelectorAll(".eg-square").forEach(square => {
    square.addEventListener("click", () => callback(square.dataset.square));
    square.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        callback(square.dataset.square);
      }
    });
  });
}

function renderStaticGameBoard(chess, orientation = "white", targetSelector = "#gameBoard") {
  const target = $(targetSelector);
  if (!target) return;
  target.innerHTML = renderBoard(chess, { orientation });
}

/* ----------------------------- Trainer Board ----------------------------- */

function startTrainerPuzzle(puzzle) {
  if (!puzzle) return;
  currentTrainerPuzzle = puzzle;
  selectedTrainerSquare = null;
  trainerLegalTargets = [];

  currentTrainerChess = safeChess();
  if (!currentTrainerChess) return;

  try {
    currentTrainerChess.load(puzzle.fen);
  } catch (_) {
    showMessage("This puzzle position could not be loaded.", "error");
    return;
  }

  const game = games.find(item => item.url === puzzle.gameUrl) ||
    games.find(item => item.end_time === puzzle.gameDate);
  currentTrainerGame = game || null;
  currentTrainerPly = puzzle.ply || 0;

  renderTrainer();
  const tab = $("#trainer") || $("#mistakeTrainer");
  if (tab) tab.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderTrainer() {
  const target = $("#trainerBoard") || $("#mistakeBoard") || $("#personalPuzzleBoard");
  if (!target || !currentTrainerChess || !currentTrainerPuzzle) return;

  const orientation = currentTrainerPuzzle.playerColor === "b" ? "black" : "white";

  target.innerHTML = `
    <div class="trainer-card">
      <div class="eg-row" style="justify-content:space-between">
        <strong>Personal mistake puzzle</strong>
        <span class="eg-badge ${currentTrainerPuzzle.category || "Mistake"}">
          ${escapeHTML(currentTrainerPuzzle.category || "Study")}
        </span>
      </div>
      <p class="eg-muted">Find the strongest move in this position.</p>
      ${renderBoard(currentTrainerChess, {
        orientation,
        selected: selectedTrainerSquare,
        targets: trainerLegalTargets,
        interactive: true
      })}
      <div class="eg-move-list">
        <span class="eg-move">Your move: ${escapeHTML(currentTrainerPuzzle.san || "—")}</span>
        <span class="eg-move">Best move: ${escapeHTML(currentTrainerPuzzle.bestMove || "—")}</span>
      </div>
      <p id="trainerFeedback" class="eg-muted"></p>
      <div class="eg-row" style="margin-top:12px">
        <button class="eg-button" id="trainerTryBtn">Try yourself</button>
        <button class="eg-button secondary" id="trainerHintBtn">Hint</button>
        <button class="eg-button secondary" id="trainerShowBtn">Show best move</button>
        <button class="eg-button secondary" id="trainerLineBtn">Show line</button>
        <button class="eg-button secondary" id="trainerNextBtn">Next puzzle</button>
      </div>
    </div>
  `;

  bindBoardClicks(target, onTrainerSquareClick);
  $("#trainerHintBtn")?.addEventListener("click", showTrainerHint);
  $("#trainerShowBtn")?.addEventListener("click", showTrainerBestMove);
  $("#trainerLineBtn")?.addEventListener("click", showTrainerLine);
  $("#trainerNextBtn")?.addEventListener("click", nextTrainerPuzzle);
  $("#trainerTryBtn")?.addEventListener("click", () => {
    setText("#trainerFeedback", "Select one of your pieces, then choose a highlighted destination square.");
  });
}

function onTrainerSquareClick(square) {
  if (!currentTrainerChess || !currentTrainerPuzzle) return;

  const piece = currentTrainerChess.get(square);

  if (selectedTrainerSquare) {
    const move = currentTrainerChess.move({
      from: selectedTrainerSquare,
      to: square,
      promotion: "q"
    });

    if (move) {
      const playedUci = `${move.from}${move.to}${move.promotion || ""}`;
      const correct = playedUci === currentTrainerPuzzle.bestMove;

      if (correct) {
        setText("#trainerFeedback", `Correct! ${move.san} is Stockfish's top move.`);
        showMessage("Puzzle solved!", "success");
        currentTrainerPuzzle.solved = true;
        savePuzzles();
      } else {
        currentTrainerChess.undo();
        setText("#trainerFeedback", "That move is legal, but it isn't the engine's top move. Try again.");
      }

      selectedTrainerSquare = null;
      trainerLegalTargets = [];
      renderTrainer();
      return;
    }
  }

  if (piece && piece.color === currentTrainerChess.turn()) {
    selectedTrainerSquare = square;
    trainerLegalTargets = currentTrainerChess.moves({
      square,
      verbose: true
    }).map(move => move.to);
  } else {
    selectedTrainerSquare = null;
    trainerLegalTargets = [];
  }

  renderTrainer();
}

function showTrainerHint() {
  if (!currentTrainerPuzzle) return;
  const move = currentTrainerPuzzle.bestMove || "";
  setText("#trainerFeedback",
    move.length >= 4
      ? `Hint: move a piece from ${move.slice(0, 2)} to ${move.slice(2, 4)}.`
      : "Try to find a forcing move."
  );
}

function showTrainerBestMove() {
  if (!currentTrainerPuzzle) return;
  const move = currentTrainerPuzzle.bestMove || "Unknown";
  setText("#trainerFeedback", `Stockfish's top move is ${move}.`);
}

function showTrainerLine() {
  if (!currentTrainerPuzzle) return;

  const line = currentTrainerPuzzle.bestLine || [];
  const best = currentTrainerPuzzle.bestMove;
  const text = line.length
    ? line.slice(0, 8).join(" ")
    : best || "No continuation was saved.";

  setText("#trainerFeedback", `Engine line: ${text}`);
}

function nextTrainerPuzzle() {
  const queue = personalPuzzles.filter(item => !item.solved);
  if (!queue.length) {
    showMessage("You've completed your current personal puzzle queue.", "success");
    return;
  }
  const next = queue[0];
  startTrainerPuzzle(next);
}

function renderPersonalPuzzles() {
  const target = $("#personalPuzzles") || $("#personalPuzzleList");
  if (!target) return;

  const unsolved = personalPuzzles.filter(item => !item.solved);
  if (!unsolved.length) {
    target.innerHTML = "<p class='eg-muted'>No personal puzzles yet. Run a weakness scan to create puzzles from your mistakes.</p>";
    return;
  }

  target.innerHTML = `
    <p class="eg-muted">${unsolved.length} positions waiting to be practised.</p>
    ${unsolved.slice(0, 40).map((item, index) => `
      <div class="eg-line">
        <div>
          <strong>${index + 1}. ${escapeHTML(item.category || "Study")} — ${escapeHTML(item.san || "Position")}</strong>
          <div class="eg-muted">${escapeHTML(item.opening || "Unknown opening")} · ${item.loss.toFixed(2)} pawns lost</div>
        </div>
        <button class="eg-button secondary" data-puzzle-index="${index}">Solve</button>
      </div>
    `).join("")}
  `;

  target.querySelectorAll("[data-puzzle-index]").forEach(button => {
    button.addEventListener("click", () => {
      startTrainerPuzzle(unsolved[Number(button.dataset.puzzleIndex)]);
    });
  });
}

/* ----------------------------- Daily Lichess Puzzle ----------------------------- */

async function loadDailyPuzzle() {
  const target = $("#dailyPuzzle") || $("#dailyPuzzleContent");
  if (target) target.innerHTML = "<p>Loading today's puzzle...</p>";

  try {
    const data = await fetchJSON("https://lichess.org/api/puzzle");
    dailyPuzzle = data;
    const game = safeChess();

    if (!game || !data.game?.pgn) throw new Error("Puzzle PGN was missing.");
    game.load_pgn(data.game.pgn, { sloppy: true });

    const puzzle = data.puzzle || {};
    const initialPly = Number(puzzle.initialPly || 0);
    const moves = game.history({ verbose: true });

    dailyPuzzleChess = safeChess();
    for (let i = 0; i < Math.min(initialPly, moves.length); i++) {
      const move = moves[i];
      dailyPuzzleChess.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion || "q"
      });
    }

    dailyPuzzleMoves = puzzle.solution || [];
    dailyPuzzleIndex = 0;
    renderDailyPuzzle();
  } catch (error) {
    console.error(error);
    if (target) {
      target.innerHTML = `<p class="eg-muted">Today's puzzle couldn't be loaded. Please try again later.</p>`;
    }
  }
}

function renderDailyPuzzle() {
  const target = $("#dailyPuzzle") || $("#dailyPuzzleContent");
  if (!target || !dailyPuzzleChess) return;

  target.innerHTML = `
    <div class="eg-card">
      <h3>Daily chess puzzle</h3>
      <p class="eg-muted">Find the best move. The position is supplied by Lichess.</p>
      ${renderBoard(dailyPuzzleChess, {
        orientation: dailyPuzzleChess.turn() === "b" ? "black" : "white"
      })}
      <div id="dailyPuzzleFeedback" class="eg-muted" style="margin:10px 0"></div>
      <div class="eg-row">
        <button class="eg-button" id="dailyRevealBtn">Reveal solution</button>
        <button class="eg-button secondary" id="dailyResetBtn">Reset puzzle</button>
      </div>
    </div>
  `;

  $("#dailyRevealBtn")?.addEventListener("click", () => {
    setText("#dailyPuzzleFeedback",
      dailyPuzzleMoves.length
        ? `Solution: ${dailyPuzzleMoves.join(" ")}`
        : "No solution was provided."
    );
  });

  $("#dailyResetBtn")?.addEventListener("click", loadDailyPuzzle);
}

/* ----------------------------- Game List and Game Viewer ----------------------------- */

function renderGames() {
  const target = $("#gamesList") || $("#gameList") || $("#games");
  if (!target) return;

  if (!games.length) {
    target.innerHTML = "<p class='eg-muted'>No games imported yet. Enter your Chess.com username to get started.</p>";
    return;
  }

  const filter = ($("#gameFilter")?.value || "").toLowerCase();
  const filtered = games.filter(game => {
    const white = getPlayerName(game, "white").toLowerCase();
    const black = getPlayerName(game, "black").toLowerCase();
    const opening = getOpeningName(game).toLowerCase();
    return !filter || white.includes(filter) || black.includes(filter) || opening.includes(filter);
  });

  target.innerHTML = filtered.slice(0, 100).map((game, index) => {
    const color = playerColorForGame(game);
    const result = gameResultForPlayer(game, color);
    const date = game.end_time ? formatDate(game.end_time * 1000) : "Unknown date";

    return `
      <div class="eg-line">
        <div>
          <strong>${escapeHTML(getPlayerName(game, "white"))} vs ${escapeHTML(getPlayerName(game, "black"))}</strong>
          <div class="eg-muted">${escapeHTML(getOpeningName(game))} · ${date} · ${escapeHTML(game.time_class)}</div>
        </div>
        <div style="text-align:right">
          <span>${result}</span><br>
          <button class="eg-button secondary" data-game-url="${escapeHTML(game.url || "")}">Review</button>
        </div>
      </div>
    `;
  }).join("");

  target.querySelectorAll("[data-game-url]").forEach(button => {
    button.addEventListener("click", () => {
      const game = games.find(item => item.url === button.dataset.gameUrl);
      if (game) openGame(game);
    });
  });
}

function openGame(game) {
  currentGame = game;
  currentGameIndex = games.indexOf(game);
  gameBoardChess = parseGame(game);

  if (!gameBoardChess) {
    showMessage("Could not open this game's PGN.", "error");
    return;
  }

  const history = gameBoardChess.history({ verbose: true });
  selectedGameMoves = history;
  gameBoardPly = 0;
  gameBoardChess = safeChess();
  renderGameViewer();

  const viewer = $("#gameViewer") || $("#gameReview");
  if (viewer) viewer.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderGameViewer() {
  const target = $("#gameViewer") || $("#gameReview");
  if (!target || !currentGame) return;

  const chess = safeChess();
  const moveList = selectedGameMoves || [];

  for (let i = 0; i < gameBoardPly; i++) {
    const move = moveList[i];
    chess.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion || "q"
    });
  }

  gameBoardChess = chess;

  target.innerHTML = `
    <div class="eg-card">
      <h3>${escapeHTML(getPlayerName(currentGame, "white"))} vs ${escapeHTML(getPlayerName(currentGame, "black"))}</h3>
      <div id="viewerBoard">${renderBoard(chess, { orientation: "white" })}</div>
      <div class="eg-row" style="margin-top:12px">
        <button class="eg-button secondary" id="viewerStart">Start</button>
        <button class="eg-button secondary" id="viewerBack">Previous</button>
        <button class="eg-button secondary" id="viewerForward">Next</button>
        <button class="eg-button secondary" id="viewerEnd">End</button>
        <button class="eg-button" id="analyseGameBtn">Analyse game</button>
      </div>
      <p class="eg-muted">Move ${gameBoardPly} of ${moveList.length}</p>
      <div id="analysisProgress" class="eg-muted"></div>
      <div id="gameAnalysis"></div>
    </div>
  `;

  $("#viewerStart")?.addEventListener("click", () => setViewerPly(0));
  $("#viewerBack")?.addEventListener("click", () => setViewerPly(gameBoardPly - 1));
  $("#viewerForward")?.addEventListener("click", () => setViewerPly(gameBoardPly + 1));
  $("#viewerEnd")?.addEventListener("click", () => setViewerPly(moveList.length));
  $("#analyseGameBtn")?.addEventListener("click", analyseCurrentGame);
}

function setViewerPly(ply) {
  gameBoardPly = clamp(ply, 0, selectedGameMoves.length);
  renderGameViewer();
}

/* ----------------------------- Opening Lab ----------------------------- */

async function searchOpeningExplorer(fen = "startpos") {
  const params = new URLSearchParams({
    variant: "standard",
    speeds: "blitz,rapid,classical",
    ratings: "1600,1800,2000,2200,2500"
  });

  if (fen !== "startpos") params.set("fen", fen);

  const data = await fetchJSON(`${OPENING_API}?${params}`);
  return data;
}

async function renderOpeningLab() {
  const target = $("#openingLab") || $("#openingContent");
  if (!target) return;

  const openingCounts = {};
  for (const game of games) {
    const opening = getOpeningName(game);
    openingCounts[opening] = (openingCounts[opening] || 0) + 1;
  }

  const entries = Object.entries(openingCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);

  target.innerHTML = `
    <div class="eg-card">
      <h3>Your opening repertoire</h3>
      ${entries.length ? entries.map(([name, count]) => `
        <div class="eg-line">
          <span>${escapeHTML(name)}</span>
          <strong>${count} games</strong>
        </div>
      `).join("") : "<p class='eg-muted'>Import games to see your opening repertoire.</p>"}
      <h3 style="margin-top:20px">Opening explorer</h3>
      <p class="eg-muted">Look up common continuations from the Lichess opening database.</p>
      <div class="eg-row">
        <input id="openingFenInput" placeholder="Starting position or FEN" style="flex:1;min-width:180px;padding:10px;border-radius:8px">
        <button class="eg-button" id="openingSearchBtn">Search lines</button>
      </div>
      <div id="openingExplorerResults"></div>
    </div>
  `;

  $("#openingSearchBtn")?.addEventListener("click", searchOpeningLines);
}

async function searchOpeningLines() {
  const fen = ($("#openingFenInput")?.value || "").trim() || "startpos";
  const target = $("#openingExplorerResults");
  if (target) target.innerHTML = "<p>Searching opening database...</p>";

  try {
    const data = await searchOpeningExplorer(fen);
    const moves = data.moves || [];

    if (!moves.length) {
      target.innerHTML = "<p class='eg-muted'>No opening moves were found for this position.</p>";
      return;
    }

    target.innerHTML = moves.slice(0, 12).map(move => `
      <div class="eg-line">
        <div>
          <strong>${escapeHTML(move.san || move.uci)}</strong>
          <div class="eg-muted">${move.white || 0} white wins · ${move.draws || 0} draws · ${move.black || 0} black wins</div>
        </div>
        <strong>${(move.white + move.draws + move.black) || 0} games</strong>
      </div>
    `).join("");
  } catch (error) {
    console.error(error);
    target.innerHTML = "<p class='eg-muted'>Opening explorer is unavailable right now. Try again later.</p>";
  }
}

/* ----------------------------- Stockfish Practice ----------------------------- */

async function startOpeningPractice(fen = null) {
  openingPractice = safeChess();
  if (!openingPractice) return;

  if (fen) {
    try {
      openingPractice.load(fen);
    } catch (_) {
      showMessage("Invalid FEN position.", "error");
      return;
    }
  }

  showMessage("Practice position ready. Play a move on your board.", "success");
}

async function getStockfishReply(chess, depth = settings.depth) {
  const evaluation = await evaluatePositionSafe(chess.fen(), depth);
  if (!evaluation.bestMove) return null;

  const uci = evaluation.bestMove;
  const move = chess.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci[4] || "q"
  });

  return move || null;
}
/* ----------------------------- Dashboard ----------------------------- */

function renderDashboard() {
  const target = $("#dashboard") || $("#dashboardContent");
  const total = games.length;
  const wins = games.filter(game =>
    gameResultForPlayer(game, playerColorForGame(game)) === "Win"
  ).length;
  const losses = games.filter(game =>
    gameResultForPlayer(game, playerColorForGame(game)) === "Loss"
  ).length;
  const draws = games.filter(game =>
    gameResultForPlayer(game, playerColorForGame(game)) === "Draw"
  ).length;

  setText("#totalGames", total);
  setText("#wins", wins);
  setText("#losses", losses);
  setText("#draws", draws);

  if (target) {
    target.innerHTML = `
      <div class="eg-grid">
        <div class="stat-card"><div class="eg-muted">Games imported</div><strong style="font-size:28px">${total}</strong></div>
        <div class="stat-card"><div class="eg-muted">Wins</div><strong style="font-size:28px">${wins}</strong></div>
        <div class="stat-card"><div class="eg-muted">Losses</div><strong style="font-size:28px">${losses}</strong></div>
        <div class="stat-card"><div class="eg-muted">Draws</div><strong style="font-size:28px">${draws}</strong></div>
      </div>
      <div class="eg-card" style="margin-top:14px">
        <h3>Welcome to Endgame</h3>
        <p class="eg-muted">Import your Chess.com games, analyse your moves with Stockfish, and turn your mistakes into training puzzles.</p>
        <div class="eg-row">
          <button class="eg-button" id="dashboardImportBtn">Import games</button>
          <button class="eg-button secondary" id="dashboardScanBtn">Scan weaknesses</button>
        </div>
      </div>
      <div id="eloHistory" class="eg-card" style="margin-top:14px"></div>
    `;

    $("#dashboardImportBtn")?.addEventListener("click", handleImportGames);
    $("#dashboardScanBtn")?.addEventListener("click", runWeaknessScan);
  }

  renderEloHistory();
}

function renderEloHistory() {
  const target = $("#eloHistory");
  if (!target) return;

  const samples = [];

  for (const game of [...games].reverse()) {
    const headers = getGameHeaders(game);
    const color = playerColorForGame(game);
    const rating = Number(
      color === "w"
        ? (headers.WhiteElo || game.white?.rating)
        : (headers.BlackElo || game.black?.rating)
    );

    if (Number.isFinite(rating) && rating > 0) {
      samples.push({
        date: game.end_time || 0,
        rating
      });
    }
  }

  if (samples.length < 2) {
    target.innerHTML = `
      <h3>Rating history</h3>
      <p class="eg-muted">Your imported PGNs don't contain enough rating samples to draw a rating graph. Import games with Elo information to see your progress here.</p>
    `;
    return;
  }

  const width = 640;
  const height = 190;
  const padding = 25;
  const ratings = samples.map(item => item.rating);
  const min = Math.min(...ratings) - 30;
  const max = Math.max(...ratings) + 30;
  const x = index => padding +
    (index / Math.max(1, samples.length - 1)) * (width - padding * 2);
  const y = rating => height - padding -
    ((rating - min) / Math.max(1, max - min)) * (height - padding * 2);

  const points = samples.map((item, index) =>
    `${x(index)},${y(item.rating)}`
  ).join(" ");

  target.innerHTML = `
    <h3>Rating history</h3>
    <p class="eg-muted">${samples.length} rating samples from your imported games.</p>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Rating history graph" style="width:100%;height:auto">
      <line x1="${padding}" y1="${height-padding}" x2="${width-padding}" y2="${height-padding}" stroke="currentColor" opacity=".25"/>
      <polyline points="${points}" fill="none" stroke="#d9a441" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      ${samples.map((item, index) => `
        <circle cx="${x(index)}" cy="${y(item.rating)}" r="3.5" fill="#d9a441">
          <title>${item.rating}</title>
        </circle>
      `).join("")}
      <text x="${padding}" y="15" fill="currentColor" font-size="12">${max}</text>
      <text x="${padding}" y="${height-5}" fill="currentColor" font-size="12">${min}</text>
    </svg>
    <div class="eg-row" style="justify-content:space-between">
      <span class="eg-muted">First: ${samples[0].rating}</span>
      <strong>Latest: ${samples[samples.length - 1].rating}</strong>
    </div>
  `;
}

/* ----------------------------- Statistics ----------------------------- */

function getGamePhase(moveNumber) {
  // Approximation based on move number, not a full material-based phase detector.
  if (moveNumber <= 12) return "Opening";
  if (moveNumber <= 29) return "Middlegame";
  return "Endgame";
}

function renderStatistics() {
  const target = $("#statistics") || $("#statisticsContent");
  if (!target) return;

  if (!allMoveAnalyses.length) {
    target.innerHTML = `
      <div class="eg-card">
        <h3>Your statistics</h3>
        <p class="eg-muted">Run a weakness scan to generate statistics from your own games.</p>
      </div>
    `;
    return;
  }

  const categories = countCategories(allMoveAnalyses);
  const phases = {
    Opening: { moves: 0, errors: 0, loss: 0 },
    Middlegame: { moves: 0, errors: 0, loss: 0 },
    Endgame: { moves: 0, errors: 0, loss: 0 }
  };

  for (const item of allMoveAnalyses) {
    const phase = getGamePhase(item.moveNumber);
    phases[phase].moves++;
    phases[phase].loss += item.loss;
    if (item.loss >= 0.3) phases[phase].errors++;
  }

  const totalLoss = allMoveAnalyses.reduce((sum, item) => sum + item.loss, 0);
  const averageLoss = totalLoss / allMoveAnalyses.length;

  target.innerHTML = `
    <div class="eg-grid">
      <div class="stat-card">
        <div class="eg-muted">Moves analysed</div>
        <strong style="font-size:26px">${allMoveAnalyses.length}</strong>
      </div>
      <div class="stat-card">
        <div class="eg-muted">Average evaluation loss</div>
        <strong style="font-size:26px">${averageLoss.toFixed(2)}</strong>
        <div class="eg-muted">pawns per move</div>
      </div>
      <div class="stat-card">
        <div class="eg-muted">Mistakes and blunders</div>
        <strong style="font-size:26px">${categories.Mistake + categories.Blunder}</strong>
      </div>
    </div>

    <div class="eg-card" style="margin-top:14px">
      <h3>Move classifications</h3>
      ${Object.entries(categories).map(([name, count]) => `
        <div class="eg-line">
          <span><span class="eg-badge ${name}">${name}</span></span>
          <strong>${count}</strong>
        </div>
      `).join("")}
    </div>

    <div class="eg-card" style="margin-top:14px">
      <h3>Errors by game phase</h3>
      <p class="eg-muted">Phases are estimated by move number: opening through move 12, middlegame through move 29, then endgame.</p>
      ${Object.entries(phases).map(([name, data]) => `
        <div class="eg-line">
          <div>
            <strong>${name}</strong>
            <div class="eg-muted">${data.moves} moves · ${data.errors} inaccuracies, mistakes or blunders</div>
          </div>
          <strong>${data.moves ? (data.loss / data.moves).toFixed(2) : "0.00"}</strong>
        </div>
      `).join("")}
    </div>
  `;
}

/* ----------------------------- ChessChicken Chat ----------------------------- */

function buildChickenWidget() {
  if ($("#endgameChicken")) return;

  const wrapper = document.createElement("div");
  wrapper.id = "endgameChicken";
  wrapper.className = "eg-chat";

  wrapper.innerHTML = `
    <div class="eg-chat-panel" id="chickenPanel">
      <div class="eg-chat-head">
        <span>ChessChicken</span>
        <span style="float:right;cursor:pointer" id="chickenClose">✕</span>
        <div class="eg-muted" style="font-size:11px;font-weight:400">Your chess training assistant</div>
      </div>
      <div class="eg-chat-log" id="chickenLog">
        <div class="eg-chat-msg">Hey! I'm ChessChicken. Ask me about your games, openings, tactics or chess improvement.</div>
      </div>
      <form class="eg-chat-form" id="chickenForm">
        <input id="chickenInput" placeholder="Ask ChessChicken..." autocomplete="off">
        <button class="eg-button" type="submit">Send</button>
      </form>
    </div>
    <button class="eg-chat-toggle" id="chickenToggle" aria-label="Open ChessChicken">
      <img src="${CHICKEN_IMAGE}" alt="ChessChicken">
    </button>
  `;

  document.body.appendChild(wrapper);

  $("#chickenToggle")?.addEventListener("click", () => {
    $("#chickenPanel")?.classList.toggle("open");
  });

  $("#chickenClose")?.addEventListener("click", () => {
    $("#chickenPanel")?.classList.remove("open");
  });

  $("#chickenForm")?.addEventListener("submit", sendChickenMessage);
}

function appendChickenMessage(text, role = "assistant") {
  const log = $("#chickenLog");
  if (!log) return;

  const message = document.createElement("div");
  message.className = `eg-chat-msg ${role === "user" ? "user" : ""}`;
  message.textContent = text;
  log.appendChild(message);
  log.scrollTop = log.scrollHeight;
}

function buildChickenContext() {
  const recent = allMoveAnalyses
    .slice()
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 8)
    .map(item =>
      `Move ${item.moveNumber} ${item.san}: ${item.category}, loss ${item.loss.toFixed(2)} pawns. ${item.explanation}`
    );

  const openings = games.slice(0, 30).map(getOpeningName);
  const commonOpenings = [...new Set(openings)].slice(0, 10);

  return [
    `The user's Chess.com username is ${settings.username || "not provided"}.`,
    `They have imported ${games.length} games.`,
    `They have analysed ${allMoveAnalyses.length} of their own moves.`,
    `Their recurring opening names include: ${commonOpenings.join(", ") || "not yet known"}.`,
    `Examples of their largest mistakes: ${recent.join(" | ") || "No move analysis available yet."}`
  ].join("\n");
}

async function sendChickenMessage(event) {
  event.preventDefault();

  const input = $("#chickenInput");
  const question = (input?.value || "").trim();
  if (!question) return;

  input.value = "";
  appendChickenMessage(question, "user");
  chickenMessages.push({ role: "user", content: question });

  if (!GROQ_API_KEY || GROQ_API_KEY === "PASTE_YOUR_NEW_GROQ_KEY_HERE") {
    appendChickenMessage(
      "I need a new Groq API key before I can answer. Add your newly rotated key to GROQ_API_KEY in app.js. Don't reuse the key you previously posted."
    );
    return;
  }

  appendChickenMessage("Thinking...");
  const log = $("#chickenLog");

  try {
    const messages = [
      {
        role: "system",
        content:
          "You are ChessChicken, a friendly but honest chess coach inside Endgame. Give clear, practical chess advice. Do not invent analysis. If the user's game data is unavailable, say so. Use the supplied context to identify patterns and explain mistakes in simple language. Keep answers focused.\n\n" +
          buildChickenContext()
      },
      ...chickenMessages.slice(-12)
    ];

    const response = await fetch(GROQ_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        temperature: 0.6,
        max_tokens: 700
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || `Groq request failed (${response.status}).`);
    }

    const answer = data.choices?.[0]?.message?.content ||
      "I couldn't generate a reply just now.";

    const thinking = log?.querySelectorAll(".eg-chat-msg");
    const last = thinking?.[thinking.length - 1];
    if (last && last.textContent === "Thinking...") last.remove();

    appendChickenMessage(answer);
    chickenMessages.push({ role: "assistant", content: answer });
  } catch (error) {
    console.error(error);
    const thinking = log?.querySelectorAll(".eg-chat-msg");
    const last = thinking?.[thinking.length - 1];
    if (last && last.textContent === "Thinking...") last.remove();

    appendChickenMessage(`Sorry, I couldn't connect: ${error.message}`);
  }
}

/* ----------------------------- Navigation / Tabs ----------------------------- */

function showTab(tabName) {
  activeTab = tabName;

  $$(".tab-content, .page-section, [data-tab-panel]").forEach(element => {
    const matches =
      element.id === tabName ||
      element.dataset.tabPanel === tabName ||
      element.id === `${tabName}Tab`;

    element.style.display = matches ? "" : "none";
  });

  $$("[data-tab], .tab-button, .nav-tab").forEach(button => {
    const selected =
      button.dataset.tab === tabName ||
      button.dataset.target === tabName ||
      button.getAttribute("href") === `#${tabName}`;

    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", selected ? "true" : "false");
  });

  if (tabName === "dashboard") renderDashboard();
  if (tabName === "games") renderGames();
  if (tabName === "openings" || tabName === "openingLab") renderOpeningLab();
  if (tabName === "statistics") renderStatistics();
  if (tabName === "personalPuzzles") renderPersonalPuzzles();
  if (tabName === "dailyPuzzle") {
    if (!dailyPuzzle) loadDailyPuzzle();
  }
}

function bindNavigation() {
  $$("[data-tab], .tab-button, .nav-tab").forEach(button => {
    button.addEventListener("click", event => {
      const tab = button.dataset.tab ||
        button.dataset.target ||
        button.getAttribute("href")?.replace("#", "");

      if (tab) {
        event.preventDefault();
        showTab(tab);
      }
    });
  });
}

/* ----------------------------- Existing Page Controls ----------------------------- */

function bindPageControls() {
  const importButton = $("#importGamesBtn") || $("#importBtn");
  importButton?.addEventListener("click", handleImportGames);

  const scanButton = $("#weaknessScanBtn") || $("#analyseAllBtn");
  scanButton?.addEventListener("click", runWeaknessScan);

  const analyseButton = $("#analyseGameBtn");
  if (analyseButton) analyseButton.addEventListener("click", analyseCurrentGame);

  const filter = $("#gameFilter");
  filter?.addEventListener("input", renderGames);

  const usernameInput = $("#chessUsername") || $("#usernameInput") || $("#username");
  if (usernameInput && settings.username) {
    usernameInput.value = settings.username;
  }

  const depthInput = $("#engineDepth") || $("#depthInput");
  if (depthInput) {
    depthInput.value = settings.depth;
    depthInput.addEventListener("change", () => {
      settings.depth = clamp(Number(depthInput.value) || 14, 1, 25);
      saveSettings();
    });
  }

  const skillInput = $("#engineSkill") || $("#skillInput");
  if (skillInput) {
    skillInput.value = settings.skill;
    skillInput.addEventListener("change", () => {
      settings.skill = clamp(Number(skillInput.value) || 10, 0, 20);
      saveSettings();
      if (stockfishWorker && stockfishReady) {
        stockfishWorker.postMessage(`setoption name Skill Level value ${settings.skill}`);
      }
    });
  }
}

/* ----------------------------- Boot ----------------------------- */

async function bootEndgame() {
  bindNavigation();
  bindPageControls();

  renderDashboard();
  renderGames();
  renderOpeningLab();
  renderPersonalPuzzles();
  renderStatistics();

  if (settings.username) {
    const input = $("#chessUsername") || $("#usernameInput") || $("#username");
    if (input) input.value = settings.username;
  }

  buildChickenWidget();

  try {
    await startStockfish();
    if (stockfishWorker && stockfishReady) {
      stockfishWorker.postMessage(`setoption name Skill Level value ${settings.skill}`);
    }
  } catch (error) {
    console.error("Stockfish startup failed:", error);
    showMessage("Stockfish could not start. Check that both Stockfish files are in your repository root.", "error");
  }

  // Load the daily puzzle only when its section exists.
  if ($("#dailyPuzzle") || $("#dailyPuzzleContent")) {
    loadDailyPuzzle();
  }

  console.info("Endgame loaded.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootEndgame);
} else {
  bootEndgame();
}
