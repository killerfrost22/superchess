// The tutorial's parts (SPEC §3 "Tutorial"; STORY in ui.html), played through the engine without a browser: every board is
// sound, every action of Black's, shown or the player's own, and every one of White's is legal there, each Revive brings back
// the piece the words name wherever it is put, no part ends the game, all six powers are used by Black, each at the cost and
// with the effect its lesson says, the power meter's numbers are the engine's, and the words fit their card.
// Run: node tests/story-engine.js   (exits non-zero on any failure)
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine.js')();

const UI = fs.readFileSync(path.resolve(__dirname, '../ui.html'), 'utf8');
const STORY = new Function(/\/\*story:start\*\/([\s\S]*?)\/\*story:end\*\//.exec(UI)[1] + '\nreturn STORY;')();
// the page's own functions that fill the powers' costs into the words, and build a part's board
const storyText = new Function('E', /\nconst storyText = [^\n]+/.exec(UI)[0] + '\nreturn storyText;')(E);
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

const used = [], mine = [];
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
    check(n + 'is one of an action of Black\'s, White\'s action, a lesson or a line of the story', kinds.length === 1 || (!kinds.length && !!b.say), kinds);
    for (const c of [b.cam, b.act && b.act.cam]) if (c) check(n + 'the camera looks at a square, from where the pieces stand upright: ' + c.join(' '), /^[a-h][1-8]$/.test(c[0]) && c[1] >= 1 && c[1] <= 2.4 && c[2] >= 50 && c[2] <= 66 && Math.abs(c[3]) <= 20, c);
    const words = ['say', 'show', 'ask', 'no', 'tip', 'back'].filter((x) => b[x]).map((x) => storyText(b[x]));
    if (b.say) check(n + 'the words fit the card (120 characters)', storyText(b.say).length <= 120, b.say.length + ': ' + b.say);
    if (b.tip) check(n + 'the lesson fits the status line (90 characters)', words.slice(b.say ? 1 : 0).every((x) => x.length <= 90), words);
    check(n + 'no dash, no double space, no cost left out', !/[—–{}]| {2}|undefined/.test(words.join('\n')), words);
    const w = b.want || b.play;
    if (!w) continue;
    check(n + (b.want ? 'Black is to move' : 'White is to move'), s.turn === (b.want ? 'b' : 'w'), s.turn);
    const acts = meant(s, w);
    check(n + w.t + ' ' + w.from + (w.to ? '-' + w.to : '') + ' is legal', acts.length > 0, E.legalActions(s).map((a) => E.notation(s, a)));
    if (!acts.length) return;
    if (b.want) {
      check(n + 'the page shows it, or it is the player\'s', !b.show !== !b.ask, [b.show, b.ask]);
      const on = w.to && at(s, w.to), pow = E.POWERS.find((x) => x.t === w.t);
      if (b.ask) {
        mine.push(w.t);
        check(n + 'the last step ends as a sentence and names the square', /\.$/.test(b.ask) && (!w.to || b.ask.includes(w.to)), b.ask);
        if (on && on !== '.') check(n + 'and the piece there', b.ask.includes(NAMES[on.toLowerCase()]), b.ask + ' / ' + on);
      } else {
        check(n + 'it says who to watch, and the power or the piece taken', /^Watch your .*\.$/.test(b.show) && b.show.includes(NAMES[at(s, w.from)]) &&
          (pow ? b.show.includes('use ' + pow.name) : on === '.' || b.show.includes(NAMES[on.toLowerCase()])), b.show);
      }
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
const act1 = (p) => p.beats.find((b) => b.want).want;
const first = (p) => { const s = storyState(p); return [s, meant(s, act1(p))]; };
{
  const [s, acts] = first(part('queens'));
  check('the queens: taking her is the only legal action, with a check on the board', E.status(s).check && E.legalActions(s).length === 1);
  check('and she is taken on the same square', part('queens').beats.find((b) => b.play).play.to === act1(part('queens')).to && acts.length === 1);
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
  const p = part(id), [s] = first(p), acts = E.legalActions(s).filter((a) => a.t === 'revive');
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
  const p = part('cannon'), his = p.beats.find((b) => b.play).play, i = p.beats.findIndex((b) => b.want);
  let s = storyState(p);
  s = E.apply(s, meant(s, his)[0]);
  check('four squares away: the black bishop is gone and the white rook hasn\'t moved', at(s, 'e5') === '.' && at(s, 'e1') === 'R');
  check('the player\'s meter has just enough for a Cannon, as the words say', s.pw.b === E.COST.cannon && /just enough/.test(p.beats[i].say), s.pw);
  s = E.apply(s, meant(s, p.beats[i].want)[0]);
  check('the player\'s Cannon destroys it without moving', at(s, 'e1') === '.' && at(s, 'a1') === 'r');
}
check('Black uses all six powers', ['charge', 'leap', 'convert', 'cannon', 'pierce', 'revive'].every((t) => used.includes(t)), used);
check('the player makes two actions, the first Revive and the last Cannon; the page shows the rest', mine.join() === 'revive,cannon' && used[0] === 'revive' && used[used.length - 1] === 'cannon', [mine, used]);
check('no piece is missing by the time of the last part, so the player\'s last action comes after all the shown ones', STORY.slice(3, 9).every((p) => p.beats.every((b) => !b.ask)));
for (const p of E.POWERS.filter((x) => x.std !== false)) {
  const tips = STORY.filter((q) => q.beats.some((b) => b.want && b.want.t === p.t)).flatMap((q) => q.beats.map((b) => b.tip || '')).filter((t) => t.includes('{' + p.t + '}'));
  const want = p.t === 'revive' ? 'Revive takes 10 power, the whole meter.' : p.name + ' costs ' + p.cost + ' power.';
  check('the lesson on ' + p.name + ' says its cost, from the engine: ' + p.cost, tips.length === 1 && storyText(tips[0]).startsWith(want), tips);
}
{
  const p = part('spark'), tips = p.beats.filter((b) => b.meter).map((b) => b.tip), s = storyState(p), move = E.legalActions(s).find((a) => a.t === 'move' && !a.cap), take = meant(s, act1(p))[0];
  check('the meter\'s lesson names the power meter, and its numbers are the engine\'s', tips[0] === 'This bar is your power meter. A move earns ' + (E.apply(s, move).pw.b - s.pw.b) + ' power, a capture ' +
    (E.apply(s, take).pw.b - E.apply(s, move).pw.b) + ' more. It holds ' + E.MAXP + '.', [tips[0], E.MAXP]);
}
{
  const p = part('cannon'), k = p.beats.findIndex((b) => b.costs), all = STORY.flatMap((q) => q.beats), last = all[all.length - 1];
  check('what every power costs is shown once all are known, before the player\'s last action', all.filter((b) => b.costs).length === 1 && k > p.beats.findIndex((b) => b.tip) && k < p.beats.findIndex((b) => b.want), k);
  check('the title comes last, and leads into a real match or back to the game that waits', all.filter((b) => b.title).length === 1 && last.title && /real match/.test(last.tip) && /Your game/.test(last.back));
  check('the war opens it, before anything moves', all[0].war && !all[0].want && !all[0].play);
}
console.log('\n' + (failures ? 'FAIL: ' : 'PASS: ') + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
