// The achievements, with the names and texts to enter on the Steamworks partner site (STEAM.md), and what rich presence
// says. Both are worked out from the game the page saves (snapshotData in ui.html). Achievements come from games against the
// bot, where nobody can play both sides; only Over the Board is for two players, and a puzzle earns none. A game in which a hint
// showed its answer (the page's Hint and Solve; `hinted` in the save) earns nothing for winning it.
'use strict';

const used = (power) => (g) => g.used.has(power);
const LIST = [
  { id: 'WIN_BOT', name: 'First Win', text: 'Beat the bot without a hint.', earned: (g) => g.won },
  { id: 'WIN_MEDIUM', name: 'Stepping Up', text: 'Beat the Medium or Hard bot without a hint.', earned: (g) => g.won && (g.level === 'medium' || g.level === 'hard') },
  { id: 'WIN_HARD', name: 'Giant Slayer', text: 'Beat the Hard bot without a hint.', earned: (g) => g.won && g.level === 'hard' },
  { id: 'WIN_NO_POWERS', name: 'Old School', text: 'Beat the bot without using a power or a hint.', earned: (g) => g.won && g.whole && !g.used.size },
  { id: 'WIN_POWER_MATE', name: 'Final Strike', text: 'Checkmate the bot with a power, without a hint.', earned: (g) => g.won && g.reason === 'checkmate' && g.last.t !== 'move' },
  { id: 'WIN_STALEMATE', name: 'No Way Out', text: 'Beat the bot by leaving it no legal action, without a hint.', earned: (g) => g.won && g.reason === 'stalemate' },
  { id: 'USE_CHARGE', name: 'Charge!', text: 'Use a pawn\'s Charge against the bot.', earned: used('charge') },
  { id: 'USE_LEAP', name: 'Double Jump', text: 'Use a knight\'s Leap against the bot.', earned: used('leap') },
  { id: 'USE_CONVERT', name: 'Changing Sides', text: 'Use a bishop\'s Convert against the bot.', earned: used('convert') },
  { id: 'USE_CANNON', name: 'Long Shot', text: 'Use a rook\'s Cannon against the bot.', earned: used('cannon') },
  { id: 'USE_PIERCE', name: 'Right Through', text: 'Use a queen\'s Pierce against the bot.', earned: used('pierce') },
  { id: 'USE_REVIVE', name: 'Back from the Box', text: 'Use the king\'s Revive against the bot.', earned: used('revive') },
  { id: 'USE_ALL', name: 'Full Set', text: 'Use all six powers in one game against the bot.', earned: (g) => g.used.size === 6 },
  { id: 'TWO_PLAYERS', name: 'Over the Board', text: 'Play a two-player game to the end.', earned: (g) => g.local && g.over && g.reason !== 'resign' },
];

// The IDs the saved game has earned; none without a game.
function earned(E, save) {
  if (!save || !save.history.length) return [];
  const states = save.history.map((h) => E.decode(h)), end = states[states.length - 1];
  const { over, result, reason } = E.status(end), me = save.settings.human, bot = save.mode === 'bot';
  const powers = new Set();
  // after an action it is the other side's turn
  for (const s of states) if (bot && s.last && s.last.t !== 'move' && s.turn !== me) powers.add(s.last.t);
  const g = {
    bot, local: save.mode === 'local', over, reason, last: end.last, level: save.settings.diff, used: powers,
    won: bot && over && result === (me === 'w' ? '1-0' : '0-1') && save.hinted !== true, // the page writes true or false
    whole: states[0].ply === 0, // the page keeps the last 500 positions, so a longer game has lost its beginning
  };
  return LIST.filter((a) => a.earned(g)).map((a) => a.id);
}

const LEVELS = { beginner: 'Beginner', easy: 'Easy', medium: 'Medium', hard: 'Hard' };
// What friends see next to the player's name. The texts for these tokens are in rich_presence_english.vdf.
function presence(save) {
  if (save && save.mode === 'local') return { steam_display: '#TwoPlayers' };
  if (save && save.mode === 'puzzle') return { steam_display: '#Puzzles' };
  if (save && save.mode === 'story') return { steam_display: '#Story' };
  // level first: Steam shows nothing while a text's %level% isn't set
  return { level: LEVELS[save && save.settings && save.settings.diff] || LEVELS.medium, steam_display: '#Bot' };
}

module.exports = { LIST, earned, presence };
