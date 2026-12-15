# Endgame — Chess Improvement Lab

A small static website starter for GitHub Pages. It imports public Chess.com game archives, summarises results/opening headers, and queries the Lichess opening explorer. It is deliberately honest about what is not yet implemented: Stockfish-powered move labels, mistake-derived puzzles, motif classification, spaced repetition and the AI coach need additional integration.

## Run locally

You can open `index.html` directly for basic use, but a local web server is more reliable:

```bash
python -m http.server 8000
```

Open http://localhost:8000.

## Publish on GitHub Pages

1. Create a new GitHub repository (Public is easiest for Pages).
2. Upload `index.html`, `styles.css`, `app.js`, and `README.md` to the repository root.
3. In the repository, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Choose `main` and `/ (root)`, then Save.
6. Wait for the Pages URL to appear in Settings → Pages.

No build step or npm install is required.

## What works now

- Imports up to 500 games from the 12 most recent public Chess.com archive months through Chess.com's public Published-Data API.
- Shows basic win/draw/loss totals, color split, recent results, PGN opening headers and a game list.
- Displays raw PGN for an individual game.
- Queries Lichess's public opening explorer for a FEN and displays master-game statistics and candidate moves.
- Responsive dark dashboard; no account password or Chess.com login is requested.

## Important limits / what remains

- **Chess.com access:** this uses the official public archive endpoints, not scraping. It only returns games that the player has made publicly available. Chess.com can rate-limit or change its API. Browser CORS/network availability may vary.
- **Stockfish:** not bundled. You must add a Stockfish WebAssembly build and a UCI worker. Do not claim to use “Stockfish 19” unless you have obtained a real, verifiable Stockfish 19 release/build. Use the official Stockfish site/repository for releases and follow its GPL license and distribution requirements.
- **Move labels:** Chess.com-style labels (Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Miss) require a defined classification algorithm. The current app does not label moves. Exact parity with Chess.com is not guaranteed because its proprietary evaluation/classification rules may differ.
- **Puzzles:** need a saved FEN, side to move, best line, acceptable alternatives and a verified tactical goal from engine analysis. A raw evaluation drop alone does not guarantee a good puzzle.
- **Opening weakness:** current report is only a rough win-rate-by-PGN-opening-header summary. It is not statistically robust and does not yet identify specific variation/position trouble. Require minimum sample sizes and compare performance by color/time control.
- **Opening repertoire:** Lichess Explorer is queried live for a position; this is not yet a bundled giant repertoire database. Follow Lichess API terms/rate limits. Do not scrape it aggressively. For a downloadable public opening dataset, inspect the Lichess opening database and its license/attribution requirements before bundling it.
- **AI chatbot:** not connected. Do not put a DeepSeek (or other provider) secret API key in `app.js` or any GitHub Pages file. All browser JavaScript is public. Use a small backend/serverless proxy (Cloudflare Worker, Netlify Function, or similar) that stores the key as a server-side secret, rate-limits requests, and forwards only the user's prompt/position. A frontend-only free API integration is not safely possible if it requires a secret key.
- **Security/privacy:** imported PGNs stay in the browser in this starter. Do not upload a user's game archive or personal data to an AI service without clear consent.

## Add Stockfish (recommended approach)

1. Download a browser-compatible Stockfish **WASM** build from the official Stockfish project/release source. Check the exact release number and license. A native desktop executable cannot run in a browser.
2. Put the required `.js`, `.wasm` and (if provided) worker/data files in a folder such as `vendor/stockfish/`. Keep all files from the same build together.
3. Read the build's README: Stockfish browser builds differ in worker setup, file names, SIMD/thread requirements and initialization. Some multithreaded builds need cross-origin isolation headers; GitHub Pages may not provide the headers needed, so choose a single-threaded build if necessary.
4. Create `engine.js` to start the worker, send UCI commands (`uci`, `isready`, `position fen ...`, `go depth 16`), parse `info ... score cp/mate ... pv ...` and `bestmove ...`, and terminate/reuse the worker cleanly. The UCI protocol is documented in the Stockfish project.
5. In `app.js`, add an engine adapter that:
   - Loads each PGN with `Chess` (or a maintained chess library).
   - Replays the moves and records the FEN before every move.
   - Evaluates the position before and after the played move, plus the engine's best continuation.
   - Normalises scores to the player's point of view (especially when side-to-move changes).
   - Calculates centipawn loss / mate changes and classifies moves with thresholds you choose.
   - Saves `{fen, playedMove, bestMove, evalBefore, evalAfter, pv, classification}` for each critical moment.
6. Only after the above is verified, enable the Analyse button and increment the analysed-games count. Start at a modest depth; full-game high-depth analysis can be slow in a browser.
7. For accurate Chess.com-like categories, build and test your own documented classifier against annotated positions. Do not copy proprietary Chess.com internals or promise identical labels.

### Minimal UCI message sequence

```text
uci
isready
position fen <FEN>
go depth 16
```

Wait for `uciok`, `readyok`, and then `bestmove`. `info` lines provide evaluations and principal variations. The engine score is usually from the side-to-move perspective; convert consistently before comparing positions.

## Add the AI coach safely

1. Choose a provider and verify its current free-tier, usage limits, terms and data policy.
2. Create a backend endpoint (Worker/Function). Store the provider key in its secret store, never in the GitHub repository.
3. Have the browser send a narrow request: position FEN, desired opening/line, user level and question.
4. Validate input, set request/time limits, rate-limit by IP/user, and avoid sending the entire archive by default.
5. Return the model's answer and display it as coaching, not engine truth. Verify suggested moves with Stockfish.
6. Add a visible disclosure that AI responses can be wrong.

## Suggested implementation order

1. Add Stockfish UCI worker and test on known positions.
2. Add move-by-move evaluation and documented move labels.
3. Save mistake positions and generate verified tactical exercises.
4. Add opening variation parsing and sample-size-aware weakness reports.
5. Add spaced repetition (local storage or a database if syncing is needed).
6. Add AI proxy and line-practice mode; verify all AI moves with the engine.
7. Add board UI (for example, a maintained chessboard component) and accessibility tests.

## Licensing / attribution

Stockfish is GPL-licensed; comply with the exact license for the build you distribute. Check the Lichess opening database/API license and attribution requirements before redistribution. Chess.com public data availability does not automatically grant permission to republish it elsewhere; check its current API terms and respect rate limits.
