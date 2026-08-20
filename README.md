# Scribble Party - Word Guess Game

A cartoonish, kids-lovable 2D multiplayer "scribble" (draw & guess) game.

Players take turns drawing a secret word on a big white board. Everyone else
guesses the word in real time via chat. Guess fast to earn points — most points
wins!

## Features

- **2D drawing board** — a big white canvas with a rainbow cartoon frame.
  Brushes, neon glow, spray, eraser and **emoji stamps**, 10 crayon colors plus a
  **custom color picker**, adjustable size. Lines are drawn smoothly for fast,
  lag-free strokes.
- **Real-time multiplayer** — rooms with a 4-letter code (up to 8 players),
  live stroke streaming, synchronized eraser/undo/clear, and chat, with a live
  **leaderboard** sitting above the chat box.
- **Letter blanks** — guessers see the word length as `_ _ _ _ _` while someone
  draws; a **first-letter hint** appears halfway through the round.
- **Word categories** — the host picks a theme (animals, food, nature, objects,
  people, places, sports, festive) in the lobby.
- **Choose how many rounds** — the host picks Auto or 1–10 rounds in the lobby;
  Auto plays one round per player.
- **Like / dislike a drawing** — when a round ends, guessers rate the drawing
  with 👍 or 👎 and the tally is shown to everyone.
- **Confetti** — confetti rains when someone guesses right.
- **Emoji avatars** — pick a cartoon buddy on the home screen; shown in lobbies and
  player lists.
- **Invite links** — copy a shareable `/?room=CODE` link, and open one to auto-fill
  the join box.
- **Spectator mode** — players joining mid-game watch and chat (no guessing/drawing)
  and join the fun next game.
- **Host controls** — if the host leaves, the room closes for everyone; the lobby
  only works while the host is present.
- **Reconnect support** — closing a tab or refreshing reconnects you to your room
  with your score, name and avatar within ~45 seconds.
- **Skribbl.io-style rounds** — each player draws once per game, 80s per round,
  scoring for speed and for drawing.
- **Cartoon theme** — chunky rounded buttons, bouncy animations, kid-friendly
  words, on a clean white background.
- **Full game flow** — lobby, round-end word reveal, podium leaderboard,
  play-again loop.

## Run

```bash
npm install
npm start
```

Open http://localhost:3000 in two browser tabs (or two devices) to play.
One tab creates a room, the other joins with the room code.

## Project structure

```
neon-scribble/
├─ server/
│  ├─ server.js   # Express + Socket.IO game server (rooms, rounds, scoring)
│  └─ words.js    # word list
├─ public/
│  ├─ index.html
│  ├─ css/style.css      # cartoon theme
│  └─ js/
│     ├─ main.js         # entry point
│     ├─ bg.js           # floating pastel shapes background (2D canvas)
│     ├─ board.js        # 2D drawing canvas + tools + stroke sync
│     └─ game.js         # UI, chat, socket handling, game state
├─ test.js             # headless server API test
└─ browser-test.js     # puppeteer end-to-end browser test
```

## Tests

```bash
node test.js            # server logic (rooms, rounds, scoring)
node browser-test.js    # full 2-player browser flow (needs Chromium/Brave)
```