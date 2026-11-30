/**
 * Chess Vision AI is an analysis and training tool. It must not help with games that are in progress.
 * Live capture therefore needs (1) an explicit user attestation and (2) a window that looks like an analysis,
 * review or study page. Titles that look like live play are refused.
 *
 * This is a best-effort safeguard based on window titles — it cannot see inside a page — which is why the
 * attestation is also required and the limits are documented (docs/FAIR-PLAY.md).
 */

const ANALYSIS_HINTS = [/\banalysis\b/i, /\banalyze\b/i, /\banalyse\b/i, /\breview\b/i, /\bgame report\b/i, /\bexplorer\b/i, /\bopenings?\b/i, /\bpuzzles?\b/i, /\blessons?\b/i, /\bstudy\b/i, /\banalysis board\b/i, /\bPGN\b/i];
const LIVE_HINTS = [/\bplay\b/i, /\blive\b/i, /\bvs\.?\b/i, /\bversus\b/i, /\bgame in progress\b/i, /\bnew game\b/i, /\bchess\.com\/(?:play|game\/live|live)\b/i, /\bonline chess\b/i, /\bblitz\b/i, /\brapid\b/i, /\bbullet\b/i, /\bdaily chess\b/i, /\byour turn\b/i];

export type GuardResult = { allowed: true } | { allowed: false; reason: string };

export function checkCaptureSource(windowTitle: string, attested: boolean): GuardResult {
  if (!attested) {
    return { allowed: false, reason: 'Please confirm that this is an analysis board or a finished game, not a game in progress.' };
  }
  const title = (windowTitle ?? '').trim();
  if (!title) return { allowed: false, reason: 'This window has no title, so it cannot be checked as an analysis page.' };
  const analysis = ANALYSIS_HINTS.some((r) => r.test(title));
  const live = LIVE_HINTS.some((r) => r.test(title));
  if (live && !analysis) {
    return { allowed: false, reason: 'This window looks like a game being played. Live capture is limited to analysis boards, game reviews and study pages.' };
  }
  if (!analysis) {
    return { allowed: false, reason: 'Open the analysis board (chess.com/analysis) or a game review in that window and try again. Live capture only works on pages whose title mentions analysis or review.' };
  }
  return { allowed: true };
}
