# Super Chess — site review

Checked items are implemented and tested in the [standalone game](index.html) under [rules v2](SPEC.md). Use **Two players, this device** for the move sequences below. Coverage includes Chromium at 360–1366 px wide, light and dark themes, keyboard and touch emulation. See the last section for the limit on live verification.

## P1 — Protect games and player decisions

- [x] **Confirm before replacing a game from the mode menu.** After `1. e4` and the bot's reply, choose **Two players → Start game → Keep playing**. The bot game, position and Undo history survive a reload. Leaving an unfinished online game also asks first.
- [x] **Keep each tab's game on reload.** From the same position, play `…d5` in tab A and `…c5` in tab B. Each tab resumes its own line. A fresh tab opens the most recent save, even if A reloaded last.
- [x] **Make Cancel dismiss a pending Charge promotion.** Play `1. a4 b5 2. axb5 Nc6 3. b6 a6`, then Charge from b6 to b8. **Cancel** closes the picker, focuses b6 and leaves the pawn, power, turn and log unchanged. A pending choice cannot carry into a new game or rematch.

## P2 — Make powers predictable

- [x] **Count destination squares, not possible paths or promotion choices.** After `1. e4 e5`, g1 has seven Leap targets. The b6 Charge above has one target, b8, with all four promotion choices.
- [x] **Distinguish affordable powers from playable ones.** Only legal powers are highlighted. Selecting e2 explains that e2–e4 is a free normal move. After `1. e3 d5`, Charge is available on e3.
- [x] **Put keyboard focus back on the board when targeting.** After `1. e4 e5`, select g1, Tab to **Use Leap** and press Enter. Arrows and Enter immediately choose a target; Escape returns to the selected knight.
- [x] **Make power costs readable without counting faint diamonds.** All six entries have high-contrast numeric costs in both themes and keep their accessible cost labels.

## P2 — Fit the board and controls on small screens

- [x] **Keep the power action and its explanation in view.** The whole board, button and target count fit together at 720×800 when selecting g1 after `1. e4 e5`. At 360×640 the disabled button and explanation fit with the board when selecting a starting pawn.
- [x] **Use the spare width on landscape phones.** At 844×390 all eight ranks and the turn indicator fit on the first screen without scrolling between source and destination.

## P2 — Accessibility, availability and loading

- [x] **Keep focus on the same square through automatic flips.** With **Flip board each turn**, play e2–e4 using Enter. After rotation, e4 keeps visible focus, its announced coordinate and the board's Tab stop. Arrow Up reaches e3.
- [x] **Identify captured pieces in the player panels.** After `1. a4 b5 2. axb5`, the panel announces “Captured one black pawn” and “White material lead: 1 point” separately.
- [x] **Explain online availability before asking for details.** The standalone mode choice explains that online play requires the published Claude page. Unusable name and code fields are hidden; both offline modes remain available.
- [x] **Let the board load independently of Google Fonts.** Players can move with fallback fonts during a 1.2 s stylesheet delay or when the request fails. The board stays in place when the fonts arrive.

## P3 — Teach the rules and clarify the move log

- [x] **Give the rules a visible entry point.** Tap a power tile or use the selected piece's **Rule** button to open the matching rule. **Back to board** keeps the selection. Both paths work with a keyboard or touch.
- [x] **Explain the consequences of Charge.** The guide covers the last-rank picker and the immediate en passant reply `1. e3 d5 2. Charge e3–e5 dxe4`.
- [x] **Stop the move counter at the last played move.** After `1. e4` and Black resigning, the log shows the result and stays on move 1.

## P2 — Online play

Tested with two browser pages and simulated Claude live rooms and saved games. **Live verification still requires the owner to publish the rebuilt page and two players to repeat these checks on Claude.** See [known protocol limits](AGENTS.md#known-issues-and-next-steps).

- [x] **Recover from a dropped live room.** Interrupt the room with and without saved games. Both sides see whether moves can still be saved or may be delayed. A temporary outage reconnects automatically and the same game resumes without losing a turn.
- [x] **Explain a move that crosses a resignation.** Submit both actions from opposite sides at nearly the same time. Both boards and results agree, and the player whose move was superseded sees why.
- [x] **Resolve simultaneous rematches once.** Both players press **Rematch** together. One fresh game starts, colours swap exactly once and both pages agree on whose turn it is after reload.
