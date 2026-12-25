// The story's parts (SPEC §3 "Story"; STORY in ui.html), played through the engine without a browser: every board is sound,
// every action the player is asked for and every one of White's is legal there, each Revive brings back the piece the words
// name wherever the player puts it, no part ends the game, all six powers are used by the player, each at the cost and with
// the effect its lesson says, and the words fit their card.
// Run: node tests/story-engine.js   (exits non-zero on any failure)
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine.js')();

const UI = fs.readFileSync(path.resolve(__dirname, '../ui.html'), 'utf8');
const STORY = new Function(/\/\*story:start\*\/([\s\S]*?)\/\*story:end\*\//.exec(UI)[1] + '\nreturn STORY;')();
// the page's own functions that build a part's board and find a beat's action
const storyState = new Function('E', /\nfunction storyState\(p\) \{[\s\S]*?\n\}/.exec(UI)[0] + '\nreturn storyState;')(E);

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const at = (s, name) => s.b[E.sq(name)];
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const meant = (s, w) => E.legalActions(s).filter((a) => a.t === w.t && E.name(a.from) === w.from && (!w.to || E.name(a.to ?? a.target) === w.to));
const count = (s, c) => [...s.b].filter((x) => x === c).length;

const used = [];
const ids = new Set();
STORY.forEach((p, i) => {
  console.log('\n# ' + (i + 1) + ' ' + p.name);
  check('id and name are its own', !!p.id && !!p.name && !ids.has(p.id), p.id);
  ids.add(p.id);
  let s = storyState(p);
  check('a sound board: 64 squares, a king each, no pawn on an end row', s.b.length === 64 && count(s, 'K') === 1 && count(s, 'k') === 1 && !/[Pp]/.test(s.b.slice(0, 8) + s.b.slice(56)), s.b);
  check('it survives the engine\'s encoding', E.encode(E.decode(E.encode(s))) === E.encode(s));
  const foe = Object.assign({}, s, { turn: s.turn === 'w' ? 'b' : 'w' });
  check('the side that isn\'t to move isn\'t in check', !E.status(foe).check);
  check('it opens with words, and ends on what it taught', !!p.beats[0].say && !!p.beats[p.beats.length - 1].tip);
  for (const [k, b] of p.beats.entries()) {
    const n = 'beat ' + (k + 1) + ': ', kinds = ['want', 'play', 'tip'].filter((x) => b[x]);
    check(n + 'is one of an action to make, White\'s action or a lesson', kinds.length === 1, kinds);
    if (b.say) check(n + 'the words fit the card (125 characters)', b.say.length <= 125, b.say.length + ': ' + b.say);
    if (b.tip) check(n + 'the lesson fits the status line (100 characters)', b.tip.length <= 100, b.tip.length + ': ' + b.tip);
    check(n + 'no dash, no double space', !/[—–]|  /.test((b.say || '') + (b.tip || '') + (b.ask || '') + (b.no || '')));
    const w = b.want || b.play;
    if (!w) continue;
    check(n + (b.want ? 'the player (Black) is to move' : 'White is to move'), s.turn === (b.want ? 'b' : 'w'), s.turn);
    const acts = meant(s, w);
    check(n + w.t + ' ' + w.from + (w.to ? '-' + w.to : '') + ' is legal', acts.length > 0, E.legalActions(s).map((a) => E.notation(s, a)));
    if (!acts.length) return;
    if (b.want) {
      check(n + 'the last step ends as a sentence and names the square', /\.$/.test(b.ask) && (!w.to || b.ask.includes(w.to)), b.ask);
      const on = w.to && at(s, w.to);
      if (on && on !== '.') check(n + 'and the piece there', b.ask.includes(NAMES[on.toLowerCase()]), b.ask + ' / ' + on);
      if (b.no) check(n + 'a normal move there is possible, and White can take back', E.legalActions(s).some((a) => a.t === 'move' && E.name(a.from) === w.from && E.name(a.to) === w.to &&
        E.legalActions(E.apply(s, a)).some((r) => r.t === 'move' && r.to === a.to)));
      if (w.t !== 'move') used.push(w.t);
    }
    const afters = acts.map((a) => E.apply(s, a));
    check(n + 'however it is made, the game goes on', afters.every((x) => !E.status(x).over), afters.map((x) => E.status(x)));
    if (w.t !== 'move') check(n + 'it costs what the engine says', afters.every((x) => x.pw[s.turn] === s.pw[s.turn] - E.COST[w.t] + (acts[0].cap || w.t === 'cannon' ? 1 : 0)), [s.pw, afters[0].pw]);
    // a part that goes on after it must go on the same way however it was made
    const next = p.beats.slice(k + 1).some((x) => x.want || x.play);
    check(n + (next ? 'it can be made in one way only' : 'its ways all do the same'), next ? new Set(afters.map((x) => x.b)).size === 1 : true, afters.length);
    s = afters[0];
  }
});

console.log('\n# What the words say');
const part = (id) => STORY.find((p) => p.id === id);
const first = (p) => { const s = storyState(p), w = p.beats[0].want; return [s, meant(s, w)]; };
{
  const [s, acts] = first(part('queens'));
  check('the queens: taking her is the only legal action, with a check on the board', E.status(s).check && E.legalActions(s).length === 1);
  check('and she is taken on the same square', part('queens').beats[1].play.to === part('queens').beats[0].want.to && acts.length === 1);
}
{
  const p = part('spark');
  let s = storyState(p);
  const took = [];
  for (const b of p.beats) if (b.want || b.play) { const a = meant(s, b.want || b.play)[0]; if (b.want) took.push(at(s, b.want.to)); s = E.apply(s, a); }
  check('the spark: two captures fill the meter to 10', s.pw.b === 10, s.pw);
  check('the last one takes the white rook (which the other king brings back)', took[1] === 'R', took);
}
for (const [id, piece] of [['revive', 'N'], ['queen', 'Q']]) {
  const p = part(id), [s, acts] = first(p);
  check(p.name + ': the board has room for a choice of squares', acts.length > 1, acts.length);
  check(p.name + ': a ' + NAMES[piece.toLowerCase()] + ' comes back on every one', acts.every((a) => a.piece === piece), acts.map((a) => a.piece));
  check(p.name + ': the meter is spent', acts.every((a) => E.apply(s, a).pw.b === 0));
}
check('the first draw had a queen, a rook and a bishop in it too', /Q/.test(part('revive').lost) && /R/.test(part('revive').lost) && /B/.test(part('revive').lost));
check('the second had only the queen, but for pawns', part('queen').lost.replace(/P/g, '') === 'Q');
{
  const p = part('convert'), [s, acts] = first(p), x = E.apply(s, acts[0]);
  check('a quiet word: the pawn turns black and the bishop stays', at(x, 'e5') === 'p' && at(x, 'f6') === 'b');
}
{
  const p = part('charge'), [s, acts] = first(p);
  check('the last pawns: the charge gives check', E.status(E.apply(s, acts[0])).check);
}
{
  const p = part('pierce'), [s, acts] = first(p);
  check('nothing in her way: she jumps a white pawn and takes the bishop', s.b[acts[0].over] === 'P' && at(s, 'd2') === 'B');
}
{
  const p = part('white'), [s, acts] = first(p), x = E.apply(s, acts[0]), r = E.legalActions(x);
  check('the other king: without a power it would be checkmate (White\'s only action is Revive)', E.status(x).check && r.length === 1 && r[0].t === 'revive', r);
  check('it brings back the rook, which blocks the check', r[0].piece === 'R' && !E.status(E.apply(x, r[0])).check);
}
{
  const p = part('cannon');
  let s = storyState(p);
  s = E.apply(s, meant(s, p.beats[1].play)[0]);
  check('four squares away: the black bishop is gone and the white rook hasn\'t moved', at(s, 'e5') === '.' && at(s, 'e1') === 'R');
  s = E.apply(s, meant(s, p.beats[2].want)[0]);
  check('the player\'s Cannon destroys it without moving', at(s, 'e1') === '.' && at(s, 'a1') === 'r');
}
check('the player uses all six powers', ['charge', 'leap', 'convert', 'cannon', 'pierce', 'revive'].every((t) => used.includes(t)), used);
for (const p of E.POWERS.filter((x) => x.std !== false && x.t !== 'revive')) {
  const tip = STORY.filter((q) => q.beats.some((b) => b.want && b.want.t === p.t)).flatMap((q) => q.beats.map((b) => b.tip || ''));
  check('the lesson on ' + p.name + ' says its cost, ' + p.cost, tip.some((t) => t.startsWith(p.name + ' costs ' + p.cost + '.')), tip);
}
console.log('\n' + (failures ? 'FAIL: ' : 'PASS: ') + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
