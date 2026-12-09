// Deals, redo, daily goals and statistics (node --test): winning deals are
// replayed through the real rules, shuffle strength changes the opening, the
// unrestricted-deal rule and redo keep replays valid, and the daily goals,
// trophy and per-thread statistics are computed from finished rounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand, canDeal, card, COLUMN_COUNT, replay, hashState } from '../js/rules.js';
import {
  practiceDef, dailyForDate, dailyTaskDef, dailyGoals, dailyGoalsMet, monthTrophy, DAILY_TASKS, LESSONS,
} from '../js/content.js';
import { constructWinning } from '../js/construct.js';
import { dealDef, dealOptions, openness, rollsWinning, shuffleKey } from '../js/deals.js';
import { Session } from '../js/session.js';
import { freshProgress, recordStats } from '../js/progress.js';
import { mergeProgress } from '../js/session.js';

const quietPlatform = { saveLocal() {}, loadLocal: () => null, serverOffsetMs: () => 0, recordResult() {} };

test('a winning deal is a full deck that real moves clear to eight webs, for every thread count', () => {
  for (const suits of [1, 2, 3, 4]) {
    for (const seed of [`win-${suits}-a`, `win-${suits}-b`]) {
      const w = constructWinning(seed, suits);
      assert.ok(w, `a winning deck for ${suits} thread(s) / ${seed}`);
      assert.equal(w.deck.length, 104);
      let s = createGame({ seed, suits, deck: w.deck });
      let id = 1;
      for (const c of w.commands) {
        const r = applyCommand(s, { id: id++, at: 0, ...c });
        assert.ok(!r.error, r.error);
        s = r.state;
      }
      assert.equal(s.status, 'won');
      assert.equal(s.foundations, 8);
    }
  }
});

test('dealDef settles winning decks, open decks and options deterministically', () => {
  const base = practiceDef('twin', 'fixed-seed');
  const a = dealDef(base, { winRate: 100, shuffle: 'medium', free: true });
  const b = dealDef(base, { winRate: 100, shuffle: 'medium', free: true });
  assert.deepEqual(a.deck, b.deck);
  assert.ok(a.deal.winning && a.deal.free && a.unrestrictedDeal);
  const open = dealDef(base, { winRate: 0 });
  assert.equal(open.deck, null);
  assert.equal(open.deal.winning, false);
  assert.equal(open.unrestrictedDeal, false);
  assert.deepEqual(dealOptions({ shuffle: 'wild', winRate: 33 }), { shuffle: 'medium', winRate: 0, free: false });
});

test('the winning-deal rate follows the seed roll', () => {
  assert.equal(rollsWinning('x', 0), false);
  assert.equal(rollsWinning('x', 100), true);
  let hits = 0;
  for (let i = 0; i < 400; i++) if (rollsWinning(`roll-${i}`, 50)) hits++;
  assert.ok(hits > 140 && hits < 260, `about half of 400 rolls win at 50% (${hits})`);
  assert.equal(rollsWinning('same', 50), rollsWinning('same', 50));
});

test('shuffle strength: easy openings are more open than medium, hard the least', () => {
  const mean = (shuffle) => {
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += openness(shuffleKey(`sh-${i}`, 2, shuffle), 2);
    return sum / 12;
  };
  const [easy, medium, hard] = [mean('easy'), mean('medium'), mean('hard')];
  assert.ok(easy > medium && medium > hard, `${easy} > ${medium} > ${hard}`);
  assert.equal(shuffleKey('plain', 1, 'medium'), 'plain');
});

test('unrestricted deal: the next row is dealt into an empty column only when the rule is on', () => {
  const stuck = (unrestrictedDeal) => {
    const cols = Array.from({ length: COLUMN_COUNT }, () => [card(9, 0)]);
    cols[0] = [];
    const stock = [Array.from({ length: COLUMN_COUNT }, () => card(5, 0))];
    return createGame({ seed: 'u', suits: 1, layout: { cols, stock }, unrestrictedDeal });
  };
  const closed = stuck(false);
  assert.equal(canDeal(closed), false);
  assert.equal(applyCommand(closed, { id: 1, at: 0, type: 'deal' }).state.dealsUsed, 0);
  const open = stuck(true);
  assert.equal(canDeal(open), true);
  const r = applyCommand(open, { id: 1, at: 0, type: 'deal' });
  assert.equal(r.state.dealsUsed, 1);
  assert.equal(r.state.cols[0].length, 1);
  assert.equal(createGame({ seed: 'u', suits: 1 }).unrestrictedDeal, false, 'off by default');
});

