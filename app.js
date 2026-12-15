
"use strict";

/* ENDGAME — optimised app.js
   Requires chess.js 0.10.3 and Stockfish 19 files in repository root.
   ChessChicken requires a private backend returning { answer: "..." }.
*/

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const BOARD_IMAGE = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQkL3v28u3Kz-jd_OCEqRjvdli-vUejNgNS7BCEr9RMCg&s=10";
const CHICKEN_IMAGE = "https://png.pngtree.com/png-vector/20240303/ourmid/pngtree-chicken-image-without-background-png-image_11890694.png";
const REACTION_SHEET = "https://chesscom.shop/cdn/shop/files/accesories-sticker-sheet-reactions-00.jpg?v=1790005476";
const PIECE_BASE = "https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/cburnett/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";
const CHESSCOM_API = "https://api.chess.com/pub";
const STOCKFISH_JS = "./stockfish-19-lite-single.js";

// Set this to your private backend URL when you have one.
// Never put a Groq API key here.
const CHAT_PROXY_URL = "https://hidden-pine-e19c.941013849389ww.workers.dev/";

const STORAGE = {
  username: "endgameUsername",
  games: "endgameGames",
  puzzles: "endgamePersonalPuzzles",
  settings: "endgameSettings",
  analysis: "endgameAnalysisV1"
};

const PIECE_NAMES = {
  p: "pawn", n: "knight", b: "bishop",
  r: "rook", q: "queen", k: "king"
};

const $safeJSON = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; }
  catch (_) { return fallback; }
};

let games = $safeJSON(STORAGE.games, []);
let personalPuzzles = $safeJSON(STORAGE.puzzles, []);
if (!Array.isArray(games)) games = [];
if (!Array.isArray(personalPuzzles)) personalPuzzles = [];

let settings = {
  depth: 10,
  skill: 10,
  username: localStorage.getItem(STORAGE.username) || "",
  ...$safeJSON(STORAGE.settings, {})
};

let analysedGames = [];
let allMoveAnalyses = [];
let currentGame = null;
let currentGameIndex = 0;
let currentGameAnalysis = null;
let selectedGameMoves = [];
let gameBoardChess = null;
let gameBoardPly = 0;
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
let trainerOriginalLine=[];
let trainerOriginalLineIndex=0;
let dailyPuzzleStartFen=null;
let dailyPuzzleTheme='mix';
let dailyPuzzleSelectedSquare=null;
let openingPractice = null;
let chickenMessages = [];
let activeTab = "dashboard";
let massAnalysisRunning = false;

let stockfishWorker = null;
let stockfishReady = false;
let stockfishStarting = null;
let engineQueue = Promise.resolve();
const engineCache = new Map();
const gameHeaderCache = new WeakMap();

const ENGINE_CACHE_LIMIT = 2500;
const SCAN_GAME_LIMIT = Infinity;

/* ---------------- Helpers ---------------- */

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#039;"
  })[c]);
}

function saveSettings() {
  localStorage.setItem(STORAGE.settings, JSON.stringify(settings));
}

function saveGames() {
  try { localStorage.setItem(STORAGE.games, JSON.stringify(games)); }
  catch (e) { console.warn("Could not save games:", e); }
}

function savePuzzles() {
  try { localStorage.setItem(STORAGE.puzzles, JSON.stringify(personalPuzzles)); }
  catch (e) { console.warn("Could not save puzzles:", e); }
}

