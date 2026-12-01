import { describe, expect, it } from 'vitest';
import { CaptureError, browserName, checkFrameSize, fixHint, frameLooksBlank, isBrowserTitle, mentionsChessCom, pageTitle, parseCaptureError, parseSourceId, type CaptureErrorCode } from '../shared/capture';
import { checkCaptureSource } from '../shared/captureGuard';

describe('parseSourceId', () => {
  it('accepts window and screen ids and rejects anything else', () => {
    expect(parseSourceId('window:131384:0')).toEqual({ kind: 'window', native: '131384:0' });
    expect(parseSourceId('screen:1:0')).toEqual({ kind: 'screen', native: '1:0' });
    for (const bad of ['', 'window', 'window:abc:0', 'window:1:0; rm -rf /', 'file:1:0', 'window:1', 'window:1:0:2', ' window:1:0', 'window:' + '9'.repeat(30) + ':0']) {
      expect(parseSourceId(bad), bad).toBeNull();
    }
  });
});

describe('capture errors', () => {
  it('round-trips through Electron\'s IPC error wrapper', () => {
    const wrapped = new Error(`Error invoking remote method 'capture:grab': ${new CaptureError('gone', 'The window no longer exists.').name}: ${new CaptureError('gone', 'The window no longer exists.').message}`);
    expect(parseCaptureError(wrapped)).toEqual({ code: 'gone', message: 'The window no longer exists.' });
  });
  it('maps unknown errors to "failed" without losing the message', () => {
    expect(parseCaptureError(new Error('boom'))).toEqual({ code: 'failed', message: 'boom' });
    expect(parseCaptureError('plain string')).toEqual({ code: 'failed', message: 'plain string' });
  });
  it('strips the old Electron prefix for legacy messages', () => {
    const r = parseCaptureError(new Error("Error invoking remote method 'capture:grab': Error: Choose a specific browser window"));
    expect(r.code).toBe('failed');
    expect(r.message).toBe('Choose a specific browser window');
  });
  it('has a non-empty fix hint for every code', () => {
    const codes: CaptureErrorCode[] = ['invalid', 'screen', 'gone', 'minimized', 'blank', 'guard', 'permission', 'failed'];
    for (const c of codes) expect(fixHint(c).length).toBeGreaterThan(20);
  });
});

describe('browser window titles', () => {
  const chrome = 'Analysis Board - Chess.com - Google Chrome';
  it('recognises common browsers and not other apps', () => {
    expect(isBrowserTitle(chrome)).toBe(true);
    expect(isBrowserTitle('Game Review - Chess.com - Google Chrome - Person 1')).toBe(true); // multi-profile Chrome
    expect(isBrowserTitle('Analysis - Chess.com – Microsoft Edge')).toBe(true);
    expect(isBrowserTitle('Analysis - Chess.com — Mozilla Firefox')).toBe(true);
    expect(isBrowserTitle('Notepad')).toBe(false);
    expect(isBrowserTitle('Chess Vision AI')).toBe(false);
  });
  it('names the browser and extracts the page title', () => {
    expect(browserName(chrome)).toBe('Google Chrome');
    expect(browserName('Notepad')).toBeNull();
    expect(pageTitle(chrome)).toBe('Analysis Board - Chess.com');
    expect(pageTitle('Game Review - Chess.com - Google Chrome - Person 1')).toBe('Game Review - Chess.com');
    expect(browserName('Game Review - Chess.com - Google Chrome - Person 1')).toBe('Google Chrome');
  });
  it('detects chess.com mentions', () => {
    expect(mentionsChessCom(chrome)).toBe(true);
    expect(mentionsChessCom('lichess.org - Google Chrome')).toBe(false);
  });
});

describe('frame validation', () => {
  it('rejects tiny and empty frames', () => {
    expect(checkFrameSize(0, 0).ok).toBe(false);
    expect(checkFrameSize(NaN, 500).ok).toBe(false);
    expect(checkFrameSize(150, 900).ok).toBe(false);
    expect(checkFrameSize(1280, 720)).toEqual({ ok: true, detail: '1280×720px' });
  });
  it('flags flat frames as blank and textured frames as not blank', () => {
    const w = 64, h = 64;
    const black = new Uint8ClampedArray(w * h * 4);
    const flat = new Uint8ClampedArray(w * h * 4).fill(128);
    const textured = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = (i % 2) * 255; textured.set([v, v, v, 255], i * 4); }
    expect(frameLooksBlank(black, w, h)).toBe(true);
    expect(frameLooksBlank(flat, w, h)).toBe(true);
    expect(frameLooksBlank(textured, w, h)).toBe(false);
    expect(frameLooksBlank(new Uint8ClampedArray(10), w, h)).toBe(true); // buffer shorter than the claimed size
  });
});

describe('fair-play guard on realistic window titles', () => {
  it('requires attestation', () => {
    expect(checkCaptureSource('Analysis Board - Chess.com - Google Chrome', false).allowed).toBe(false);
  });
  it('allows analysis and review pages', () => {
    for (const t of ['Analysis Board - Chess.com - Google Chrome', 'Game Review - Chess.com - Google Chrome', 'Chess Analysis - Chess.com - Microsoft Edge']) {
      expect(checkCaptureSource(t, true).allowed, t).toBe(true);
    }
  });
  it('refuses windows that are not analysis pages and empty titles', () => {
    expect(checkCaptureSource('', true).allowed).toBe(false);
    expect(checkCaptureSource('Notepad', true).allowed).toBe(false);
    expect(checkCaptureSource('Chess.com - Google Chrome', true).allowed).toBe(false);
  });
});
