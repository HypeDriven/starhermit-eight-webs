// Eight Webs — winning deals by construction.
// A greedy player plays the round while each hidden card's identity is chosen at
// the moment it is first revealed (a flip or a stock deal), mostly favouring the
// card that helps. The deck that results was played to eight webs by real
// moves, so it is winning by construction; tests replay the recorded commands
// through rules.js. Pure module (no DOM, no I/O) and deterministic per seed.

import { COLUMN_COUNT, RUN_LENGTH, WEB_COUNT, STOCK_PACKETS, createStream, threadCopies } from './rules.js';
import { movesOf, rankOf, suitOf, up } from './planner.js';

const MIN_SCORE = 40;
const HIDDEN = 0; // packed value of a face-down card whose identity is not chosen yet
const packUp = (r, s) => (r << 3) | (s << 1) | 1;
const initialSlot = (c, i) => (c < 4 ? c * 6 : 24 + (c - 4) * 5) + i;
const stockSlot = (k, c) => 54 + COLUMN_COUNT * k + c;

function attempt(seed, suits, kind, tag) {
  const rnd = createStream(`win:${seed}:${suits}:${tag}`);
  const left = []; // remaining cards by suit*13 + rank-1
  for (let s = 0; s < suits; s++) for (let r = 1; r <= 13; r++) left[s * 13 + r - 1] = threadCopies(suits, s);
  let remaining = 104;
  const deck = new Array(104).fill(null);
  const take = (s, r) => { left[s * 13 + r - 1] -= 1; remaining -= 1; return packUp(r, s); };
  const anyCard = () => {
    let n = rnd.int(0, remaining - 1);
    for (let i = 0; i < left.length; i++) {
      if (n < left[i]) return take(Math.floor(i / 13), (i % 13) + 1);
      n -= left[i];
    }
    return HIDDEN;
  };
  const has = (s, r) => r >= 1 && r <= 13 && s >= 0 && s < suits && left[s * 13 + r - 1] > 0;

  const cols = [];
  for (let c = 0; c < COLUMN_COUNT; c++) {
    const n = c < 4 ? 6 : 5;
    const col = new Array(n - 1).fill(HIDDEN);
    col.push(anyCard());
    cols.push(col);
  }
  // Slots of the face-up opening cards are recorded now; hidden ones when revealed.
  for (let c = 0; c < COLUMN_COUNT; c++) deck[initialSlot(c, cols[c].length - 1)] = cols[c][cols[c].length - 1];
  const stock = Array.from({ length: STOCK_PACKETS }, () => new Array(COLUMN_COUNT).fill(HIDDEN));
  const node = { cols, stock, webs: 0 };

  // The identity for a card that has just become the top of column c.
  const chooseTop = (c) => {
    const tops = [];
    for (let d = 0; d < COLUMN_COUNT; d++) {
      if (d === c) continue;
      const col = cols[d];
      if (col.length && up(col[col.length - 1])) tops.push(col[col.length - 1]);
    }
    if (rnd.next() < kind) {
      const wants = [];
      for (const t of tops) {
        // Lands on t as an in-suit build, or t's run extends onto it.
        if (has(suitOf(t), rankOf(t) - 1)) wants.push([suitOf(t), rankOf(t) - 1]);
        if (has(suitOf(t), rankOf(t) + 1)) wants.push([suitOf(t), rankOf(t) + 1]);
      }
      if (wants.length) {
        const [s, r] = rnd.pick(wants);
        return take(s, r);
      }
    }
    return anyCard();
  };
  // The identity for the card dealt onto column c's top.
  const chooseDealt = (c) => {
    const col = cols[c];
    const top = col.length && up(col[col.length - 1]) ? col[col.length - 1] : 0;
    if (top && rnd.next() < kind && has(suitOf(top), rankOf(top) - 1)) return take(suitOf(top), rankOf(top) - 1);
    return anyCard();
  };

  const expose = (c) => {
    const col = cols[c];
    if (col.length && col[col.length - 1] === HIDDEN) {
      const card = chooseTop(c);
      col[col.length - 1] = card;
      deck[initialSlot(c, col.length - 1)] = card;
    }
  };
  const collect = (c) => {
    for (;;) {
      const col = cols[c];
      if (col.length < RUN_LENGTH) return;
      const start = col.length - RUN_LENGTH;
      const base = col[start];
      if (!up(base) || rankOf(base) !== 13) return;
      for (let i = 1; i < RUN_LENGTH; i++) {
        const x = col[start + i];
        if (!up(x) || suitOf(x) !== suitOf(base) || rankOf(x) !== 13 - i) return;
      }
      col.length = start;
      node.webs += 1;
      expose(c);
    }
  };
  const keyOf = () => stock.length + ':' + cols.map((col) => col.join(',')).join('/');

  const seen = new Set([keyOf()]);
  const commands = [];
  let revisits = 0;
  for (let step = 0; step < 1500 && node.webs < WEB_COUNT; step++) {
    let acted = false;
    for (const m of movesOf(node)) {
      // Sorted by score: past the threshold the moves only shuffle cards about, unless a
      // column stands empty and the stock cannot be dealt until something fills it.
      if (m.score < (stock.length && cols.some((col) => !col.length) ? 0 : MIN_SCORE)) break;
      // Try the move on a trial copy of the columns' tails: cheap legality is already known,
      // so only the repeat check needs the resulting key.
      const from = cols[m.from];
      const moving = from.slice(m.idx);
      const savedFrom = from.length, savedTo = cols[m.to].length;
      from.length = m.idx;
      for (const x of moving) cols[m.to].push(x);
      const hiddenTop = from.length && from[from.length - 1] === HIDDEN;
      const k = hiddenTop ? null : keyOf();
      if (k !== null && seen.has(k)) {
        // undo the trial
        cols[m.to].length = savedTo;
        for (const x of moving) from.push(x);
        from.length = savedFrom;
        revisits += 1;
        continue;
      }
      expose(m.from);
      collect(m.to);
      seen.add(keyOf());
      commands.push({ type: 'move', from: m.from, idx: m.idx, to: m.to });
      acted = true;
      break;
    }
    if (acted) continue;
    if (!stock.length || !cols.every((col) => col.length > 0)) return null;
    const packet = stock.shift();
    const k = STOCK_PACKETS - stock.length - 1;
    for (let c = 0; c < COLUMN_COUNT; c++) {
      const card = chooseDealt(c);
      packet[c] = card;
      deck[stockSlot(k, c)] = card;
      cols[c].push(card);
    }
    for (let c = 0; c < COLUMN_COUNT; c++) collect(c);
    commands.push({ type: 'deal' });
    seen.add(keyOf());
  }
  if (node.webs < WEB_COUNT || deck.some((x) => x === null || x === HIDDEN)) return null;
  return { deck: deck.map((x) => ({ r: rankOf(x), s: suitOf(x) })), commands, revisits };
}

const cache = new Map();

/**
 * A winning deal for a seed: { deck: [{r, s}…104 in dealLayout order], commands, tries }
 * or null when no attempt cleared eight webs (the caller then keeps an open deal).
 * `kind` is how often a revealed card is the helpful one (0..1).
 */
export function constructWinning(seed, suits, kind = 0.9, tries = 600) {
  const steps = constructSteps(seed, suits, kind, tries);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/** The same search as a generator that yields after each attempt, so a client can spread it over frames. */
export function* constructSteps(seed, suits, kind = 0.9, tries = 600) {
  const id = `${seed}|${suits}|${kind}`;
  if (cache.has(id)) return cache.get(id);
  let out = null;
  for (let t = 0; t < tries && !out; t++) {
    const r = attempt(seed, suits, kind, t);
    if (r) out = { ...r, tries: t + 1 };
    else yield t;
  }
  cache.set(id, out);
  return out;
}
