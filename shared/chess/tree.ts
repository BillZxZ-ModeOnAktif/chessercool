import { Chess } from 'chess.js';
import { START_FEN } from './fen';

/** Immutable move tree with variations. Node 0 is the root (the starting position). */
export interface TreeNode {
  id: number;
  parent: number | null;
  /** SAN of the move that led here (empty for root). */
  san: string;
  uci: string;
  fen: string;
  children: number[]; // children[0] is the main continuation
  comment?: string;
  nags?: number[];
}

export interface MoveTree {
  nodes: Record<number, TreeNode>;
  nextId: number;
}

export function createTree(fen: string = START_FEN): MoveTree {
  return { nodes: { 0: { id: 0, parent: null, san: '', uci: '', fen, children: [] } }, nextId: 1 };
}

export interface AddResult { tree: MoveTree; id: number; created: boolean }

function withNode(tree: MoveTree, node: TreeNode): MoveTree {
  return { ...tree, nodes: { ...tree.nodes, [node.id]: node } };
}

/** Add a move (SAN or UCI object) as a child of `parentId`; reuses an identical existing child. Throws on illegal moves. */
export function addMove(tree: MoveTree, parentId: number, move: string | { from: string; to: string; promotion?: string }): AddResult {
  const parent = tree.nodes[parentId];
  if (!parent) throw new Error('Unknown parent node');
  const chess = new Chess(parent.fen);
  const m = typeof move === 'string' ? chess.move(move) : chess.move({ from: move.from, to: move.to, promotion: move.promotion });
  const uci = m.from + m.to + (m.promotion ?? '');
  const existing = parent.children.find((c) => tree.nodes[c].uci === uci);
  if (existing !== undefined) return { tree, id: existing, created: false };
  const id = tree.nextId;
  const node: TreeNode = { id, parent: parentId, san: m.san, uci, fen: chess.fen(), children: [] };
  let t: MoveTree = { ...tree, nextId: id + 1 };
  t = withNode(t, node);
  t = withNode(t, { ...parent, children: [...parent.children, id] });
  return { tree: t, id, created: true };
}

/** Add a whole UCI line (e.g. an engine PV) below `parentId`. Returns the id of the last node. */
export function addLine(tree: MoveTree, parentId: number, uciMoves: string[]): { tree: MoveTree; ids: number[] } {
  let t = tree;
  let cur = parentId;
  const ids: number[] = [];
  for (const u of uciMoves) {
    try {
      const r = addMove(t, cur, { from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      t = r.tree; cur = r.id; ids.push(cur);
    } catch {
      break;
    }
  }
  return { tree: t, ids };
}

export function pathTo(tree: MoveTree, id: number): number[] {
  const path: number[] = [];
  let cur: number | null = id;
  while (cur !== null) {
    path.push(cur);
    cur = tree.nodes[cur]?.parent ?? null;
  }
  return path.reverse();
}

/** Ids from `id` following first children to the end of that line. */
export function continuation(tree: MoveTree, id: number): number[] {
  const out: number[] = [];
  let cur = tree.nodes[id];
  while (cur && cur.children.length) {
    out.push(cur.children[0]);
    cur = tree.nodes[cur.children[0]];
  }
  return out;
}

/** The main line from root (first child chain). */
export function mainline(tree: MoveTree): number[] {
  return continuation(tree, 0);
}

export function deleteSubtree(tree: MoveTree, id: number): MoveTree {
  if (id === 0) return createTree(tree.nodes[0].fen);
  const node = tree.nodes[id];
  if (!node || node.parent === null) return tree;
  const nodes = { ...tree.nodes };
  const stack = [id];
  while (stack.length) {
    const n = stack.pop()!;
    stack.push(...nodes[n].children);
    delete nodes[n];
  }
  const parent = nodes[node.parent];
  nodes[node.parent] = { ...parent, children: parent.children.filter((c) => c !== id) };
  return { ...tree, nodes };
}

/** Make the variation containing `id` the main line at every fork above it. */
export function promoteToMain(tree: MoveTree, id: number): MoveTree {
  let t = tree;
  let cur: number | null = id;
  while (cur !== null) {
    const n: TreeNode = t.nodes[cur];
    if (n.parent !== null) {
      const p: TreeNode = t.nodes[n.parent];
      if (p.children[0] !== cur) {
        t = withNode(t, { ...p, children: [cur, ...p.children.filter((c) => c !== cur)] });
      }
    }
    cur = n.parent;
  }
  return t;
}

export function setComment(tree: MoveTree, id: number, comment: string): MoveTree {
  const n = tree.nodes[id];
  return n ? withNode(tree, { ...n, comment: comment || undefined }) : tree;
}

/** True when `id` is on the main line. */
export function isMainline(tree: MoveTree, id: number): boolean {
  let cur = tree.nodes[id];
  while (cur && cur.parent !== null) {
    const p = tree.nodes[cur.parent];
    if (p.children[0] !== cur.id) return false;
    cur = p;
  }
  return true;
}

/** Ply count at node (root = 0). */
export function plyOf(tree: MoveTree, id: number): number {
  return pathTo(tree, id).length - 1;
}
