// The games the store's screenshots and trailer show (make-store.js, make-trailer.js), all found by letting the engine play
// itself. Whole games from the first move, as the squares each action names: a move from-to, a Leap from-over-to, a Convert
// or a Cannon from-target, any other power from-to.
'use strict';
const E = require('../../engine.js')();

const GAMES = {
  leap: 'b1c3 g8f6 leap:c3e4f6 e7f6 g1f3 b8c6 e2e4 f8d6 f1d3 leap:c6b4d3 c2d3 e8g8 f3d4 d8e8 d1c2 charge:f6f4 e1f1 b7b5 h2h4 c8a6 f1g1 a6b7 c2c3 b5b4 c3b3 a8b8',
  cannon: 'b1c3 b8c6 g1f3 leap:c6e5f3 e2f3 g8f6 f1c4 e7e5 e1g1 f8c5 f1e1 c5e7 c3b5 h8f8 c4d3 d7d6 cannon:e1e5 g7g5 b5c3 leap:f6e4c3 d2c3 h7h6 e1e3 charge:d6d4',
  charge: 'g1f3 b8c6 e2e3 e7e5 f1c4 c6a5 c4b3 a5b3 a2b3 f8d6 leap:b1a3c4 g8f6 c4a5 c7c6 leap:a5c4d6 leap:f6e4d6 d1e2 d8f6 d2d4 e5d4 charge:e3e5 d4d3 c2d3 e8f8 a1a7 f6d8',
  pierce: 'g1f3 b8c6 e2e3 g8f6 d2d3 e7e5 b1c3 f8e7 d3d4 e8g8 f3e5 leap:f6g4e5 d4e5 e7g5 f2f4 convert:g5f4 e3f4 g5h4 e1e2 c6a5 b2b3 f8e8 d1d5 a5c6 d5e4 d7d5',
  mate: 'g1f3 g8f6 e2e3 d7d6 b1c3 b8a6 leap:c3e2d4 f6d5 c2c3 d5c3 b2c3 f7f6 f1b5 d8d7 b5d7 e8d7 leap:f3e5f7 d7e8 d1h5 revive:e8d7 leap:d4f5g7 f8g7 leap:f7g5e6',
  convert: 'g1f3 d7d5 f3g5 c8e6 b1c3 g8f6 g5e6 f7e6 d2d4 b8c6 e2e3 c6a5 f1b5 e8f7 a1b1 f7g8 revive:e1e2 c7c6 b5d3 revive:g8f7 e1g1 a5c4 e2g3 b7b5 d3c4 leap:f6e4c3',
  revive: 'g1f3 g8f6 d2d4 f6d5 d1d2 b8c6 b1a3 a8b8 h2h3 d7d6 c2c4 leap:c6e5f3 e2f3 d5f6 d2d3 f6h5 c1f4 h5f4 d3b3 a7a6 b3a4 revive:e8d7 a4b4 f4g2 e1d2 g2f4',
  friends: 'b1c3 b8c6 g1f3 g8f6 d2d3 leap:c6e5f3 e2f3 d7d6 leap:c3d5f4 leap:f6h5f4 c1f4 c8f5 d1b1 a8b8 f1e2 d6d5 e1g1 d5d4 f1d1 a7a6 revive:g1f1 e7e6 f1g3 f5g6 g3e4 f8e7 b1c1 e8d7 f4e5 f7f6',
};

// The positions from the start through each action of `moves`.
function play(moves) {
  const states = [E.newGame()];
  for (const m of moves.split(' ')) {
    const [t, squares] = m.includes(':') ? m.split(':') : ['move', m], sq = squares.match(/../g).map(E.sq), s = states[states.length - 1];
    const a = E.actionsFrom(s, sq[0]).find((x) => x.t === t && (x.target ?? x.to) === sq[sq.length - 1] && (t !== 'leap' || x.mid === sq[1]));
    if (!a) throw new Error('not a legal action: ' + m);
    states.push(E.apply(s, a));
  }
  return states;
}

// What the page saves (localStorage 'powerchess.v1') after `game` without its last `drop` actions: against the bot at
// `level`, or `mode` 'local' for two players on one device, `flip` turning the board after every action.
function save(game, { mode = 'bot', level = 'hard', flip = false, drop = 0 } = {}) {
  const states = play(GAMES[game]);
  return JSON.stringify({ v: 2, mode, settings: { diff: level, sideChoice: 'w', human: 'w', flipEach: flip }, history: states.slice(0, states.length - drop).map((s) => E.encode(s)), online: null });
}

module.exports = { E, GAMES, play, save };
