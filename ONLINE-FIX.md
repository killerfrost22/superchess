> **Status: implemented.** This change spec is done: see `ui.html` (online section), `tests/online-join.js` and `tests/review-online.js`. Kept for the design reasoning. Protocol `v:3` (SPEC.md §4) has since added signed seats: the doc and presence below also carry keys and signatures, and a seat is taken back by its key, never by name.

# Online join fix (applies on top of SPEC.md §4, protocol v:2)

Problem reported by the player: a friend types the correct code and cannot join.
We cannot observe the real platform, so the fix (1) removes every silent failure, (2) tells each player exactly what
their page can and cannot reach, and (3) adds a second transport so a game can connect when the live room cannot.

## 1. Two transports, same adopt rule
- **Live room presence** (as now): works for any signed-in viewer the platform admits to the room, any access level.
- **Saved game doc** (new): `db` capability, document `games/<CODE>` (CODE = the 4 uppercase letters):
  `{ v:2, code, g, s, st, host:{name, side}, guest:{name}|null, t }` (`t` = writer's Date.now(), display only).
  Platform defaults: any signed-in viewer can read; writing needs Contributor ("interact") or above.
  - Create: write the doc if db is available; if the write is refused, the host keeps playing over the room and the pane says
    saving is off for them.
  - Join: subscribe with `onSnapshot` to `games/<CODE>` AND watch room presence; whichever first shows a host with a valid
    `st` seats the guest (other side). If db is writable for the guest, write `guest:{name}` with `update`.
  - After every local action (move, power, resign, rematch, flag): publish presence AND, if db is writable, `set` the whole
    doc (one write in flight at a time; if another change happens meanwhile, write the latest when the first finishes).
  - Adopt from either channel with the same rule: `g` higher, or same `g` and `s` higher. Validate everything (untrusted).
  - A doc snapshot that `metadata.fromCache` reports and that is older than what we have is ignored (the g/s rule does this).
  - Subscribe once per game code; unsubscribe on leave. Time-limit the first read to 10 s.
  - Rejoining later works through the doc even if the opponent is gone: "Ada's last move was 3 min ago".
  - On Create, generate a code whose doc does not exist yet (read first; retry up to 5 codes).
- Declared capabilities become `{ room: {}, db: {}, ui: { claims: "all" } }` (declare BEFORE publishing the page that uses db).
  `claude.use('db')` may be null (signed out, or not granted): design for absence.

## 2. Never fail silently
- Create and Join are never disabled without a visible reason. While the room/db are still connecting, pressing them shows
  "Connecting…" and carries on once something connects (or reports failure after 15 s).
- `presence()` and db write rejections are caught and shown in the online pane in plain words with the code in brackets,
  e.g. "Couldn't share your game over the live room (not_permitted)".
- Code input: uppercase and strip spaces as you type; if the person types I, L or O (or digits), keep them visible and say
  "Codes never use I, L, O or numbers — check the code" instead of silently dropping letters.

## 3. Connection panel (online pane, and one line in the status while waiting)
Show two short lines:
- Live room: "connected · 2 people have this page open" / "connecting… 4s" / "not available here"
- Saved games: "on" / "read-only for you — the owner can give you Contributor access to save moves" / "not available here"
While joining: "Looking for game KXQM… live room: 2 people, nobody hosting KXQM · saved games: not found".
If another host is visible in the room with a different code, add "1 other game is open here (different code)".
If neither transport is available: "Your view can't reach other players. Sign in to Claude and open the page from an invite
sent to you by name (a public link can't play online), then reload."
If a peer with the same code is on another protocol version: the existing mismatch message.
After 9 s with both transports up and nothing found: "No game KXQM yet. Check the code; your friend needs the page open
on the Online screen, and you both need the same version of the page (the owner can move the shared version forward in Share)."

## 4. Tests
Extend tests/online.js (or add tests/online-join.js) with a mock `claude.use` that can provide: room only; db only
(an in-memory shared store over BroadcastChannel implementing doc().get/set/update/onSnapshot with snap.exists / data() /
metadata.fromCache); both; neither; room present but presence() rejecting; db write refused (not_permitted) for the guest;
`use('room')` resolving after 5 s. In each case two pages must either play a full short game (create, join, moves both ways,
a power, resign, rematch, reload of each side) or show the right explanation, with no console errors.
