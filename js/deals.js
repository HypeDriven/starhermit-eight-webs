// Eight Webs — how a round's cards are dealt: winning deals, the share of deals
// that are winning, and shuffle strength. Pure module (browser + Node).
//
// - A winning deal is a deck built by js/construct.js: played to eight webs by
//   real moves, so at least one way to clear every web exists.
// - The winning-deal rate is the share of new deals that are winning; the roll
//   comes from the round's seed, so the same seed is always dealt the same way.
// - Shuffle strength picks, among a dozen shuffles of the seed, the one that
//   opens with the most (easy) or the fewest (hard) playable moves and joined
//   cards; medium keeps the seed's own shuffle.

import { createGame, createStream, listLegalMoves } from './rules.js';
import { constructSteps } from './construct.js';

export const SHUFFLES = ['easy', 'medium', 'hard'];
export const WIN_RATES = [0, 25, 50, 75, 100];
export const DEAL_DEFAULTS = { shuffle: 'medium', winRate: 0, free: false };

const CANDIDATES = 12;
// How kindly hidden cards were chosen while building a winning deck.
const KINDNESS = { easy: 0.96, medium: 0.9, hard: 0.78 };

/** Normalise stored practice deal options. */
export function dealOptions(raw) {
  const o = { ...DEAL_DEFAULTS, ...(raw || {}) };
  if (!SHUFFLES.includes(o.shuffle)) o.shuffle = DEAL_DEFAULTS.shuffle;
  if (!WIN_RATES.includes(o.winRate)) o.winRate = DEAL_DEFAULTS.winRate;
  o.free = !!o.free;
  return o;
}

/** How easy an opening is: playable moves and in-thread joins in the first layout. */
export function openness(key, suits) {
  const g = createGame({ seed: key, suits });
  let joins = 0;
  for (const col of g.cols) {
    for (let i = 1; i < col.length; i++) if (col[i].s === col[i - 1].s && col[i].r === col[i - 1].r - 1) joins += 1;
  }
  return listLegalMoves(g).length * 2 + joins;
}

/** The key the open deck is shuffled by for a seed and strength. */
export function shuffleKey(seed, suits, shuffle) {
  if (shuffle === 'medium') return String(seed);
  let best = String(seed);
  let bestScore = openness(best, suits);
  for (let i = 1; i < CANDIDATES; i++) {
    const key = `${seed}~${i}`;
    const score = openness(key, suits);
    if (shuffle === 'easy' ? score > bestScore : score < bestScore) { best = key; bestScore = score; }
  }
  return best;
}

/** Whether the seed's roll falls inside the winning-deal rate (percent). */
export function rollsWinning(seed, winRate) {
  if (winRate <= 0) return false;
  if (winRate >= 100) return true;
  return createStream(`winroll:${seed}`).next() * 100 < winRate;
}

/**
 * Settle a def's deal: returns the def with `deck` or `deckKey`, `unrestrictedDeal`
 * and `deal` ({ shuffle, winning }) filled in. `winning` is true only when a winning
 * deck was built; a roll that asked for one but found none is dealt open.
 */
export function dealDef(def, raw) {
  const steps = dealSteps(def, raw);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/** dealDef as a generator that yields between deck-building attempts. */
export function* dealSteps(def, raw) {
  const o = dealOptions(raw);
  const out = { ...def, unrestrictedDeal: o.free, deck: null, deckKey: null };
  let winning = false;
  if (rollsWinning(def.seed, o.winRate)) {
    for (let attempt = 0; attempt < 3 && !winning; attempt++) {
      const w = yield* constructSteps(attempt ? `${def.seed}~w${attempt}` : def.seed, def.suits, KINDNESS[o.shuffle]);
      if (w) { out.deck = w.deck; winning = true; }
    }
  }
  if (!winning) out.deckKey = shuffleKey(def.seed, def.suits, o.shuffle);
  out.deal = { shuffle: o.shuffle, winning, free: o.free };
  return out;
}

