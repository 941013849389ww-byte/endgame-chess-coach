/* Endgame starter app. Chess.com archive API + Lichess opening explorer.
   Stockfish and AI are intentionally adapter points; see README for safe setup. */
let stockfish = null;
let engineReady = false;
let engineQueue = Promise.resolve();

function startStockfish() {
  stockfish = new Worker("./stockfish-19-lite-single.js");

  stockfish.onmessage = (event) => {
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

  stockfish.onerror = (error) => {
    console.error("Stockfish worker error:", error);
    engineReady = false;
  };

  stockfish.postMessage("uci");
}

startStockfish();
function evaluatePosition(fen, depth = 12) {
   window.testEngine = async () => {
  const result = await evaluatePosition(
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
  );
  console.log("Position evaluation:", result);
};
  return new Promise((resolve, reject) => {
    if (!engineReady) {
      reject(new Error("Stockfish is not ready."));
      return;
    }

    const handler = (event) => {
      const message = String(event.data);

      if (message.startsWith("info") && message.includes("score")) {
        const cp = message.match(/score cp (-?\d+)/);
        const mate = message.match(/score mate (-?\d+)/);

        if (cp || mate) {
          window.lastEngineScore = cp
            ? { type: "cp", value: Number(cp[1]) }
            : { type: "mate", value: Number(mate[1]) };
        }
      }

      if (message.startsWith("bestmove")) {
        stockfish.removeEventListener("message", handler);
        resolve(window.lastEngineScore || null);
      }
    };

    window.lastEngineScore = null;
    stockfish.addEventListener("message", handler);
    stockfish.postMessage("position fen " + fen);
    stockfish.postMessage("go depth " + depth);
  });
}
const $ = s => document.querySelector(s);
let games = [], currentTab = "overview";
const chess = window.Chess ? new Chess() : null;
const ARCHIVE = "https://api.chess.com/pub/player/";
const OPENING_API = "https://explorer.lichess.ovh/lichess";
const resultFor = (g, username) => {
  const u = username.toLowerCase(), white = (g.white?.username||"").toLowerCase()===u;
  const mine = white ? g.white : g.black, theirs = white ? g.black : g.white;
  let result = "draw";
  if (g.white?.result === "win") result = white ? "win":"loss";
  else if (g.black?.result === "win") result = white ? "loss":"win";
  else if (["checkmated","timeout","resigned","abandoned","kingofthehill","threecheck"].includes(mine?.result)) result="loss";
  else if (["checkmated","timeout","resigned","abandoned"].includes(theirs?.result)) result="win";
  return {white, result, opponent: theirs?.username || "Unknown"};
};
function pgnOpening(pgn) {
  const m = pgn.match(/\[Opening "([^"]+)"\]/); if(m) return m[1];
  const eco = pgn.match(/\[ECO "([^"]+)"\]/); return eco ? `ECO ${eco[1]}` : "Unclassified";
}
function escapeHTML(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function loadGames(username) {
  const status=$("#importStatus"); status.textContent="Connecting to Chess.com public archives…";
  const archivesResponse=await fetch(ARCHIVE+encodeURIComponent(username.toLowerCase())+"/games/archives");
  if(!archivesResponse.ok) throw new Error(archivesResponse.status===404?"Player or public game archives not found. Check the username.":`Chess.com archive request failed (HTTP ${archivesResponse.status}).`);
  const archiveData=await archivesResponse.json();
  const archives=Array.isArray(archiveData.archives)?archiveData.archives:[];
  if(!archives.length) throw new Error("No public game archives found for this player.");
  const recent=archives.slice(-12).reverse();
  let collected=[];
  for(const url of recent){
    status.textContent=`Importing archive ${recent.indexOf(url)+1} of ${recent.length}…`;
    const res=await fetch(url); if(!res.ok) continue;
    const data=await res.json(); collected.push(...(data.games||[]));
  }
  return collected.sort((a,b)=>(b.end_time||0)-(a.end_time||0)).slice(0,500);
}
$("#usernameForm").addEventListener("submit",async e=>{
  e.preventDefault(); const username=$("#username").value.trim(); if(!username)return;
  const btn=e.submitter; btn.disabled=true; btn.textContent="Importing…";
  try{
    games=await loadGames(username);
    if(!games.length) throw new Error("No games found in the most recent 12 archives.");
    window.playerName=username; $("#profileName").textContent=username; $("#connectPanel").classList.add("hidden"); $("#dashboard").classList.remove("hidden");
    renderDashboard(); $("#importStatus").textContent=`Imported ${games.length} games.`;
  }catch(err){$("#importStatus").textContent=err.message; $("#importStatus").style.color="var(--red)";}
  finally{btn.disabled=false;btn.innerHTML='Import games <span>↗</span>';}
});
function renderDashboard(){
  const stats=games.map(g=>({g,...resultFor(g,window.playerName)}));
  const w=stats.filter(x=>x.result==="win").length,d=stats.filter(x=>x.result==="draw").length,l=stats.filter(x=>x.result==="loss").length;
  $("#gamesCount").textContent=games.length; $("#winRate").textContent=Math.round(w/games.length*100)+"%"; $("#recordText").textContent=`${w} wins · ${d} draws · ${l} losses`;
  const white=stats.filter(x=>x.white).length; $("#favColor").textContent=white>games.length/2?"White":white<games.length/2?"Black":"Even";
  $("#resultsBars").innerHTML=stats.slice(0,24).reverse().map((x,i)=>`<div class="bar-group"><div class="bar ${x.result}" style="height:${x.result==="win"?78:x.result==="draw"?42:24}%"></div><small>${i+1}</small></div>`).join("");
  const openingCounts={}; stats.forEach(x=>{const op=pgnOpening(x.g.pgn||""); openingCounts[op]??={n:0,w:0};openingCounts[op].n++;if(x.result==="win")openingCounts[op].w++;});
  const sorted=Object.entries(openingCounts).sort((a,b)=>a[1].w/a[1].n-b[1].w/b[1].n);
  $("#openingReport").innerHTML=sorted.slice(0,5).map(([name,v])=>`<div class="opening-row"><b>${escapeHTML(name)}</b><small>${v.n} games · ${Math.round(v.w/v.n*100)}% wins (small samples are noisy)</small></div>`).join("")||'<p class="muted">No opening data in PGN headers.</p>';
  $("#focusList").innerHTML=`<div class="focus-item"><b>Review your lowest-scoring openings</b><small>Use the Opening Lab to inspect common lines and compare them with master-game data.</small></div><div class="focus-item"><b>Analyse critical moments</b><small>Connect a local Stockfish WebAssembly build to classify inaccuracies, mistakes and blunders.</small></div><div class="focus-item"><b>Turn errors into repetitions</b><small>The Mistake Trainer can turn engine-verified positions into repeatable exercises.</small></div>`;
  renderGames();
}
function renderGames(){
 const filter=$("#gameFilter").value;
 $("#gamesTable").innerHTML=games.map((g,i)=>({g,i,...resultFor(g,window.playerName)})).filter(x=>filter==="all"||x.result===filter).slice(0,80).map(x=>`<tr><td><b>${escapeHTML(x.opponent)}</b><br><small>${new Date((x.g.end_time||0)*1000).toLocaleDateString()}</small></td><td>${x.white?"White":"Black"}</td><td class="result-${x.result}">${x.result.toUpperCase()}</td><td>${escapeHTML(pgnOpening(x.g.pgn||""))}</td><td><button class="action-btn" onclick="openGame(${x.i})">Inspect ↗</button></td></tr>`).join("")||'<tr><td colspan="5" class="muted">No games match this filter.</td></tr>';
}
$("#gameFilter").addEventListener("change",renderGames);
window.openGame=(i)=>{
 const g=games[i]; showTab("games");
 $("#tabContent").innerHTML=`<div class="tab-panel"><div class="eyebrow">GAME INSPECTOR</div><h2>${escapeHTML(g.white?.username)} vs ${escapeHTML(g.black?.username)}</h2><p class="muted">${escapeHTML(pgnOpening(g.pgn||""))} · ${new Date((g.end_time||0)*1000).toLocaleString()}</p><div class="game-detail"><div><div class="board-placeholder">Board rendering can be added with chessground.<br>♜ ♞ ♝ ♛ ♚</div></div><div><h3>Game moves (PGN)</h3><div class="line-list">${escapeHTML(g.pgn||"No PGN supplied.")}</div><p class="muted">Engine analysis is not enabled until you connect Stockfish. This view does not invent move labels.</p><button class="action-btn" onclick="analyseGame(${i})" disabled>Analyse with Stockfish (not connected)</button></div></div></div>`;
};
window.analyseGame=()=>{};
function showTab(tab){
 currentTab=tab; document.querySelectorAll(".nav").forEach(n=>n.classList.toggle("active",n.dataset.tab===tab));
 $("#dashboard").classList.toggle("hidden",tab!=="overview" || !games.length);
 $("#tabContent").classList.toggle("hidden",tab==="overview");
 const titles={overview:"Your improvement, <em>measured.</em>",games:"Game <em>analysis.</em>",patterns:"Your recurring <em>patterns.</em>",repertoire:"Build your <em>repertoire.</em>",trainer:"Train your <em>mistakes.</em>"};
 $("#pageTitle").innerHTML=titles[tab]||titles.overview;
 if(tab==="overview"){if(!games.length)$("#connectPanel").classList.remove("hidden");return;}
 const views={
 games:`<div class="tab-panel"><div class="eyebrow">GAME ANALYSIS</div><h2>Understand every critical decision.</h2><p class="muted">Import games, then connect Stockfish to calculate evaluations and classify moves. The starter currently imports PGNs; it does not pretend to have analysed them.</p><button class="action-btn" onclick="showTab('overview')">← Back to dashboard</button></div>`,
 patterns:`<div class="tab-panel"><div class="eyebrow">WEAKNESS DETECTION</div><h2>Find the habits behind your losses.</h2><p class="muted">Once engine analysis is connected, group errors by tactical motif (hanging pieces, forks, pins, back-rank issues), phase, move number and evaluation swing. Then prioritise repeated patterns rather than one-off blunders.</p></div>`,
 repertoire:`<div class="tab-panel"><div class="eyebrow">OPENING LAB · PUBLIC DATA</div><h2>Explore opening lines.</h2><p class="muted">Query Lichess's public opening explorer using a FEN position. Select a line from the sample starting position below, or enter a FEN to explore a position from your own game.</p><div class="input-row"><input id="fenInput" value="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"><button class="primary" onclick="lookupOpening()">Explore position</button></div><div id="openingResults"><p class="muted">Opening explorer results will appear here.</p></div></div>`,
 trainer:`<div class="tab-panel"><div class="eyebrow">PERSONALISED REPETITION</div><h2>Turn your mistakes into strengths.</h2><p class="muted">A reliable trainer needs engine-verified positions and best-move answers. Those are not generated until Stockfish is connected. Once enabled, save a mistake position, hide the solution, solve it, then repeat it on a spaced schedule.</p><button class="action-btn" disabled>Start mistake repetitions · requires Stockfish</button></div>`
 };
 $("#tabContent").innerHTML=views[tab];
}
document.querySelectorAll(".nav").forEach(n=>n.addEventListener("click",()=>showTab(n.dataset.tab)));
window.lookupOpening=async()=>{
 const out=$("#openingResults"),fen=$("#fenInput").value.trim();out.innerHTML='<p class="muted">Looking up public master-game statistics…</p>';
 try{
  const url=OPENING_API+"?variant=standard&fen="+encodeURIComponent(fen)+"&moves=12";
  const r=await fetch(url);if(!r.ok)throw new Error("Explorer request failed");const d=await r.json();
  const total=d.white+d.draws+d.black;
  out.innerHTML=`<p class="muted">Master-game sample: ${total.toLocaleString()} games · White ${d.white} · Draws ${d.draws} · Black ${d.black}</p>`+
  (d.moves||[]).slice(0,20).map(m=>`<div class="opening-row"><b>${escapeHTML(m.san)}</b><small>${m.white+m.draws+m.black} games · ${m.white} white wins · ${m.draws} draws · ${m.black} black wins</small></div>`).join("")||'<p class="muted">No explorer lines returned for this position.</p>';
 }catch(e){out.innerHTML=`<p class="muted">${escapeHTML(e.message)}. Try again later; the public service may be rate-limited.</p>`;}
};