test('redo plays an undone move again, ends at a new move, and keeps replays valid', () => {
  const s = new Session(quietPlatform, () => {});
  s.startRound(dealDef(practiceDef('single', 'redo-seed'), { winRate: 100 }));
  s.beginActive();
  assert.equal(s.redoAllowed(), false);
  const before = hashState(s.state);
  assert.ok(!s.deal().error);
  const after = hashState(s.state);
  assert.ok(!s.undo().error);
  assert.equal(s.state.dealsUsed, 0);
  assert.equal(s.redoAllowed(), true);
  assert.ok(!s.redo().error);
  assert.equal(s.state.dealsUsed, 1);
  assert.equal(s.redoAllowed(), false);
  assert.notEqual(before, after);
  assert.ok(s.verifyOwnReplay(), 'a replay of undo then redo reaches the same state');
  // A new action after an undo clears the redo.
  s.undo();
  assert.equal(s.redoAllowed(), true);
  assert.ok(!s.deal().error);
  assert.equal(s.redoAllowed(), false);
  assert.ok(s.verifyOwnReplay());
});

test('redo is not offered in a lesson', () => {
  const s = new Session(quietPlatform, () => {});
  s.startRound(LESSONS[0]);
  s.beginActive?.();
  assert.equal(s.redoAllowed(), false);
});

test('the replay envelope carries the deck and the deal rule', () => {
  const s = new Session(quietPlatform, () => {});
  s.startRound(dealDef(practiceDef('three', 'env-seed'), { winRate: 100, free: true }));
  const init = s.replayEnvelope().init;
  assert.equal(init.deck.length, 104);
  assert.equal(init.unrestrictedDeal, true);
  assert.equal(replay({ init, commands: [] }).ok, true);
});

test('daily: the day has three goals, five tasks on its seed, and a trophy for cleared days', () => {
  const goals = dailyGoals('2026-12-05');
  assert.deepEqual(goals.map((g) => g.id), ['webs', 'moves', 'clean']);
  assert.deepEqual(goals, dailyGoals('2026-12-05'));
  assert.ok(goals[0].n >= 3 && goals[0].n <= 6);
  const won = { status: 'won', foundations: 8, moves: goals[1].n, undos: 0 };
  assert.deepEqual(dailyGoalsMet('2026-12-05', won), [true, true, true]);
  assert.deepEqual(dailyGoalsMet('2026-12-05', { ...won, moves: goals[1].n + 1, undos: 1 }), [true, false, false]);
  assert.deepEqual(dailyGoalsMet('2026-12-05', { status: 'lost', foundations: goals[0].n, moves: 10, undos: 0 }), [true, false, false]);

  const date = new Date('2026-12-05T12:00:00Z');
  const tasks = DAILY_TASKS.map((t) => dailyTaskDef(date, t.id));
  assert.deepEqual(tasks.map((d) => d.suits), [1, 2, 4, 1, 2]);
  assert.ok(tasks.every((d) => d.seed === dailyForDate(date).seed && d.mode === 'daily' && d.dailyTask));
  assert.ok(tasks[3].limits.timeMs > 0 && tasks[4].limits.moves > 0);

  const crowns = {};
  for (let d = 1; d <= 7; d++) crowns[`2026-12-${String(d).padStart(2, '0')}`] = true;
  assert.deepEqual(monthTrophy(crowns, 2026, 11), { count: 7, days: 31, tier: 'bronze' });
  assert.equal(monthTrophy({}, 2026, 11).tier, null);
  for (let d = 1; d <= 31; d++) crowns[`2026-12-${String(d).padStart(2, '0')}`] = true;
  assert.equal(monthTrophy(crowns, 2026, 11).tier, 'gold');
});

test('statistics by thread count: wins, best time, average score and streaks', () => {
  const p = freshProgress();
  recordStats(p, 2, 'won', 600000, 800);
  recordStats(p, 2, 'won', 500000, 900);
  recordStats(p, 2, 'lost', 100000, 100);
  recordStats(p, 1, 'aborted', 10, 0);
  const two = p.stats['2'];
  assert.deepEqual([two.played, two.won, two.bestMs, two.winMs, two.winScore, two.streak, two.bestStreak], [3, 2, 500000, 1100000, 1700, 0, 2]);
  assert.equal(p.stats['1'].won, 0);
  assert.equal(p.stats['3'], undefined);
});

test('merging two devices keeps the larger statistics, all crowns and every met goal', () => {
  const a = freshProgress(), b = freshProgress();
  recordStats(a, 1, 'won', 400000, 700);
  recordStats(b, 1, 'won', 300000, 800);
  recordStats(b, 1, 'won', 350000, 800);
  a.crowns['2026-12-01'] = true; b.crowns['2026-12-02'] = true;
  a.goals['2026-12-01'] = [true, false, false]; b.goals['2026-12-01'] = [false, true, false];
  a.tasks['2026-12-01'] = { one: true }; b.tasks['2026-12-01'] = { two: true };
  const m = mergeProgress(a, b);
  assert.equal(m.stats['1'].played, 2);
  assert.equal(m.stats['1'].bestMs, 300000);
  assert.deepEqual(Object.keys(m.crowns).sort(), ['2026-12-01', '2026-12-02']);
  assert.deepEqual(m.goals['2026-12-01'], [true, true, false]);
  assert.deepEqual(m.tasks['2026-12-01'], { one: true, two: true });
});