const ANALYSIS_DB_NAME = "endgame-analysis";
function openAnalysisDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("Persistent storage is unavailable."));
    const request = indexedDB.open(ANALYSIS_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("scans")) request.result.createObjectStore("scans", {keyPath:"id"});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function saveAnalysisResults() {
  const db = await openAnalysisDB();
  const payload = {
    id:"latest", username:settings.username||"", savedAt:Date.now(),
    gameKeys:analysedGames.map(item=>item.game?.url||item.gameUrl||String(item.game?.end_time||item.gameDate||"")),
    allMoveAnalyses
  };
  await new Promise((resolve,reject)=>{
    const tx=db.transaction("scans","readwrite");
    tx.objectStore("scans").put(payload);
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
  db.close();
}
async function restoreAnalysisResults() {
  try {
    const db=await openAnalysisDB();
    const payload=await new Promise((resolve,reject)=>{
      const tx=db.transaction("scans","readonly");
      const req=tx.objectStore("scans").get("latest");
      req.onsuccess=()=>resolve(req.result||null);
      req.onerror=()=>reject(req.error);
    });
    db.close();
    if(!payload||payload.username!==(settings.username||""))return;
    allMoveAnalyses=Array.isArray(payload.allMoveAnalyses)?payload.allMoveAnalyses:[];
    analysedGames=(payload.gameKeys||[]).map(key=>({game:games.find(g=>(g.url||String(g.end_time||""))===key)||null,gameUrl:key}));
    if(!personalPuzzles.length&&allMoveAnalyses.length){
      personalPuzzles=allMoveAnalyses.filter(m=>m.loss>=.3).sort((a,b)=>b.loss-a.loss).map((m,i)=>({...m,id:String(m.gameDate)+"-"+String(m.ply)+"-"+i,solved:false}));
      savePuzzles();
    }
  } catch(error) { console.warn("Could not restore saved scan:",error); }
}

function setText(selector, value) {
  const el = $(selector);
  if (el) el.textContent = value;
}

function setHTML(selector, value) {
  const el = $(selector);
  if (el) el.innerHTML = value;
}

function showMessage(message, type = "info") {
  let toast = $("#endgameToast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "endgameToast";
    document.body.appendChild(toast);
  }
  toast.className = `endgame-toast ${type} visible`;
  toast.textContent = message;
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
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString();
}

function formatEval(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  const n = value / 100;
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}`;
}

function safeChess() {
  if (typeof Chess !== "function") {
    showMessage("Chess.js did not load. Check index.html.", "error");
    return null;
  }
  return new Chess();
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
  const own = color === "w" ? result : blackResult;
  const other = color === "w" ? blackResult : result;

  if (own === "win") return "Win";
  if (["checkmated", "lose", "timeout", "resigned", "abandoned"].includes(own)) return "Loss";
  if (["agreed", "repetition", "stalemate", "insufficient"].includes(own) ||
      ["agreed", "repetition", "stalemate", "insufficient"].includes(other)) return "Draw";
  return "—";
}

/* ---------------- Injected styles ---------------- */

(function injectEndgameStyles() {
  if ($("#endgameInjectedStyles")) return;

  const style = document.createElement("style");
  style.id = "endgameInjectedStyles";
  style.textContent = `
    #endgameToast{position:fixed;z-index:99999;bottom:22px;left:50%;
      transform:translate(-50%,20px);opacity:0;pointer-events:none;
      background:#26313b;color:white;padding:12px 18px;border-radius:12px;
      box-shadow:0 8px 30px #0006;transition:.2s;max-width:90vw;font-size:14px}
    #endgameToast.visible{opacity:1;transform:translate(-50%,0)}
    #endgameToast.error{background:#7d3338}
    #endgameToast.success{background:#276448}
    .eg-card,.weakness-card,.trainer-card,.opening-card{
      background:#191f26;border:1px solid #ffffff17;border-radius:14px;
      padding:16px;color:#edf1f5}
    .eg-muted{color:#9ba8b5}
    .eg-row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
    .eg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
    .eg-button,.eg-card button,.trainer-card button{
      background:#d9a441;color:#171717;border:0;border-radius:9px;
      padding:9px 13px;font-weight:700;cursor:pointer}
    .eg-button.secondary{background:#222a33;color:#edf1f5;border:1px solid #ffffff17}
    .eg-button:disabled{opacity:.45;cursor:not-allowed}
    .eg-board{display:grid;grid-template-columns:repeat(8,1fr);
      width:min(100%,520px);aspect-ratio:1;border:5px solid #342e29;
      border-radius:4px;overflow:hidden;background:#ddd}
    .eg-square{position:relative;display:grid;place-items:center;aspect-ratio:1;cursor:pointer}
    .eg-square.light{background:#eee3cf}
    .eg-square.dark{background:#9a7659}
    .eg-square.selected{box-shadow:inset 0 0 0 4px #e8c34d}
    .eg-square.target:after{content:"";position:absolute;width:25%;height:25%;
      border-radius:50%;background:#286b46aa}
    .eg-square img{width:90%;height:90%;object-fit:contain;pointer-events:none;z-index:1}
    .eg-square .coordinate{position:absolute;font-size:9px;left:3px;bottom:2px;color:#51483d;opacity:.7}
    .eg-move-list{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
    .eg-move{background:#222a33;padding:5px 8px;border-radius:6px;font-size:13px}
    .eg-badge{display:inline-block;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:800}
    .eg-badge.Best,.eg-badge.Brilliant{background:#225d46;color:#a9f1ca}
    .eg-badge.Excellent{background:#285c70;color:#b9e8ff}
    .eg-badge.Good{background:#3e6040;color:#d0f0c9}
    .eg-badge.Inaccuracy{background:#806a2d;color:#ffe7a1}
    .eg-badge.Mistake{background:#8c4d28;color:#ffd0a6}
    .eg-badge.Blunder{background:#85363b;color:#ffd0d0}
    .eg-line{display:flex;justify-content:space-between;gap:12px;
      padding:8px 0;border-bottom:1px solid #ffffff17}
    .eg-chat{position:fixed;right:20px;bottom:20px;z-index:9000}
    .eg-chat-toggle{width:68px;height:68px;border:0;border-radius:50%;
      background:#e8c45b;cursor:pointer;box-shadow:0 6px 25px #0006}
    .eg-chat-toggle img{width:90%;height:90%;object-fit:contain}
    .eg-chat-panel{display:none;width:min(360px,calc(100vw - 32px));height:440px;
      background:#191f26;border:1px solid #ffffff17;border-radius:16px;
      overflow:hidden;box-shadow:0 10px 40px #0008;margin-bottom:10px;color:#edf1f5}
    .eg-chat-panel.open{display:flex;flex-direction:column}
    .eg-chat-head{padding:12px;background:#222a33;font-weight:800}
    .eg-chat-log{padding:12px;overflow:auto;flex:1}
    .eg-chat-msg{padding:9px 11px;border-radius:10px;background:#222a33;
      margin:7px 0;white-space:pre-wrap;font-size:13px}
    .eg-chat-msg.user{background:#465b6b}
    .eg-chat-form{display:flex;padding:10px;gap:6px}
    .eg-chat-form input{min-width:0;flex:1;background:#101419;color:white;
      border:1px solid #ffffff17;border-radius:8px;padding:9px}
    @media(max-width:650px){.eg-board{width:100%}.eg-chat{right:12px;bottom:12px}
      .eg-chat-toggle{width:58px;height:58px}}
  `;
  document.head.appendChild(style);
})();

/* ---------------- Stockfish 19: lazy startup + serial queue + cache ---------------- */

function startStockfish() {
  if (stockfishReady) return Promise.resolve();
  if (stockfishStarting) return stockfishStarting;

  stockfishStarting = new Promise((resolve, reject) => {
    try {
      stockfishWorker = new Worker(STOCKFISH_JS);
      const timeout = setTimeout(() => {
        if (!stockfishReady) {
          stockfishWorker?.terminate();
          stockfishWorker = null;
          stockfishStarting = null;
          reject(new Error("Stockfish took too long to start."));
        }
      }, 20000);

      stockfishWorker.onmessage = event => {
        const line = String(event.data || "");
        if (line.includes("uciok")) stockfishWorker.postMessage("isready");
        if (line.includes("readyok")) {
          stockfishReady = true;
          clearTimeout(timeout);
          stockfishWorker.onmessage = null;
          console.info("Stockfish 19 is ready.");
          resolve();
        }
      };

      stockfishWorker.onerror = error => {
        clearTimeout(timeout);
        stockfishWorker?.terminate();
        stockfishWorker = null;
        stockfishReady = false;
        stockfishStarting = null;
        reject(error);
      };

      stockfishWorker.postMessage("uci");
    } catch (error) {
      stockfishStarting = null;
      reject(error);
    }
  });

  return stockfishStarting;
}

function engineCommand(command, waitFor, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    if (!stockfishWorker || !stockfishReady) {
      reject(new Error("Stockfish is not ready."));
      return;
    }

    const lines = [];
    const previousHandler = stockfishWorker.onmessage;
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Stockfish evaluation timed out."));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timeout);
      if (stockfishWorker) stockfishWorker.onmessage = previousHandler;
    }

    stockfishWorker.onmessage = event => {
      const line = String(event.data || "");
      lines.push(line);
      if (line.includes(waitFor)) {
        cleanup();
        resolve(lines);
      }
    };

    stockfishWorker.postMessage(command);
  });
}

function parseEngineOutput(lines) {
  let best = null, bestMove = null, pv = [], bestDepth = 0, depth = 0;

  for (const line of lines) {
    if (line.startsWith("info ")) {
      const d = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
      depth = Math.max(depth, d);
      const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
      const pvMatch = line.match(/\bpv (.+)$/);

      if (scoreMatch && d >= bestDepth) {
        const value = Number(scoreMatch[2]);
        best = scoreMatch[1] === "mate"
          ? (value > 0 ? 10000 - value : -10000 - value)
          : value;
        bestDepth = d;
        if (pvMatch) pv = pvMatch[1].trim().split(/\s+/);
      }
    }

    if (line.startsWith("bestmove ")) bestMove = line.split(/\s+/)[1] || null;
  }

  return { score: best ?? 0, bestMove, pv, depth };
}

async function evaluatePosition(fen, depth = settings.depth) {
  depth = clamp(Number(depth) || 10, 1, 25);
  const key = `${depth}|${fen}`;
  if (engineCache.has(key)) return engineCache.get(key);

  await startStockfish();

  const queued = engineQueue.then(async () => {
    if (engineCache.has(key)) return engineCache.get(key);

    stockfishWorker.postMessage("ucinewgame");
    await engineCommand("isready", "readyok");
    stockfishWorker.postMessage(`position fen ${fen}`);

    const lines = await engineCommand(`go depth ${depth}`, "bestmove");
    const result = parseEngineOutput(lines);

    if (engineCache.size >= ENGINE_CACHE_LIMIT) {
      engineCache.delete(engineCache.keys().next().value);
    }
    engineCache.set(key, result);
    return result;
  });

  engineQueue = queued.catch(() => {});
  return queued;
}

function evaluatePositionSafe(fen, depth) {
  return evaluatePosition(fen, depth).catch(error => {
    console.error(error);
    return { score: 0, bestMove: null, pv: [], depth: 0, error: error.message };
  });
}

/* ---------------- Chess.com importer ---------------- */

async function fetchJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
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
  const clean = String(username || "").trim();
  if (!clean) throw new Error("Enter your Chess.com username.");

  const archivesData = await fetchJSON(
    `${CHESSCOM_API}/player/${encodeURIComponent(clean)}/games/archives`
  );
  const archives = (archivesData.archives || []).slice(-12);
  if (!archives.length) throw new Error("No public game archives were found.");

  const imported = [];
  // Fetch in small batches to reduce waiting without overwhelming Chess.com.
  for (let i = 0; i < archives.length; i += 3) {
    const batch = archives.slice(i, i + 3);
    const results = await Promise.all(batch.map(async (url, j) => {
      onProgress(Math.min(i + j + 1, archives.length), archives.length);
      try {
        const data = await fetchJSON(url);
        return (data.games || []).map(normalizeChessComGame);
      } catch (error) {
        console.warn("Could not import archive:", url, error);
        return [];
      }
    }));
    results.forEach(list => imported.push(...list));
  }

  const unique = new Map();
  for (const game of imported) {
    unique.set(game.url || `${game.end_time}-${game.pgn.slice(0, 60)}`, game);
  }
  return [...unique.values()].sort((a, b) => b.end_time - a.end_time);
}

async function handleImportGames() {
  const input = $("#chessUsername") || $("#usernameInput") || $("#username");
  const username = (input?.value || settings.username || "").trim();
  if (!username) return showMessage("Enter your Chess.com username first.", "error");

  settings.username = username;
  localStorage.setItem(STORAGE.username, username);
  saveSettings();

  const button = $("#importGamesBtn") || $("#importBtn");
  if (button) { button.disabled = true; button.textContent = "Importing..."; }

  try {
    games = await importChessComGames(username, (done, total) => {
      setText("#importStatus", `Importing archive ${done} of ${total}...`);
      setText("#importProgressText", `${done}/${total}`);
    });

    gameHeaderCache.clear?.();
    saveGames();
    renderGames();
    renderDashboard();
    renderOpeningLab();
    showMessage(`Imported ${games.length} public games.`, "success");
    setText("#importStatus", `Imported ${games.length} games.`);
  } catch (error) {
    console.error(error);
    showMessage(error.message || "Could not import games.", "error");
    setText("#importStatus", error.message);
  } finally {
    if (button) { button.disabled = false; button.textContent = "Import games"; }
  }
}

/* ---------------- PGN and opening cache ---------------- */

function getGamePgn(game) {
  return game?.pgn || "";
}

function parseGame(game) {
  const chess = safeChess();
  if (!chess) return null;
  try {
    return chess.load_pgn(getGamePgn(game), { sloppy: true }) ? chess : null;
  } catch (error) {
    console.warn("Could not parse PGN:", error);
    return null;
  }
}

function getGameHeaders(game) {
  if (!game || typeof game !== "object") return {};
  if (gameHeaderCache.has(game)) return gameHeaderCache.get(game);
  const chess = parseGame(game);
  const headers = chess ? chess.header() : {};
  gameHeaderCache.set(game, headers);
  return headers;
}

function titleFromOpeningUrl(value) {
  if(!value)return "";
  try{return decodeURIComponent(new URL(value).pathname.split("/").filter(Boolean).pop()||"").replace(/[-_]+/g," ").replace(/\b\w/g,c=>c.toUpperCase());}catch(_){return "";}
}
function getOpeningName(game) {
  const h=getGameHeaders(game), named=h.Opening||h.Variant||"";
  if(named&&!/^[A-E][0-9]{2}$/.test(named))return named;
  const fromUrl=titleFromOpeningUrl(h.ECOUrl||h.OpeningUrl||game?.eco_url||"");
  if(fromUrl)return fromUrl;
  const eco=h.ECO||game?.eco||"";
  const names={B00:"King's Pawn Game",B10:"Caro-Kann Defense",B20:"Sicilian Defense",B30:"Sicilian Defense",B40:"Sicilian Defense",B90:"Sicilian Najdorf",C20:"King's Pawn Game",C25:"Vienna Game",C30:"King's Gambit",C40:"King's Knight Opening",C41:"Philidor Defense",C42:"Petrov Defense",C45:"Scotch Game",C47:"Four Knights Game",C50:"Italian Game",C51:"Evans Gambit",C53:"Italian Game",C54:"Italian Game: Classical",C55:"Two Knights Defense",C60:"Ruy Lopez",C65:"Ruy Lopez: Berlin",D00:"Queen's Pawn Game",D06:"Queen's Gambit",D10:"Slav Defense",D20:"Queen's Gambit Accepted",D30:"Queen's Gambit Declined",E00:"Catalan Opening",E20:"Nimzo-Indian Defense",E60:"King's Indian Defense"};
  return names[eco]||(eco?`ECO ${eco} (name unavailable)`:"Unknown opening");
}

function getPlayerName(game, color) {
  return game?.[color]?.username ||
    game?.[color]?.["@id"]?.split("/").pop() ||
    getGameHeaders(game)[color === "white" ? "White" : "Black"] ||
    "Unknown";
}

/* ---------------- Move classification ---------------- */

function classifyMove(loss, isBestMove = false, brilliant = false) {
  if (brilliant) return "Brilliant";
  if (isBestMove || loss <= 0.03) return "Best";
  if (loss <= 0.10) return "Excellent";
  if (loss <= 0.30) return "Good";
  if (loss <= 1) return "Inaccuracy";
  if (loss <= 2) return "Mistake";
  return "Blunder";
}

function classifyMoveIcon(category) {
  return ({
    Brilliant: "!!", Best: "★", Excellent: "!",
    Good: "✓", Inaccuracy: "?!", Mistake: "?", Blunder: "??"
  })[category] || "—";
}

function getMoveLoss(before, after) {
  return Math.max(0, (before.score + after.score) / 100);
}

function sameUciMove(move, uci) {
  return !!move && !!uci &&
    move.from === uci.slice(0, 2) &&
    move.to === uci.slice(2, 4) &&
    (move.promotion || "") === (uci[4] || "");
}

function isMaterialSacrifice(chess, move, afterEval) {
  const after = safeChess();
  if (!after || !move || !afterEval) return false;
  try {
    after.load(chess.fen());
    if (!after.move({from:move.from,to:move.to,promotion:move.promotion||"q"})) return false;
    const piece = after.get(move.to);
    if (!piece || !["n","b","r","q"].includes(piece.type)) return false;
    const canTake = after.moves({verbose:true}).some(reply => reply.to===move.to && reply.captured===piece.type);
    const bestTakes = !!afterEval.bestMove && afterEval.bestMove.slice(2,4)===move.to;
    const forcedMate = Number(afterEval.score)<=-9000;
    const keepsAdvantage = Number(afterEval.score)<=-150;
    return forcedMate || (canTake && bestTakes && keepsAdvantage);
  } catch (_) { return false; }
}

function explainMove(category, loss, move, bestMove) {
  const amount = `${loss.toFixed(2)} pawns`;
  if (category === "Brilliant")
    return "A strong engine move that appears to offer material while creating a tactical opportunity. This is an Endgame heuristic, not Chess.com's official classification.";
  if (category === "Best") return "This matches the engine's top choice or is effectively equal to it.";
  if (category === "Excellent") return "A very accurate move. The evaluation changed only slightly.";
  if (category === "Good") return "A sound move that keeps most of the position's value.";
  if (category === "Inaccuracy") return `This gave away about ${amount} compared with the engine's preferred continuation.`;
  if (category === "Mistake") return `This lost about ${amount}. The engine preferred ${bestMove || "another continuation"}.`;
  if (category === "Blunder") return `A serious error, losing about ${amount}. Look for the opponent's strongest reply.`;
  return "The position was evaluated by Stockfish.";
}

/* ---------------- Analyse a complete game ---------------- */

async function analyseSingleGame(game, options = {}) {
  const chess = parseGame(game);
  if (!chess) throw new Error("This game's PGN could not be read.");

  const history = chess.history({ verbose: true });
  const replay = safeChess();
  if (!replay) throw new Error("Chess.js is unavailable.");

  const playerColor = playerColorForGame(game);
  const opening = getOpeningName(game);
  const records = [];
  const depth = options.depth || settings.depth;

  for (let i = 0; i < history.length; i++) {
    const move = history[i];
    const beforeFen = replay.fen();
    const beforeColor = replay.turn();

    if (beforeColor === playerColor) {
      const before = await evaluatePositionSafe(beforeFen, depth);
      const played = replay.move({
        from: move.from, to: move.to, promotion: move.promotion || "q"
      });
      if (!played) continue;

      const after = await evaluatePositionSafe(replay.fen(), depth);
      const loss = getMoveLoss(before, after);
      const isBest = sameUciMove(move, before.bestMove);

      let brilliant = false;
      if (isBest && loss <= 0.15) {
        const temp = safeChess();
        if (temp) {
          temp.load(beforeFen);
          brilliant = isMaterialSacrifice(temp, move, after);
        }
      }

      const category = classifyMove(loss, isBest, brilliant);
      records.push({
        gameUrl: game.url || "",
        gameDate: game.end_time || 0,
        opening, playerColor, ply: i,
        moveNumber: move.moveNumber || Math.floor(i / 2) + 1,
        san: move.san, from: move.from, to: move.to,
        promotion: move.promotion || "",
        fen: beforeFen, afterFen: replay.fen(),
        beforeScore: before.score, afterScore: after.score,
        loss, category, bestMove: before.bestMove,
        bestLine: before.pv || [],
        explanation: explainMove(category, loss, move, before.bestMove)
      });
    } else {
      replay.move({
        from: move.from, to: move.to, promotion: move.promotion || "q"
      });
    }

    options.onProgress?.(i + 1, history.length);
    // Yield occasionally so the page can repaint.
    if (i % 8 === 7) await sleep(0);
  }

  return { game, playerColor, opening, moves: records, totalPlies: history.length };
}

async function analyseCurrentGame() {
  const game = currentGame || games[currentGameIndex];
  if (!game) return showMessage("Select a game to analyse.", "error");

  const button = $("#analyseGameBtn");
  if (button) { button.disabled = true; button.textContent = "Analysing..."; }

  try {
    currentGameAnalysis = await analyseSingleGame(game, {
      onProgress: (done, total) => setText("#analysisProgress", `Analysing move ${done} of ${total}...`)
    });
    renderGameAnalysis(currentGameAnalysis);
    showMessage("Game analysis complete.", "success");
  } catch (error) {
    console.error(error);
    showMessage(error.message || "Game analysis failed.", "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Analyse game"; }
  }
}

function countCategories(moves) {
  const names = ["Brilliant", "Best", "Excellent", "Good", "Inaccuracy", "Mistake", "Blunder"];
  const counts = Object.fromEntries(names.map(name => [name, 0]));
  for (const move of moves || []) if (counts[move.category] !== undefined) counts[move.category]++;
  return counts;
}

function estimateAccuracy(moves) {
  if(!moves?.length)return null;
  const averagePawnLoss=moves.reduce((sum,m)=>sum+Math.max(0,Number(m.loss)||0),0)/moves.length;
  // Transparent Endgame estimate, not Chess.com's proprietary accuracy formula.
  return clamp(100*Math.exp(-0.32*Math.sqrt(averagePawnLoss)),0,100);
}
function renderGameAnalysis(result) {
  const target = $("#gameViewer #gameAnalysis") ||
    $("#gameAnalysis") || $("#analysisResults") || $("#gameReview");
  if (!target) return;

  const counts = countCategories(result.moves);
  const rows = result.moves.map(item => `
    <div class="eg-line">
      <div>
        <strong>${item.moveNumber}${item.playerColor === "w" ? "." : "..."} ${escapeHTML(item.san)}</strong>
        <span class="eg-muted">${escapeHTML(item.opening)}</span>
        <div class="eg-muted">${escapeHTML(item.explanation)}</div>
      </div>
      <div style="text-align:right">
        <span class="eg-badge ${item.category}">${item.category}</span>
        <div class="eg-muted">${item.loss.toFixed(2)} pawns</div>
      </div>
    </div>`).join("");

  const accuracy=estimateAccuracy(result.moves);
  target.innerHTML = `
    <div class="eg-analysis-hero"><div><span class="eg-muted">YOUR ESTIMATED ACCURACY</span><strong>${accuracy==null?"—":accuracy.toFixed(1)+"%"}</strong><small>Estimated from average centipawn loss</small></div><div class="eg-accuracy-ring" style="--accuracy:${accuracy||0}%"><span>${accuracy==null?"—":Math.round(accuracy)+"%"}</span></div></div>
    <div class="eg-grid">${Object.entries(counts).map(([name, count]) => `
      <div class="stat-card"><div class="eg-muted">${name}</div><strong style="font-size:25px">${count}</strong></div>
    `).join("")}</div>
    <h3 style="margin-top:22px">Your moves</h3>
    ${rows || "<p>No player moves were found.</p>"}`;
}

/* ---------------- Weakness scan and reports ---------------- */

function getWeaknessGroups(records) {
  const groups = {
    "Missed tactics": [], Blunders: [], Mistakes: [], Inaccuracies: [],
    "Opening problems": [], "Endgame problems": []
  };

  for (const item of records) {
    if (item.category === "Blunder") groups.Blunders.push(item);
    if (item.category === "Mistake") groups.Mistakes.push(item);
    if (item.category === "Inaccuracy") groups.Inaccuracies.push(item);
    if (item.moveNumber <= 12 && item.loss >= .3) groups["Opening problems"].push(item);
    if (item.moveNumber >= 30 && item.loss >= .3) groups["Endgame problems"].push(item);
    if (item.loss >= 1 && item.bestMove) groups["Missed tactics"].push(item);
  }
  return groups;
}

function summarizeWeaknesses(records) {
  return Object.entries(getWeaknessGroups(records))
    .filter(([, items]) => items.length)
    .map(([name, items]) => ({
      name, count: items.length,
      averageLoss: items.reduce((sum, item) => sum + item.loss, 0) / items.length,
      examples: [...items].sort((a, b) => b.loss - a.loss).slice(0, 5)
    }))
    .sort((a, b) => b.count * b.averageLoss - a.count * a.averageLoss);
}


async function runWeaknessScan() {
  if (!games.length) return showMessage("Import your Chess.com games first.", "error");
  if (massAnalysisRunning) return;
  massAnalysisRunning=true;
  const button=$("#weaknessScanBtn")||$("#analyseAllBtn");
  if(button){button.disabled=true;button.textContent="Scanning...";}
  const progress=$("#weaknessProgress"),bar=$("#weaknessProgressBar");
  const done=new Set(analysedGames.map(item=>item.game?.url||item.gameUrl||String(item.game?.end_time||item.gameDate||"")));
  const pending=games.slice(0,SCAN_GAME_LIMIT).filter(game=>!done.has(game.url||String(game.end_time||"")));
  try {
    if(!pending.length)showMessage("All imported games already have saved analysis.","success");
    for(let i=0;i<pending.length;i++){
      setText("#weaknessProgressText","Analysing game "+(i+1)+" of "+pending.length+" new games");
      if(progress)progress.style.display="block";
      if(bar)bar.style.width=((i+1)/pending.length*100)+"%";
      try {
        const result=await analyseSingleGame(pending[i],{depth:Math.min(settings.depth,8)});
        analysedGames.push(result);
        allMoveAnalyses.push(...result.moves);
        await saveAnalysisResults();
      } catch(error){console.warn("Skipping game:",error);}
      await sleep(0);
    }
    personalPuzzles=allMoveAnalyses.filter(item=>item.loss>=.3).sort((a,b)=>b.loss-a.loss)
      .map((item,index)=>({...item,id:String(item.gameDate)+"-"+String(item.ply)+"-"+index,solved:false}));
    savePuzzles();
    await saveAnalysisResults();
    renderWeaknessReport();renderPersonalPuzzles();renderStatistics();renderBrilliants();renderDeepDive();
    showMessage("Game scan saved. Your results will be here next time.","success");
  } catch(error){console.error(error);showMessage(error.message||"Weakness scan failed.","error");}
  finally {
    massAnalysisRunning=false;
    if(button){button.disabled=false;button.textContent="Scan my games";}
    setText("#weaknessProgressText","Analysed "+analysedGames.length+" games. Saved on this browser.");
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
            <button class="eg-button secondary" data-study-id="${escapeHTML(item.id || `${item.gameDate}-${item.ply}`)}">Study</button>
          </div>
        </div>`).join("")}
    </section>`).join("");

  target.querySelectorAll("[data-study-id]").forEach(button => {
    button.addEventListener("click", () => openPuzzleById(button.dataset.studyId));
  });
}

function openPuzzleById(id) {
  const puzzle = personalPuzzles.find(item => String(item.id) === String(id)) ||
    personalPuzzles.find(item => String(item.gameDate) === String(id).split("-")[0] &&
      String(item.ply) === String(id).split("-")[1]);

  if (!puzzle) return showMessage("That position is no longer in the puzzle queue.", "error");
  startTrainerPuzzle(puzzle);
}

/* ---------------- Board rendering ---------------- */

function pieceImage(piece) {
  if (!piece) return "";
  const code={p:"P",n:"N",b:"B",r:"R",q:"Q",k:"K"}[piece.type];
  return `${PIECE_BASE}${piece.color==="w"?"w":"b"}${code}.svg`;
}


function renderBoard(chess, options = {}) {
  if(!chess)return "";
  const orientation=options.orientation||"white",selected=options.selected||null,targets=options.targets||[];
  const interactive=!!options.interactive,lastMove=options.lastMove||null,moveAnnotation=options.moveAnnotation||"";
  const files=orientation==="black"?["h","g","f","e","d","c","b","a"]:["a","b","c","d","e","f","g","h"];
  const ranks=orientation==="black"?[1,2,3,4,5,6,7,8]:[8,7,6,5,4,3,2,1];
  let html='<div class="eg-board" style="background-image:url(\''+BOARD_IMAGE+'\');background-size:cover">';
  ranks.forEach((rank,row)=>files.forEach((file,col)=>{
    const square=file+rank,piece=chess.get(square),light=(row+col)%2===0;
    html+='<div class="eg-square '+(light?'light':'dark')+' '+(selected===square?'selected':'')+' '+(targets.includes(square)?'target':'')+' '+(lastMove&&(lastMove.from===square||lastMove.to===square)?'last-move':'')+'" data-square="'+square+'" '+(interactive?'role="button" tabindex="0"':'')+' '+(interactive&&piece?'draggable="true"':'')+'>';
    if(piece)html+='<img draggable="false" alt="'+piece.color+piece.type+'" src="'+pieceImage(piece)+'">';
    if(moveAnnotation&&lastMove&&lastMove.to===square)html+='<span class="eg-move-symbol">'+escapeHTML(moveAnnotation)+'</span>';
    if(col===0)html+='<span class="coordinate">'+rank+'</span>';
    if(row===7)html+='<span class="coordinate" style="left:auto;right:3px;top:2px;bottom:auto">'+file+'</span>';
    html+='</div>';
  }));
  return html+'</div>';
}

function bindBoardClicks(container, callback) {
  if (!container) return;
  container.querySelectorAll(".eg-square").forEach(square => {
    square.addEventListener("click", () => callback(square.dataset.square));
    square.addEventListener("dragstart",event=>{if(!square.querySelector("img")){event.preventDefault();return;}event.dataTransfer.setData("text/plain",square.dataset.square);event.dataTransfer.effectAllowed="move";});
    square.addEventListener("dragover",event=>{event.preventDefault();});
    square.addEventListener("drop",event=>{event.preventDefault();const from=event.dataTransfer.getData("text/plain");if(from&&from!==square.dataset.square){callback(from);callback(square.dataset.square);}});
    square.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        callback(square.dataset.square);
      }
    });
  });
}

function renderStaticGameBoard(chess, orientation = "white", selector = "#gameBoard") {
  const target = $(selector);
  if (target) target.innerHTML = renderBoard(chess, { orientation });
}

/* ---------------- Personal mistake trainer ---------------- */

function startTrainerPuzzle(puzzle) {
  if (!puzzle) return;
  trainerOriginalLine=[];trainerOriginalLineIndex=0;
  currentTrainerPuzzle = puzzle;
  selectedTrainerSquare = null;
  trainerLegalTargets = [];
  currentTrainerChess = safeChess();
  if (!currentTrainerChess) return;

  try { currentTrainerChess.load(puzzle.fen); }
  catch (_) { return showMessage("This puzzle position could not be loaded.", "error"); }

  currentTrainerGame = games.find(item => item.url === puzzle.gameUrl) ||
    games.find(item => item.end_time === puzzle.gameDate) || null;
  currentTrainerPly = puzzle.ply || 0;
  showTab("personalPuzzles");
  renderTrainer();

  const target = $("#trainerBoard") || $("#mistakeBoard") || $("#personalPuzzleBoard");
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderTrainer() {
  const target = $("#trainerBoard") || $("#mistakeBoard") || $("#personalPuzzleBoard");
  if (!target || !currentTrainerChess || !currentTrainerPuzzle) return;

  const orientation = currentTrainerPuzzle.playerColor === "b" ? "black" : "white";
  target.innerHTML = `
    <div class="trainer-card">
      <div class="eg-row" style="justify-content:space-between">
        <strong>Personal mistake puzzle</strong>
        <span class="eg-badge ${currentTrainerPuzzle.category || "Mistake"}">${escapeHTML(currentTrainerPuzzle.category || "Study")}</span>
      </div>
      <p class="eg-muted">Find the strongest move in this position.</p>
      ${renderBoard(currentTrainerChess, {
        orientation, selected: selectedTrainerSquare,
        targets: trainerLegalTargets, interactive: true
      })}
      <div class="eg-move-list"><span class="eg-move">Your original move: ${escapeHTML(currentTrainerPuzzle.san || "—")}</span><span class="eg-move">Position loss: ${Number(currentTrainerPuzzle.loss||0).toFixed(2)} pawns</span></div>
      <div id="trainerOriginalLinePanel" class="eg-original-line" hidden><strong>Original game replay</strong><p id="trainerOriginalLineText" class="eg-muted">Step through the moves you actually played.</p><button class="eg-button secondary" id="trainerOriginalNextBtn">Next original move</button></div>
      <p id="trainerFeedback" class="eg-muted"></p>
      <div class="eg-row" style="margin-top:12px">
        <button class="eg-button" id="trainerTryBtn">Try yourself</button>
        <button class="eg-button secondary" id="trainerHintBtn">Hint</button>
        <button class="eg-button secondary" id="trainerShowBtn">Show best move</button>
        <button class="eg-button secondary" id="trainerLineBtn">Show line</button>
        <button class="eg-button secondary" id="trainerNextBtn">Next puzzle</button>
      </div>
    </div>`;

  bindBoardClicks(target, onTrainerSquareClick);
  $("#trainerHintBtn")?.addEventListener("click", showTrainerHint);
  $("#trainerShowBtn")?.addEventListener("click", showTrainerBestMove);
  $("#trainerLineBtn")?.addEventListener("click", showTrainerLine);
  $("#trainerOriginalNextBtn")?.addEventListener("click", advanceTrainerOriginalLine);
  $("#trainerNextBtn")?.addEventListener("click", nextTrainerPuzzle);
  $("#trainerTryBtn")?.addEventListener("click", () =>
    setText("#trainerFeedback", "Select one of your pieces, then choose a highlighted destination square."));
}

function onTrainerSquareClick(square) {
  if (!currentTrainerChess || !currentTrainerPuzzle) return;
  const piece = currentTrainerChess.get(square);

  if (selectedTrainerSquare) {
    const move = currentTrainerChess.move({
      from: selectedTrainerSquare, to: square, promotion: "q"
    });

    if (move) {
      const uci = `${move.from}${move.to}${move.promotion || ""}`;
      if (uci === currentTrainerPuzzle.bestMove) {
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
    trainerLegalTargets = currentTrainerChess.moves({ square, verbose: true }).map(move => move.to);
  } else {
    selectedTrainerSquare = null;
    trainerLegalTargets = [];
  }
  renderTrainer();
}

function showTrainerHint() {
  if (!currentTrainerPuzzle) return;
  const move = currentTrainerPuzzle.bestMove || "";
  setText("#trainerFeedback", move.length >= 4
    ? `Hint: move a piece from ${move.slice(0, 2)} to ${move.slice(2, 4)}.`
    : "Try to find a forcing move.");
}

function showTrainerBestMove() {
  if (currentTrainerPuzzle)
    setText("#trainerFeedback", `Stockfish's top move is ${currentTrainerPuzzle.bestMove || "Unknown"}.`);
}

function showTrainerLine() {
  if(!currentTrainerPuzzle||!currentTrainerGame)return setText("#trainerFeedback","Original game PGN is unavailable.");
  const original=parseGame(currentTrainerGame);if(!original)return setText("#trainerFeedback","Could not replay original PGN.");
  const history=original.history({verbose:true}),start=safeChess();if(!start)return;
  for(let i=0;i<currentTrainerPly;i++){const m=history[i];if(m)start.move({from:m.from,to:m.to,promotion:m.promotion||"q"});}
  currentTrainerChess=start;trainerOriginalLine=history.slice(currentTrainerPly,currentTrainerPly+10);trainerOriginalLineIndex=0;
  renderTrainer();const panel=$("#trainerOriginalLinePanel");if(panel)panel.hidden=false;advanceTrainerOriginalLine();
}
function advanceTrainerOriginalLine(){
  if(!trainerOriginalLine.length||trainerOriginalLineIndex>=trainerOriginalLine.length)return setText("#trainerOriginalLineText","End of the original game sequence.");
  const m=trainerOriginalLine[trainerOriginalLineIndex++],played=currentTrainerChess.move({from:m.from,to:m.to,promotion:m.promotion||"q"});if(!played)return;
  renderTrainer();const panel=$("#trainerOriginalLinePanel");if(panel)panel.hidden=false;
  setText("#trainerOriginalLineText","Move "+trainerOriginalLineIndex+": "+(played.color==="w"?"White":"Black")+" played "+played.san+".");
}

function nextTrainerPuzzle() {
  const queue = personalPuzzles.filter(item => !item.solved && item.id !== currentTrainerPuzzle?.id);
  if (!queue.length) return showMessage("You've completed your current personal puzzle queue.", "success");
  startTrainerPuzzle(queue[0]);
}

function renderPersonalPuzzles() {
  // The supplied HTML has duplicate personalPuzzles IDs; use the inner element.
  const matches = $$("#personalPuzzles");
  const target = $("#personalPuzzleList") ||
    (matches.length > 1 ? matches[1] : matches[0]);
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
          <div class="eg-muted">${escapeHTML(item.opening || "Unknown opening")} · ${Number(item.loss || 0).toFixed(2)} pawns lost</div>
        </div>
        <button class="eg-button secondary" data-puzzle-index="${index}">Solve</button>
      </div>`).join("")}`;

  target.querySelectorAll("[data-puzzle-index]").forEach(button => {
    button.addEventListener("click", () => startTrainerPuzzle(unsolved[Number(button.dataset.puzzleIndex)]));
  });
}

/* ---------------- Daily Lichess puzzle ---------------- */

async function loadDailyPuzzle() {
  const target=$("#dailyPuzzleContent");if(target)target.innerHTML="<p>Finding a fresh puzzle...</p>";
  try {
    let data=null;
    for(let attempt=0;attempt<8;attempt++){
      const candidate=await fetchJSON("https://lichess.org/api/puzzle/next");
      const wanted=dailyPuzzleTheme;
      if(wanted==="mix"||(candidate.puzzle?.themes||[]).includes(wanted)){data=candidate;break;}
    }
    if(!data)throw new Error("Couldn't find a puzzle in that theme. Try Mixed tactics.");
    dailyPuzzle = data;
    const game = safeChess();
    if (!game || !data.game?.pgn) throw new Error("Puzzle PGN was missing.");

    game.load_pgn(data.game.pgn, { sloppy: true });
    const initialPly = Number(data.puzzle?.initialPly || 0);
    const moves = game.history({ verbose: true });
    dailyPuzzleChess = safeChess();

    for (let i = 0; i < Math.min(initialPly, moves.length); i++) {
      const move = moves[i];
      dailyPuzzleChess.move({
        from: move.from, to: move.to, promotion: move.promotion || "q"
      });
    }

    dailyPuzzleMoves=data.puzzle?.solution||[];dailyPuzzleIndex=0;dailyPuzzleSelectedSquare=null;dailyPuzzleStartFen=dailyPuzzleChess.fen();renderDailyPuzzle();
  } catch (error) {
    console.error(error);
    if (target) target.innerHTML = "<p class='eg-muted'>Today's puzzle couldn't be loaded. Please try again later.</p>";
  }
}


function renderDailyPuzzle() {
  const target=$("#dailyPuzzleContent");if(!target||!dailyPuzzleChess)return;
  const targets=dailyPuzzleSelectedSquare?dailyPuzzleChess.moves({square:dailyPuzzleSelectedSquare,verbose:true}).map(m=>m.to):[];
  target.innerHTML=`
    <div class="eg-card"><div class="eg-puzzle-head"><span class="eyebrow">UNLIMITED TACTICS</span><h3>Fresh chess puzzle</h3><p class="eg-muted">New Lichess puzzle every time. No daily limit and no personal-game puzzles.</p></div>
    <div class="eg-row eg-puzzle-controls"><select id="dailyPuzzleTheme"><option value="mix">Mixed tactics</option><option value="mateIn1">Mate in 1</option><option value="mateIn2">Mate in 2</option><option value="mateIn3">Mate in 3</option><option value="fork">Forks</option><option value="pin">Pins</option><option value="skewer">Skewers</option><option value="sacrifice">Sacrifices</option><option value="discoveredAttack">Discovered attacks</option></select><button class="eg-button" id="dailyNewBtn">New puzzle ↗</button></div>
    ${renderBoard(dailyPuzzleChess,{orientation:dailyPuzzleChess.turn()==="b"?"black":"white",interactive:true,selected:dailyPuzzleSelectedSquare,targets})}
    <div id="dailyPuzzleFeedback" class="eg-muted" style="margin:10px 0"></div><div class="eg-row"><button class="eg-button secondary" id="dailyRevealBtn">Reveal solution</button><button class="eg-button secondary" id="dailyResetBtn">Reset position</button></div></div>`;
  $("#dailyPuzzleTheme")?.addEventListener("change",e=>dailyPuzzleTheme=e.target.value);
  $("#dailyNewBtn")?.addEventListener("click",loadDailyPuzzle);
  bindBoardClicks(target,onDailyPuzzleSquareClick);
  $("#dailyRevealBtn")?.addEventListener("click",()=>setText("#dailyPuzzleFeedback",dailyPuzzleMoves.length?"Solution (UCI): "+dailyPuzzleMoves.join(" "):"No solution was provided."));
  $("#dailyResetBtn")?.addEventListener("click",()=>{const c=safeChess();if(c&&dailyPuzzleStartFen){c.load(dailyPuzzleStartFen);dailyPuzzleChess=c;dailyPuzzleIndex=0;dailyPuzzleSelectedSquare=null;renderDailyPuzzle();}});
}
function onDailyPuzzleSquareClick(square){
  if(!dailyPuzzleChess||!dailyPuzzleMoves.length)return;
  const expected=dailyPuzzleMoves[dailyPuzzleIndex];if(!expected)return;
  const piece=dailyPuzzleChess.get(square);
  if(!dailyPuzzleSelectedSquare){if(piece&&piece.color===dailyPuzzleChess.turn()){dailyPuzzleSelectedSquare=square;renderDailyPuzzle();}return;}
  if(piece&&piece.color===dailyPuzzleChess.turn()){dailyPuzzleSelectedSquare=square;renderDailyPuzzle();return;}
  const from=dailyPuzzleSelectedSquare;dailyPuzzleSelectedSquare=null;
  if(from+square!==expected.slice(0,4)){setText("#dailyPuzzleFeedback","Not that move. Try again.");renderDailyPuzzle();return;}
  const played=dailyPuzzleChess.move({from,to:square,promotion:expected[4]||"q"});
  if(!played){setText("#dailyPuzzleFeedback","That move is not legal. Try again.");renderDailyPuzzle();return;}
  dailyPuzzleIndex++;
  if(dailyPuzzleIndex<dailyPuzzleMoves.length){const reply=dailyPuzzleMoves[dailyPuzzleIndex++];if(reply)dailyPuzzleChess.move({from:reply.slice(0,2),to:reply.slice(2,4),promotion:reply[4]||"q"});}
  setText("#dailyPuzzleFeedback",dailyPuzzleIndex>=dailyPuzzleMoves.length?"Correct! Puzzle solved.":"Correct. Continue the line.");renderDailyPuzzle();
}

/* ---------------- Game list and viewer ---------------- */

function renderGames() {
  const target = $("#gamesList") || $("#gameList");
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

  target.innerHTML = filtered.slice(0, 100).map(game => {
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
      </div>`;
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
  const loaded = parseGame(game);
  if (!loaded) return showMessage("Could not open this game's PGN.", "error");

  selectedGameMoves = loaded.history({ verbose: true });
  gameBoardPly = 0;
  gameBoardChess = safeChess();
  renderGameViewer();

  const viewer = $("#gameViewer") || $("#gameReview");
  viewer?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderGameViewer() {
  const target = $("#gameViewer") || $("#gameReview");
  if (!target || !currentGame) return;

  const chess = safeChess();
  const moveList = selectedGameMoves || [];

  for (let i = 0; i < gameBoardPly; i++) {
    const move = moveList[i];
    chess.move({ from: move.from, to: move.to, promotion: move.promotion || "q" });
  }

  gameBoardChess = chess;
  const previousMove=gameBoardPly>0?moveList[gameBoardPly-1]:null;
  const analysedMove=currentGameAnalysis?.moves?.find(item=>item.ply===gameBoardPly-1);
  const moveAnnotation=analysedMove?classifyMoveIcon(analysedMove.category):"";
  target.innerHTML=`
    <div class="eg-card">
      <h3>${escapeHTML(getPlayerName(currentGame,"white"))} vs ${escapeHTML(getPlayerName(currentGame,"black"))}</h3>
      <div id="viewerBoard">${renderBoard(chess,{orientation:"white",lastMove:previousMove,moveAnnotation})}</div>
      <div class="eg-row" style="margin-top:12px">
        <button class="eg-button secondary" id="viewerStart">Start</button><button class="eg-button secondary" id="viewerBack">Previous</button><button class="eg-button secondary" id="viewerForward">Next</button><button class="eg-button secondary" id="viewerEnd">End</button><button class="eg-button" id="analyseGameBtn">Analyse game</button>
      </div>
      <p class="eg-muted">Move ${gameBoardPly} of ${moveList.length}</p><div id="analysisProgress" class="eg-muted"></div><div id="gameAnalysis"></div>
    </div>`;
  $("#viewerStart")?.addEventListener("click", () => setViewerPly(0));
  $("#viewerBack")?.addEventListener("click", () => setViewerPly(gameBoardPly - 1));
  $("#viewerForward")?.addEventListener("click", () => setViewerPly(gameBoardPly + 1));
  $("#viewerEnd")?.addEventListener("click", () => setViewerPly(moveList.length));
  $("#analyseGameBtn")?.addEventListener("click", analyseCurrentGame);

  if (currentGameAnalysis?.game === currentGame) renderGameAnalysis(currentGameAnalysis);
}

function setViewerPly(ply) {
  gameBoardPly = clamp(ply, 0, selectedGameMoves.length);
  renderGameViewer();
}

/* ---------------- Opening lab and explorer ---------------- */

async function searchOpeningExplorer(fen = "startpos") {
  const params = new URLSearchParams({
    variant: "standard",
    speeds: "blitz,rapid,classical",
    ratings: "1600,1800,2000,2200,2500"
  });
  if (fen !== "startpos") params.set("fen", fen);
  return fetchJSON(`${OPENING_API}?${params}`);
}

async 
function renderOpeningLab(){
  const target=$("#openingLab")||$("#openingContent");if(!target)return;
  const counts={};
  for(const game of games){const name=getOpeningName(game);if(!counts[name])counts[name]={count:0,game};counts[name].count++;}
  const entries=Object.entries(counts).sort((a,b)=>b[1].count-a[1].count).slice(0,12);
  target.innerHTML=`
    <div class="eg-card"><h3>Your opening repertoire</h3><p class="eg-muted">Click an opening to see its played moves and the most common database continuation.</p>
    ${entries.length?entries.map(([name,data])=>`
      <button type="button" class="eg-line eg-opening-choice" data-opening-game="${escapeHTML(data.game.url||String(data.game.end_time||""))}">
        <span><strong>${escapeHTML(name)}</strong><small>${data.count} games · Click to view main line</small></span><span class="eg-opening-arrow">Explore ↗</span>
      </button>`).join(""):"<p class='eg-muted'>Import games to see your opening repertoire.</p>"}
    <div id="openingMainLine" class="eg-opening-mainline" aria-live="polite"></div>
    <h3 style="margin-top:20px">Opening explorer</h3><p class="eg-muted">Look up common continuations from the Lichess opening database.</p>
    <div class="eg-row"><input id="openingFenInput" placeholder="Starting position or FEN" style="flex:1;min-width:180px;padding:10px;border-radius:8px"><button class="eg-button" id="openingSearchBtn">Search lines</button></div><div id="openingExplorerResults"></div></div>`;
  target.querySelectorAll("[data-opening-game]").forEach(button=>button.addEventListener("click",()=>showOpeningMainLine(button.dataset.openingGame)));
  $("#openingSearchBtn")?.addEventListener("click",searchOpeningLines);
}
async function showOpeningMainLine(gameKey){
  const target=$("#openingMainLine");if(!target)return;
  const game=games.find(item=>(item.url||String(item.end_time||""))===gameKey);
  if(!game){target.textContent="Example game not found.";return;}
  const loaded=parseGame(game);if(!loaded){target.textContent="Could not read the example game's PGN.";return;}
  const history=loaded.history({verbose:true}),board=safeChess();if(!board)return;
  const line=[];
  for(const move of history.slice(0,Math.min(8,history.length))){const played=board.move({from:move.from,to:move.to,promotion:move.promotion||"q"});if(played)line.push(played.san);}
  target.innerHTML='<div class="eg-opening-mainline-card"><div class="eg-row"><span class="eg-badge">MAIN LINE</span><strong>'+escapeHTML(getOpeningName(game))+'</strong></div><p class="eg-muted">First moves from your example game, followed by the most-played database continuation.</p><div id="openingLineMoves" class="eg-opening-moves"></div><p class="eg-muted" id="openingLineStatus">Finding the main continuation…</p></div>';
  const paint=()=>{const el=$("#openingLineMoves");if(el)el.textContent=line.map((san,i)=>(i%2===0?Math.floor(i/2)+1+". ":"")+san).join(" ");};paint();
  try{
    for(let i=0;i<8&&!board.game_over();i++){
      const data=await searchOpeningExplorer(board.fen());
      const options=(data.moves||[]).slice().sort((a,b)=>((b.white||0)+(b.draws||0)+(b.black||0))-((a.white||0)+(a.draws||0)+(a.black||0)));
      const choice=options[0];if(!choice)break;
      const move=board.move(choice.san||choice.uci,{sloppy:true});if(!move)break;
      line.push(move.san);paint();
    }
    setText("#openingLineStatus","Main line from the Lichess opening database. Starting moves are from your example game.");
  }catch(error){console.warn(error);setText("#openingLineStatus","Database continuation unavailable; showing the opening moves from your game.");}
}
async function searchOpeningLines(){
  const fen=($("#openingFenInput")?.value||"").trim()||"startpos",target=$("#openingExplorerResults");if(!target)return;
  target.innerHTML="<p>Searching opening database...</p>";
  try{
    const data=await searchOpeningExplorer(fen),moves=data.moves||[];
    if(!moves.length){target.innerHTML="<p class='eg-muted'>No opening moves were found for this position.</p>";return;}
    target.innerHTML=moves.slice(0,12).map(move=>{
      const total=(move.white||0)+(move.draws||0)+(move.black||0);
      return '<div class="eg-line"><div><strong>'+escapeHTML(move.san||move.uci)+'</strong><div class="eg-muted">'+(move.white||0)+' white wins · '+(move.draws||0)+' draws · '+(move.black||0)+' black wins</div></div><strong>'+total+' games</strong></div>';
    }).join("");
  }catch(error){console.error(error);target.innerHTML="<p class='eg-muted'>Opening explorer is unavailable right now. Try again later.</p>";}
}

/* ---------------- Stockfish practice ---------------- */

async function startOpeningPractice(fen = null) {
  openingPractice = safeChess();
  if (!openingPractice) return;
  if (fen) {
    try { openingPractice.load(fen); }
    catch (_) { return showMessage("Invalid FEN position.", "error"); }
  }
  showMessage("Practice position ready. Play a move on your board.", "success");
}

async function getStockfishReply(chess, depth = settings.depth) {
  const evaluation = await evaluatePositionSafe(chess.fen(), depth);
  if (!evaluation.bestMove) return null;
  const uci = evaluation.bestMove;
  return chess.move({
    from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q"
  }) || null;
}

/* ---------------- Dashboard and Elo history ---------------- */

function renderDashboard() {
  const target = $("#dashboardContent");
  const total = games.length;
  const wins = games.filter(g => gameResultForPlayer(g, playerColorForGame(g)) === "Win").length;
  const losses = games.filter(g => gameResultForPlayer(g, playerColorForGame(g)) === "Loss").length;
  const draws = games.filter(g => gameResultForPlayer(g, playerColorForGame(g)) === "Draw").length;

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
      <div id="eloHistory" class="eg-card" style="margin-top:14px"></div>`;

    $("#dashboardImportBtn")?.addEventListener("click", handleImportGames);
    $("#dashboardScanBtn")?.addEventListener("click", runWeaknessScan);
  }
  renderEloHistory();
}

function renderEloHistory() {
  const target=$("#eloHistory");if(!target)return;
  const samples=[];
  for(const g of [...games].reverse()){const h=getGameHeaders(g),c=playerColorForGame(g),r=Number(c==="w"?(h.WhiteElo||g.white?.rating):(h.BlackElo||g.black?.rating));if(Number.isFinite(r)&&r>0)samples.push({date:g.end_time||0,rating:r});}
  if(samples.length<2){target.innerHTML=`<h3>Rating history</h3><p class="eg-muted">Not enough rating data in imported PGNs yet.</p>`;return;}
  const p=samples.length>64?Array.from({length:64},(_,i)=>samples[Math.round(i*(samples.length-1)/63)]):samples;
  const vals=p.map(v=>v.rating),lo=Math.floor((Math.min(...vals)-40)/50)*50,hi=Math.ceil((Math.max(...vals)+40)/50)*50,W=760,H=250,L=55,R=18,T=24,B=36;
  const X=i=>L+i/Math.max(1,p.length-1)*(W-L-R),Y=v=>T+(hi-v)/Math.max(1,hi-lo)*(H-T-B),pts=p.map((v,i)=>[X(i),Y(v.rating)]),line=pts.map(v=>v.join(",")).join(" "),area=`${L},${H-B} ${line} ${W-R},${H-B}`;
  const first=samples[0].rating,last=samples[samples.length-1].rating,change=last-first,date=v=>new Date(v*1000).toLocaleDateString(undefined,{month:"short",year:"2-digit"});
  target.innerHTML=`<div class="eg-chart-head"><div><span class="eg-muted">CHESS.COM PERFORMANCE</span><h3>Rating history</h3><p class="eg-muted">${samples.length} rating samples</p></div><div class="eg-chart-current"><strong>${last}</strong><span class="${change>=0?"positive":"negative"}">${change>=0?"+":""}${change} overall</span></div></div>
  <div class="eg-chart-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Rating history"><defs><linearGradient id="eloArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#b8ed72" stop-opacity=".28"/><stop offset="100%" stop-color="#b8ed72" stop-opacity="0"/></linearGradient></defs>
  ${[0,1,2,3].map(i=>{const v=hi-(hi-lo)*i/3,y=Y(v);return `<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" class="eg-chart-grid"/><text x="${L-10}" y="${y+4}" text-anchor="end" class="eg-chart-label">${Math.round(v)}</text>`;}).join("")}
  <polygon points="${area}" fill="url(#eloArea)"/><polyline points="${line}" fill="none" stroke="#b8ed72" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${pts[pts.length-1][0]}" cy="${pts[pts.length-1][1]}" r="5" fill="#b8ed72"/>
  <text x="${L}" y="${H-8}" class="eg-chart-label">${date(samples[0].date)}</text><text x="${W-R}" y="${H-8}" text-anchor="end" class="eg-chart-label">${date(samples[samples.length-1].date)}</text></svg></div>
  <div class="eg-chart-foot"><span>Starting <b>${first}</b></span><span>Current <b>${last}</b></span></div>`;
}

/* ---------------- Statistics ---------------- */

function getGamePhase(moveNumber) {
  if (moveNumber <= 12) return "Opening";
  if (moveNumber <= 29) return "Middlegame";
  return "Endgame";
}

function renderStatistics() {
  const target = $("#statisticsContent");
  if (!target) return;

  if (!allMoveAnalyses.length) {
    target.innerHTML=`<div class="eg-grid"><div class="stat-card"><span>GAMES IMPORTED</span><strong>${games.length}</strong></div><div class="stat-card"><span>GAMES ANALYSED</span><strong>0</strong></div></div><div class="eg-card"><p class="eg-muted">Run a full game scan to build your statistics.</p></div>`;
    return;
  }

  const categories = countCategories(allMoveAnalyses);
  const phases = {
    Opening: { moves: 0, errors: 0, loss: 0 },
    Middlegame: { moves: 0, errors: 0, loss: 0 },
    Endgame: { moves: 0, errors: 0, loss: 0 }
  };

  for (const item of allMoveAnalyses) {
    const phase = phases[getGamePhase(item.moveNumber)];
    phase.moves++;
    phase.loss += item.loss;
    if (item.loss >= .3) phase.errors++;
  }

  const averageLoss = allMoveAnalyses.reduce((sum, item) => sum + item.loss, 0) / allMoveAnalyses.length;
  target.innerHTML = `
    <div class="eg-grid">
      <div class="stat-card"><div class="eg-muted">Games analysed</div><strong style="font-size:26px">${analysedGames.length}</strong></div>
      <div class="stat-card"><div class="eg-muted">Moves analysed</div><strong style="font-size:26px">${allMoveAnalyses.length}</strong></div>
      <div class="stat-card"><div class="eg-muted">Average evaluation loss</div><strong style="font-size:26px">${averageLoss.toFixed(2)}</strong><div class="eg-muted">pawns per move</div></div>
      <div class="stat-card"><div class="eg-muted">Mistakes and blunders</div><strong style="font-size:26px">${categories.Mistake + categories.Blunder}</strong></div>
    </div>
    <div class="eg-card" style="margin-top:14px">
      <h3>Move classifications</h3>
      ${Object.entries(categories).map(([name, count]) => `<div class="eg-line"><span><span class="eg-badge ${name}">${name}</span></span><strong>${count}</strong></div>`).join("")}
    </div>
    <div class="eg-card" style="margin-top:14px">
      <h3>Errors by game phase</h3>
      <p class="eg-muted">Phases are estimated by move number: opening through move 12, middlegame through move 29, then endgame.</p>
      ${Object.entries(phases).map(([name, data]) => `
        <div class="eg-line">
          <div><strong>${name}</strong><div class="eg-muted">${data.moves} moves · ${data.errors} inaccuracies, mistakes or blunders</div></div>
          <strong>${data.moves ? (data.loss / data.moves).toFixed(2) : "0.00"}</strong>
        </div>`).join("")}
    </div>`;
}


function renderBrilliants(){
 const t=$("#brilliantsContent");if(!t)return;const items=allMoveAnalyses.filter(m=>m.category==="Brilliant");
 t.innerHTML=items.length?items.map(m=>'<article class="eg-card eg-brilliant"><span class="eg-badge Brilliant">BRILLIANT CANDIDATE</span><h3>'+escapeHTML(m.san)+' · Move '+m.moveNumber+'</h3><p class="eg-muted">'+escapeHTML(m.opening)+' · '+Number(m.loss||0).toFixed(2)+' pawn loss</p><p>'+escapeHTML(m.explanation||"Engine candidate.")+'</p><button class="eg-button secondary" data-brilliant-study="'+escapeHTML(m.id||String(m.gameDate)+"-"+String(m.ply))+'">Study position</button></article>').join(""):'<div class="eg-card"><h3>No brilliant candidates yet</h3><p class="eg-muted">Run a game scan to populate this page. Candidate labels are heuristic, not Chess.com official labels.</p></div>';
 t.querySelectorAll("[data-brilliant-study]").forEach(b=>b.addEventListener("click",()=>openPuzzleById(b.dataset.brilliantStudy)));
}

function buildDeepDiveEvidence(){
  const phases=["Opening","Middlegame","Endgame"].map(phase=>{
    const a=allMoveAnalyses.filter(m=>getGamePhase(m.moveNumber)===phase);
    return {phase,moves:a.length,averageLoss:a.length?a.reduce((sum,m)=>sum+m.loss,0)/a.length:0,errors:a.filter(m=>m.loss>=.3).length};
  });
  const categories=countCategories(allMoveAnalyses);
  const examples=allMoveAnalyses.filter(m=>m.loss>=.3).sort((a,b)=>b.loss-a.loss).slice(0,18).map(m=>({
    phase:getGamePhase(m.moveNumber),moveNumber:m.moveNumber,played:m.san,category:m.category,
    loss:Number(m.loss.toFixed(2)),opening:m.opening,bestMove:m.bestMove,explanation:m.explanation,fen:m.fen
  }));
  return {gamesAnalysed:analysedGames.length,movesAnalysed:allMoveAnalyses.length,phases,categories,examples};
}
function renderDeepDive(){
  const t=$("#deepDiveContent");if(!t)return;
  if(!allMoveAnalyses.length){
    t.innerHTML='<div class="eg-card"><h3>Your improvement plan</h3><p class="eg-muted">Run a full game scan to build a report from your games.</p><button class="eg-button" id="deepDiveScanBtn">Analyse my games</button></div>';
    $("#deepDiveScanBtn")?.addEventListener("click",runWeaknessScan);return;
  }
  const data=buildDeepDiveEvidence(),phases=data.phases.slice().sort((a,b)=>b.averageLoss-a.averageLoss),top=phases[0];
  const cats=Object.entries(data.categories).filter(([,n])=>n).sort((a,b)=>b[1]-a[1]);
  t.innerHTML='<div class="eg-deep-hero"><span class="eyebrow">PERSONAL PERFORMANCE REPORT</span><h3>Evidence-led chess coaching</h3><p>Based on '+data.gamesAnalysed+' analysed games and '+data.movesAnalysed+' moves. Ask your existing AI coach to examine your patterns and build a practical plan.</p><div class="eg-row"><button class="eg-button" id="generateAIDeepDiveBtn">Generate AI training plan ↗</button><span class="eg-muted">Uses the existing private Worker connection</span></div></div>'+
  '<div class="eg-grid"><div class="stat-card"><span>GAMES ANALYSED</span><strong>'+data.gamesAnalysed+'</strong></div><div class="stat-card"><span>AVERAGE EVAL LOSS</span><strong>'+(allMoveAnalyses.reduce((sum,m)=>sum+m.loss,0)/allMoveAnalyses.length).toFixed(2)+'</strong><small>pawns per move</small></div><div class="stat-card"><span>BLUNDERS</span><strong>'+(data.categories.Blunder||0)+'</strong></div></div>'+
  '<div class="eg-card"><span class="eg-badge">ENGINE DATA PRIORITY</span><h3>'+top.phase+' play</h3><p>Your highest average evaluation loss is in the '+top.phase.toLowerCase()+' ('+top.averageLoss.toFixed(2)+' pawns across '+top.moves+' moves).</p><p class="eg-muted">This is a statistical signal, not an ELO prediction. The AI report will use your actual move examples.</p></div>'+
  '<div class="eg-card"><h3>Move categories</h3>'+cats.map(([name,count])=>'<div class="eg-line"><span>'+escapeHTML(name)+'</span><strong>'+count+'</strong></div>').join("")+'</div>'+
  '<div class="eg-card"><h3>AI coach training plan</h3><div id="aiDeepDiveResult" class="eg-ai-result"><p class="eg-muted">Generate the plan for a detailed analysis of recurring patterns, training priorities and a 7-day schedule.</p></div></div>'+
  '<div class="eg-card"><h3>Positions to revisit</h3>'+data.examples.slice(0,6).map(m=>'<div class="eg-line"><div><b>'+escapeHTML(m.category)+' · '+escapeHTML(m.played)+'</b><div class="eg-muted">'+escapeHTML(m.opening)+' · move '+m.moveNumber+' · '+m.loss.toFixed(2)+' pawns</div><div class="eg-muted">'+escapeHTML(m.explanation||"")+'</div></div><strong>'+m.loss.toFixed(2)+'</strong></div>').join("")+'</div>';
  $("#generateAIDeepDiveBtn")?.addEventListener("click",generateAIDeepDive);
}
async function generateAIDeepDive(){
  const result=$("#aiDeepDiveResult"),button=$("#generateAIDeepDiveBtn");if(!result)return;
  if(button){button.disabled=true;button.textContent="Building your plan…";}
  result.textContent="ChessChicken is reviewing your analysed positions…";
  const evidence=buildDeepDiveEvidence();
  const system="You are an expert chess coach. Analyse only the supplied Stockfish-derived evidence. Be specific and practical. Identify recurring tactical and strategic patterns, cite the supplied move examples, rank three improvement priorities, give exact drills and a 7-day schedule, provide a thinking checklist, and explain how to measure progress after 20 games. Do not invent ELO gains or missing facts. State limitations if sample size is small.";
  try{
    const response=await fetch(CHAT_PROXY_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:[
      {role:"system",content:system},
      {role:"user",content:"Create a detailed personal chess improvement report from this evidence. Do not invent details.\n"+JSON.stringify(evidence)}
    ]})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||data.message||"AI request failed ("+response.status+").");
    if(!data.answer)throw new Error("The AI backend returned no coaching plan.");
    result.textContent=data.answer;
  }catch(error){console.error("AI deep dive failed:",error);result.textContent="Could not generate the AI plan: "+error.message;}
  finally{if(button){button.disabled=false;button.textContent="Regenerate AI training plan ↗";}}
}

/* ---------------- ChessChicken ---------------- */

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
    </button>`;

  document.body.appendChild(wrapper);
  $("#chickenToggle")?.addEventListener("click", () => $("#chickenPanel")?.classList.toggle("open"));
  $("#chickenClose")?.addEventListener("click", () => $("#chickenPanel")?.classList.remove("open"));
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
  const recent = allMoveAnalyses.slice()
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 8)
    .map(item => `Move ${item.moveNumber} ${item.san}: ${item.category}, loss ${item.loss.toFixed(2)} pawns. ${item.explanation}`);

  const openings = [...new Set(games.slice(0, 30).map(getOpeningName))].slice(0, 10);
  return [
    `The user's Chess.com username is ${settings.username || "not provided"}.`,
    `They have imported ${games.length} games.`,
    `They have analysed ${allMoveAnalyses.length} of their own moves.`,
    `Their recurring opening names include: ${openings.join(", ") || "not yet known"}.`,
    `Examples of their largest mistakes: ${recent.join(" | ") || "No move analysis available yet."}`
  ].join("\n");
}

async function sendChickenMessage(event) {
  event.preventDefault();
  const input = $("#chickenInput");
  const question = (input?.value || "").trim();
  if (!question) return;

  if (!CHAT_PROXY_URL || !/^https:\/\//.test(CHAT_PROXY_URL)) {
    appendChickenMessage("ChessChicken backend URL is not configured. Check CHAT_PROXY_URL in app.js."); return;
  }

  input.value = "";
  appendChickenMessage(question, "user");
  chickenMessages.push({ role: "user", content: question });

  const log = $("#chickenLog");
  const thinking = document.createElement("div");
  thinking.className = "eg-chat-msg";
  thinking.textContent = "Thinking...";
  log?.appendChild(thinking);

  try {
    const response = await fetch(CHAT_PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          {
            role: "system",
            content: "You are ChessChicken, a friendly but honest chess coach inside Endgame. Give clear practical advice. Do not invent analysis. If game data is unavailable, say so. Keep answers focused.\n\n" + buildChickenContext()
          },
          ...chickenMessages.slice(-12)
        ]
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.message || `Backend request failed (${response.status}). Check Worker secret and allowed website origin.`);
    if (!data.answer) throw new Error("The backend returned an empty answer.");

    thinking.remove();
    appendChickenMessage(data.answer);
    chickenMessages.push({ role: "assistant", content: data.answer });
  } catch (error) {
    console.error("ChessChicken error:", error);
    thinking.remove();
    appendChickenMessage(`Sorry, I couldn't connect: ${error.message}`);
  }
}

/* ---------------- Navigation ---------------- */

function showTab(tabName) {
  activeTab = tabName;

  $$(".tab-content, .page-section, [data-tab-panel]").forEach(element => {
    const matches = element.id === tabName ||
      element.dataset.tabPanel === tabName ||
      element.id === `${tabName}Tab`;
    element.style.display = matches ? "" : "none";
  });

  $$("[data-tab], .tab-button, .nav-tab").forEach(button => {
    const selected = button.dataset.tab === tabName ||
      button.dataset.target === tabName ||
      button.getAttribute("href") === `#${tabName}`;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", selected ? "true" : "false");
  });

  if (tabName === "dashboard") renderDashboard();
  if (tabName === "games") renderGames();
  if (tabName === "openings" || tabName === "openingLab") renderOpeningLab();
  if (tabName === "statistics") renderStatistics();
  if (tabName === "personalPuzzles") {
    renderPersonalPuzzles();
    if (currentTrainerPuzzle) renderTrainer();
  }
  if (tabName === "dailyPuzzle" && !dailyPuzzle) loadDailyPuzzle();
  if (tabName === "brilliants") renderBrilliants();
  if (tabName === "deepDive") renderDeepDive();
}

function bindNavigation() {
  $$("[data-tab], .tab-button, .nav-tab").forEach(button => {
    button.addEventListener("click", event => {
      const tab = button.dataset.tab || button.dataset.target ||
        button.getAttribute("href")?.replace("#", "");
      if (tab) {
        event.preventDefault();
        showTab(tab);
      }
    });
  });
}

/* ---------------- Page controls ---------------- */

function bindPageControls() {
  const importButton = $("#importGamesBtn") || $("#importBtn");
  importButton?.addEventListener("click", handleImportGames);

  const scanButton = $("#weaknessScanBtn") || $("#analyseAllBtn");
  scanButton?.addEventListener("click", runWeaknessScan);

  $("#gameFilter")?.addEventListener("input", renderGames);

  const usernameInput = $("#chessUsername") || $("#usernameInput") || $("#username");
  if (usernameInput && settings.username) usernameInput.value = settings.username;

  const depthInput = $("#engineDepth") || $("#depthInput");
  if (depthInput) {
    depthInput.value = settings.depth;
    depthInput.addEventListener("change", () => {
      settings.depth = clamp(Number(depthInput.value) || 10, 1, 25);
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

/* ---------------- Boot ---------------- */

async function bootEndgame() {
  bindNavigation();
  bindPageControls();
  await restoreAnalysisResults();

  renderDashboard();
  renderGames();
  renderOpeningLab();
  renderPersonalPuzzles();
  renderStatistics();

  const usernameInput = $("#chessUsername") || $("#usernameInput") || $("#username");
  if (usernameInput && settings.username) usernameInput.value = settings.username;

  buildChickenWidget();

  // Stockfish deliberately starts only when the user requests analysis.
  // The daily puzzle is loaded only when its tab is opened.
  console.info("Endgame loaded.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootEndgame);
} else {
  bootEndgame();
}
