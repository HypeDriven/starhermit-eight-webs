// Eight Webs — candidate moves for the deal constructor (js/construct.js).
// Pure module: cards are packed into one integer, rank (4 bits) | suit (2 bits) |
// face-up. `movesOf` lists the legal moves of a position, best first, by the
// same legality as rules.js (a face-up same-thread run onto a card one rank
// higher, or onto an empty column).

import { COLUMN_COUNT, RUN_LENGTH } from './rules.js';

export const rankOf = (x) => x >> 3;
export const suitOf = (x) => (x >> 1) & 3;
export const up = (x) => x & 1;

// Start of the movable run that ends at the column's top.
export function runStart(col) {
  let i = col.length - 1;
  if (i < 0 || !up(col[i])) return col.length;
  while (i > 0 && up(col[i - 1]) && suitOf(col[i - 1]) === suitOf(col[i]) && rankOf(col[i - 1]) === rankOf(col[i]) + 1) i--;
  return i;
}

export function movesOf(n) {
  const out = [];
  for (let from = 0; from < COLUMN_COUNT; from++) {
    const col = n.cols[from];
    const first = runStart(col);
    for (let idx = first; idx < col.length; idx++) {
      const head = col[idx];
      let usedEmpty = false;
      for (let to = 0; to < COLUMN_COUNT; to++) {
        if (to === from) continue;
        const dest = n.cols[to];
        let score;
        if (!dest.length) {
          if (usedEmpty || idx === 0) continue; // one empty column is as good as another
          usedEmpty = true;
          score = 2;
        } else {
          const top = dest[dest.length - 1];
          if (rankOf(top) !== rankOf(head) + 1) continue;
          score = suitOf(top) === suitOf(head) ? 60 : 8;
          const len = col.length - idx;
          if (suitOf(top) === suitOf(head)) {
            // Joined run length at the destination.
            let joined = len;
            for (let i = dest.length - 1; i >= 0 && up(dest[i]) && suitOf(dest[i]) === suitOf(head); i--) {
              if (i < dest.length - 1 && rankOf(dest[i]) !== rankOf(dest[i + 1]) + 1) break;
              joined++;
            }
            if (joined >= RUN_LENGTH) score += 1000;
            score += joined;
          }
        }
        if (idx > 0 && !up(col[idx - 1])) score += 120; // turns a card face up
        if (idx === 0) score += 40;                     // empties the column
        // Breaking an in-suit run is rarely good.
        if (idx > 0 && up(col[idx - 1]) && suitOf(col[idx - 1]) === suitOf(head) && rankOf(col[idx - 1]) === rankOf(head) + 1) score -= 70;
        out.push({ from, idx, to, score });
      }
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

