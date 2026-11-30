import { describe, expect, it } from 'vitest';
import { START_FEN, buildFen, placementFromFen, placementToFen, plausibleCastling, rotate180, squareIndex, squareName, validateFen } from '../shared/chess/fen';
import { exportPgn, mainlineSans, parsePgn, splitGames } from '../shared/chess/pgn';
import { addLine, addMove, createTree, deleteSubtree, isMainline, mainline, pathTo, promoteToMain } from '../shared/chess/tree';
import { PositionSynchronizer, diffPlacements, findMoveSequence } from '../shared/chess/sync';
import { applyUci, checkSquare, formatPv, hangingPieces, legalDests, materialInfo, nullMoveFen, pvToSteps, tagMove } from '../shared/chess/position';

describe('FEN validation', () => {
  it('accepts the start position and a 4-field FEN', () => {
    expect(validateFen(START_FEN).ok).toBe(true);
    const four = validateFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
    expect(four.ok).toBe(true);
    expect(four.fen).toBe(START_FEN);
  });

  const bad: Array<[string, string, RegExp]> = [
    ['empty', '', /empty/i],
    ['garbage', 'hello world', /fields|placement/i],
    ['7 ranks', 'rnbqkbnr/pppppppp/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', /8 ranks/],
    ['rank too long', 'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', /Invalid FEN character|files/],
    ['no black king', 'rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1', /exactly one king/],
    ['two white kings', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNK w - - 0 1', /exactly one king/],
    ['pawn on 8th', 'P3k3/8/8/8/8/8/8/4K3 w - - 0 1', /first or eighth rank/],
    ['9 pawns', 'rnbqkbnr/pppppppp/8/8/8/P7/PPPPPPPP/RNBQKBNR w - - 0 1', /more than 8 pawns|more promoted/],
    ['too many queens', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/QQQQKQQQ w - - 0 1', /promoted|more than 16/],
    ['adjacent kings', '8/8/8/3kK3/8/8/8/8 w - - 0 1', /next to each other/],
    ['bad turn', '4k3/8/8/8/8/8/8/4K3 x - - 0 1', /Side to move/],
    ['castling without rook', '4k3/8/8/8/8/8/8/4K3 w K - 0 1', /Castling right/],
    ['side not to move in check', '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1', /in check but it is not/],
    ['bad en passant', '4k3/8/8/8/8/8/8/4K3 w - e6 0 1', /En-passant/],
    ['bad counters', '4k3/8/8/8/8/8/8/4K3 w - - x 1', /counters/],
  ];
  for (const [name, fen, re] of bad) {
    it(`rejects: ${name}`, () => {
      const v = validateFen(fen);
      expect(v.ok).toBe(false);
      expect(v.issues.map((i) => i.message).join(' | ')).toMatch(re);
    });
  }

  it('accepts a valid en-passant square and a position with promotions', () => {
    expect(validateFen('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3').ok).toBe(true);
    expect(validateFen('4k3/8/8/8/8/8/PPPPPPPP/QQK5 w - - 0 1').ok).toBe(false); // 8 pawns + 2 extra queens
    expect(validateFen('4k3/8/8/8/8/8/PPPPPP2/QQK5 w - - 0 1').ok).toBe(true);
  });

  it('round-trips placement and squares', () => {
    const pl = placementFromFen(START_FEN);
    expect(placementToFen(pl)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
    expect(placementToFen(rotate180(rotate180(pl)))).toBe(placementToFen(pl));
    expect(squareName(0)).toBe('a8'); expect(squareName(63)).toBe('h1'); expect(squareIndex('e4')).toBe(36);
    expect(plausibleCastling(pl)).toBe('KQkq');
    expect(buildFen(pl, { turn: 'b', castling: 'Kq' })).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b Kq - 0 1');
  });
});

describe('PGN', () => {
  const GAME = `[Event "Test"]
[Site "?"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 {King's pawn} e5 (1... c5 2. Nf3 (2. c3) 2... d6) 2. Nf3 $1 Nc6 3. Bb5 a6 4. Ba4 Nf6 1-0
`;

  it('parses headers, comments, NAGs and nested variations', () => {
    const r = parsePgn(GAME);
    expect(r.errors).toEqual([]);
    expect(r.games.length).toBe(1);
    const g = r.games[0];
    expect(g.headers.White).toBe('Alice');
    expect(g.result).toBe('1-0');
    expect(mainlineSans(g)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']);
    const e4 = g.tree.nodes[g.tree.nodes[0].children[0]];
    expect(e4.comment).toBe("King's pawn");
    // Black's first move has two alternatives: e5 (main) and c5 (variation), with a nested 2.c3 alternative.
    expect(e4.children.length).toBe(2);
    const c5 = g.tree.nodes[e4.children[1]];
    expect(c5.san).toBe('c5');
    expect(g.tree.nodes[c5.children[0]].san).toBe('Nf3');
    // 2.c3 is an alternative to 2.Nf3, so both are children of c5; 2...d6 follows 2.Nf3.
    expect(c5.children.map((c) => g.tree.nodes[c].san)).toEqual(['Nf3', 'c3']);
    expect(g.tree.nodes[g.tree.nodes[c5.children[0]].children[0]].san).toBe('d6');
  });

  it('splits and parses multi-game files, reporting only the broken game', () => {
    const text = `${GAME}\n[Event "Broken"]\n[Result "*"]\n\n1. e4 e5 2. Ke3 *\n\n[Event "Third"]\n[Result "1/2-1/2"]\n\n1. d4 d5 1/2-1/2\n`;
    expect(splitGames(text).length).toBe(3);
    const r = parsePgn(text);
    expect(r.games.length).toBe(2);
    expect(r.errors.length).toBe(1);
    expect(r.errors[0].index).toBe(1);
    expect(r.errors[0].message).toMatch(/Ke3/);
  });

  it('never throws on corrupted input', () => {
    for (const junk of ['', 'garbage', '1. e4 e5 {unterminated', '1. e4 ) e5', '[Event "x"]\n\n1. Qh9', '\u0000\u0001', '1. e4 e5 (', 'x'.repeat(5000)]) {
      expect(() => parsePgn(junk)).not.toThrow();
    }
    const r = parsePgn('1. e4 e5 {unterminated');
    expect(r.games.length).toBe(0);
    expect(r.errors.length).toBe(1);
  });

  it('honours SetUp/FEN headers and rejects invalid ones', () => {
    const ok = parsePgn('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n\n1. e4 Kd7 *');
    expect(ok.errors).toEqual([]);
    expect(mainlineSans(ok.games[0])).toEqual(['e4', 'Kd7']);
    const bad = parsePgn('[SetUp "1"]\n[FEN "nonsense"]\n\n1. e4 *');
    expect(bad.games.length).toBe(0);
    expect(bad.errors[0].message).toMatch(/FEN/);
  });

  it('exports PGN that parses back to the same tree', () => {
    const g = parsePgn(GAME).games[0];
    const out = exportPgn(g.tree, g.headers, g.result);
    const again = parsePgn(out);
    expect(again.errors).toEqual([]);
    expect(mainlineSans(again.games[0])).toEqual(mainlineSans(g));
    expect(Object.keys(again.games[0].tree.nodes).length).toBe(Object.keys(g.tree.nodes).length);
  });
});

describe('move tree / variations', () => {
  it('adds moves, reuses identical children and tracks variations', () => {
    let t = createTree();
    let r = addMove(t, 0, 'e4'); t = r.tree; const e4 = r.id;
    r = addMove(t, e4, 'e5'); t = r.tree; const e5 = r.id;
    r = addMove(t, e4, 'c5'); t = r.tree; const c5 = r.id;
    const again = addMove(t, e4, 'e5');
    expect(again.created).toBe(false);
    expect(again.id).toBe(e5);
    expect(isMainline(t, e5)).toBe(true);
    expect(isMainline(t, c5)).toBe(false);
    t = promoteToMain(t, c5);
    expect(isMainline(t, c5)).toBe(true);
    expect(t.nodes[t.nodes[0].children[0]].children[0]).toBe(c5);
    expect(pathTo(t, c5)).toEqual([0, e4, c5]);
    t = deleteSubtree(t, c5);
    expect(t.nodes[c5]).toBeUndefined();
    expect(t.nodes[e4].children).toEqual([e5]);
  });

  it('refuses illegal moves and adds engine lines', () => {
    const t = createTree();
    expect(() => addMove(t, 0, 'e5')).toThrow();
    const { tree, ids } = addLine(t, 0, ['e2e4', 'e7e5', 'g1f3', 'zzzz', 'b8c6']);
    expect(ids.length).toBe(3);
    expect(mainline(tree).map((i) => tree.nodes[i].san)).toEqual(['e4', 'e5', 'Nf3']);
  });
});

describe('position helpers', () => {
  it('computes legal destinations for the board', () => {
    const d = legalDests(START_FEN);
    expect(d.get('e2')).toEqual(expect.arrayContaining(['e3', 'e4']));
    expect(d.get('g1')).toEqual(expect.arrayContaining(['f3', 'h3']));
    expect(d.has('e1')).toBe(false);
  });

  it('converts engine PVs to SAN with move numbers', () => {
    expect(formatPv(START_FEN, ['e2e4', 'e7e5', 'g1f3'])).toBe('1. e4 e5 2. Nf3');
    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(formatPv(afterE4, ['e7e5', 'g1f3'])).toBe('1... e5 2. Nf3');
    expect(pvToSteps(START_FEN, ['e2e4', 'e2e4']).length).toBe(1); // second move is illegal → stop
  });

  it('applies UCI moves including promotion, castling and mate detection', () => {
    expect(applyUci('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q')?.promotion).toBe('q');
    expect(applyUci(START_FEN, 'e2e5')).toBeNull();
    expect(applyUci('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1')?.san).toBe('O-O');
    const mate = applyUci('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1a8');
    expect(mate?.isMate).toBe(true);
    expect(tagMove('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1a8')).toContain('checkmate');
  });

  it('counts material and captured pieces', () => {
    expect(materialInfo(START_FEN).balance).toBe(0);
    const m = materialInfo('rnbqkb1r/pppppppp/5n2/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 2 2');
    expect(m.balance).toBe(0);
    const up = materialInfo('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQK2R w KQkq - 0 1');
    expect(up.balance).toBe(-6);
    expect(up.capturedByBlack.sort()).toEqual(['b', 'n']);
    expect(materialInfo('4k3/8/8/8/8/8/PPPPPP2/QQK5 w - - 0 1').capturedByWhite.sort()).toEqual(['b', 'b', 'n', 'n', 'p', 'p', 'p', 'p', 'p', 'p', 'p', 'p', 'q', 'r', 'r'].sort());
  });

  it('finds the checked king and hanging pieces', () => {
    expect(checkSquare('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')).toBe('e1');
    expect(checkSquare(START_FEN)).toBeNull();
    // Black queen on d5 attacked by the white pawn on e4 and defended by the c6 pawn → "attacked by lesser piece".
    const h = hangingPieces('4k3/8/2p5/3q4/4P3/8/8/4K3 b - - 0 1');
    expect(h.some((x) => x.square === 'd5' && x.reason === 'attacked by lesser piece')).toBe(true);
    const h2 = hangingPieces('4k3/8/8/3n4/8/8/3R4/4K3 b - - 0 1');
    expect(h2.some((x) => x.square === 'd5' && x.reason === 'undefended')).toBe(true);
  });

  it('builds a null-move position for threat analysis, unless in check', () => {
    const f = nullMoveFen(START_FEN)!;
    expect(f.split(' ')[1]).toBe('b');
    expect(nullMoveFen('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')).toBeNull();
  });
});

describe('position synchronisation', () => {
  it('detects one move, two moves, navigation back, and a brand-new setup', () => {
    const sync = new PositionSynchronizer();
    const pl = (fen: string) => placementFromFen(fen);
    const fb = { turn: 'w' as const, castling: 'KQkq' };

    const first = sync.ingest(pl(START_FEN), fb);
    expect(first.kind).toBe('setup');
    expect(sync.ingest(pl(START_FEN), fb).kind).toBe('unchanged');

    const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const m1 = sync.ingest(pl(afterE4), fb);
    expect(m1.kind).toBe('move');
    if (m1.kind === 'move') {
      expect(m1.moves.map((m) => m.san)).toEqual(['e4']);
      expect(m1.changed.map((c) => c.square).sort()).toEqual(['e2', 'e4']);
      expect(m1.fen.split(' ')[1]).toBe('b');
    }

    const afterTwo = placementToFen(pl('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2'));
    const m2 = sync.ingest(pl(afterTwo + ' b KQkq - 1 2'), fb);
    expect(m2.kind).toBe('move');
    if (m2.kind === 'move') expect(m2.moves.map((m) => m.san)).toEqual(['e5', 'Nf3']);

    const back = sync.ingest(pl(START_FEN), fb);
    expect(back.kind).toBe('navigated');

    const other = sync.ingest(pl('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'), { turn: 'b', castling: '-' });
    expect(other.kind).toBe('setup');
    if (other.kind === 'setup') expect(other.fen.split(' ')[1]).toBe('b');
  });

  it('does not report unchanged boards as new work (duplicate-calculation guard)', () => {
    const sync = new PositionSynchronizer();
    sync.reset(START_FEN);
    let calls = 0;
    for (let i = 0; i < 10; i++) if (sync.ingest(placementFromFen(START_FEN), { turn: 'w', castling: 'KQkq' }).kind !== 'unchanged') calls++;
    expect(calls).toBe(0);
  });

  it('diffs placements and finds move sequences', () => {
    const a = placementFromFen(START_FEN);
    const b = placementFromFen('rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1');
    expect(diffPlacements(a, b).map((c) => c.square).sort()).toEqual(['f3', 'g1']);
    expect(findMoveSequence(START_FEN, placementToFen(b), 1)?.[0].uci).toBe('g1f3');
    expect(findMoveSequence(START_FEN, '8/8/8/8/8/8/8/8', 2)).toBeNull();
  });
});
