# Website version (Vercel)

The same app (board, Stockfish analysis, MultiPV lines, threats, Train vs engine, Game review, PGN/FEN, screenshot recognition, learned piece styles, history, Live capture of an *analysis* page) also runs as a website. Nothing is sent to a server: Stockfish 19 (lite NNUE, single thread, ~1.8 MB WebAssembly) runs in a Web Worker inside your browser, and the board recognition runs in a second worker.

## Deploy
`vercel.json` is included: install `npm ci --ignore-scripts`, build `npm run build:web`, output `dist-web`. Import the GitHub repository in Vercel (Framework preset: *Other*; the settings come from `vercel.json`) and every push to `main` deploys. Local check: `npm run build:web && npm run preview:web`.

## Differences from the Windows app
| | Windows app | Website |
|---|---|---|
| Engine | Stockfish 19 full NNUE, several threads | Stockfish 19 lite, 1 thread (weaker and slower; fine for analysis and training) |
| Data | `%APPDATA%\Chess Vision AI` | this browser's local storage (not shared between devices; clearing site data deletes it) |
| Screenshot | file / paste | file picker (on a phone: take a photo), paste (Ctrl+V) |
| Live capture | window picker | the browser's own "share a tab/window" picker |
| Updates | in-app updater | always the newest deployed version |
| Custom engine, log folder | yes | no |

## Fair play in the browser
Live capture follows the same rule as the desktop app: only analysis boards, game reviews and study pages. The check uses the title of the shared tab/window. **Some browsers do not reveal the title of a shared tab**; then the page cannot be verified and live capture is refused with an explanation (it is never allowed "just in case"). Whole displays are refused. Uploading or pasting a screenshot of a position always works. The tool is for analysis and training, not for use during a game in progress.

## Status
Verified in headless Chrome against the built site: the real Stockfish WASM starts and returns a best move; a screenshot upload is recognised; the share button, the whole-display refusal and the phone-width layout work. **Not verified:** a real Vercel deployment, a real tab-share on a normal desktop browser (title visibility differs per browser), Safari/Firefox, and a physical phone.
