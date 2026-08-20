import { io } from 'socket.io-client';
import { spawn } from 'child_process';

const PORT = 3101;
const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT, ROUND_TIME: '15', HINT_DELAY: '10' },
  stdio: 'ignore',
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (cond, label) => {
  results.push({ label, pass: !!cond });
  console.log((cond ? 'PASS' : 'FAIL') + ' | ' + label);
};

const url = `http://localhost:${PORT}`;
const mk = () => io(url, { transports: ['websocket'] });
const reqState = async (s) => {
  let d = null;
  s.emit('requestState', (x) => (d = x));
  await wait(250);
  return d;
};

try {
  await wait(1200);

  /* ───── Room A: core gameplay + spectator + category ───── */
  const a = mk();
  const b = mk();
  await wait(300);

  const roomCode = await new Promise((resolve, reject) => {
    a.emit('createRoom', { name: 'Alice', avatar: '🐱', pid: 'a-pid' }, (res) => (res && res.ok ? resolve(res.roomCode) : reject(new Error('create failed'))));
  });
  ok(!!roomCode, 'Alice created room ' + roomCode);

  let bJoined = false;
  b.emit('joinRoom', { code: roomCode, name: 'Bob', avatar: '🐶', pid: 'b-pid' }, (res) => {
    bJoined = res && res.ok;
  });
  await wait(400);
  ok(bJoined, 'Bob joined room');

  let stateA = await reqState(a);
  ok(stateA && stateA.players.length === 2, 'requestState shows 2 players');

  // category: host can set, non-host cannot (must happen while in lobby)
  b.emit('setCategory', 'animals');
  await wait(300);
  stateA = await reqState(a);
  ok(stateA.category === 'all', 'non-host cannot change category');
  a.emit('setCategory', 'animals');
  await wait(300);
  stateA = await reqState(a);
  ok(stateA.category === 'animals', 'host sets category to animals');
  a.emit('setCategory', 'all');
  await wait(300);

  // rounds: host can set, non-host cannot
  b.emit('setRounds', 5);
  await wait(300);
  stateA = await reqState(a);
  ok(stateA.rounds === 0, 'non-host cannot set rounds');
  a.emit('setRounds', 5);
  await wait(300);
  stateA = await reqState(a);
  ok(stateA.rounds === 5, 'host sets rounds to 5');
  a.emit('setRounds', 0);
  await wait(300);

  b.emit('startGame');
  await wait(300);
  stateA = await reqState(a);
  ok(stateA && stateA.state === 'lobby', 'non-host cannot start');

  let wordForA = null;
  a.on('word', (d) => (wordForA = d.word));
  a.emit('startGame');
  await wait(400);
  stateA = await reqState(a);
  ok(!!wordForA, 'Alice (drawer) received word: ' + wordForA);
  ok(stateA && stateA.state === 'playing', 'game started (state=playing)');
  ok(stateA && stateA.totalRounds === 2, 'auto rounds = players count (2) when set to Auto');

  // word length shown for guessers (no more suggestion options)
  let bobState = await reqState(b);
  ok(stateA.wordLength === wordForA.length, 'gameStart reports word length (' + stateA.wordLength + ' letters)');
  ok(typeof bobState.wordLength === 'number' && bobState.wordLength === wordForA.length, 'requestState reports word length for guesser');
  ok(!stateA.options && !bobState.options, 'no word suggestion options sent');

  // stamp stroke relay
  const stampId = 'st1';
  let bobGotStamp = false;
  let bobGotStroke = false;
  b.on('drawEvent', (d) => {
    if (d.id === stampId) bobGotStroke = true;
    if (d.id === stampId && d.tool === 'stamp' && d.stamp) bobGotStamp = true;
  });
  a.emit('drawEvent', { strokeId: stampId, points: [[300, 300]], tool: 'stamp', color: '#ff5a8a', size: 12, stamp: '⭐', end: true });
  await wait(400);
  ok(bobGotStroke, 'stamp drawEvent relayed');
  ok(bobGotStamp, 'stamp field preserved in relay');

  // spectator join mid-game
  const c = mk();
  let carolRes = null;
  c.emit('joinRoom', { code: roomCode, name: 'Carol', avatar: '🐸', pid: 'c-pid' }, (res) => (carolRes = res));
  await wait(400);
  ok(carolRes && carolRes.ok && carolRes.spectator === true, 'mid-game join becomes spectator');

  // spectator cannot draw
  let cDrew = false;
  c.on('drawEvent', (d) => (cDrew = true));
  c.emit('drawEvent', { strokeId: 'sHACK', points: [[0, 0], [5, 5]], tool: 'brush', color: '#fff', size: 4, end: true });
  await wait(300);
  ok(!cDrew, 'spectator strokes rejected');

  let stateA2 = await reqState(a);
  const carolEntry = (stateA2.players || []).find((p) => p.name === 'Carol');
  ok(carolEntry && carolEntry.spectator === true, 'Carol flagged as spectator in state');

  // Bob guesses correctly
  let bobCorrect = false;
  b.on('chatMessage', (msg) => {
    if (msg.type === 'correct' && msg.name === 'Bob') bobCorrect = true;
  });
  b.emit('guess', wordForA);
  await wait(400);
  ok(bobCorrect, 'Bob guessed correctly, got correct message');

  // spectator guess is chat only (never correct / never ends round)
  let carolGuessType = null;
  c.on('chatMessage', (msg) => {
    if (msg.name === 'Carol') carolGuessType = msg.type;
  });
  c.emit('guess', wordForA);
  await wait(400);
  ok(carolGuessType === 'chat', 'spectator guess treated as chat, type=' + carolGuessType);

  // like/dislike rating at round end
  let aliceRating = null;
  a.on('ratingUpdate', (d) => (aliceRating = d));
  for (let i = 0; i < 20; i++) {
    const st = await reqState(a);
    if (st && st.state === 'roundEnd') break;
    await wait(400);
  }
  await wait(300);
  b.emit('rateDrawing', 'like');
  await wait(300);
  ok(aliceRating && aliceRating.likes === 1 && aliceRating.dislikes === 0, 'Bob rating like broadcast (likes=1)');
  b.emit('rateDrawing', 'dislike');
  await wait(300);
  ok(aliceRating && aliceRating.likes === 0 && aliceRating.dislikes === 1, 'rating switch to dislike (dislikes=1)');
  b.emit('rateDrawing', 'dislike');
  await wait(300);
  ok(aliceRating && aliceRating.likes === 0 && aliceRating.dislikes === 0, 'rating toggled off (0/0)');
  const drawerRatingBefore = aliceRating;
  a.emit('rateDrawing', 'like');
  await wait(300);
  ok(drawerRatingBefore && aliceRating && aliceRating.likes === drawerRatingBefore.likes, 'drawer cannot rate own drawing');

  a.disconnect();
  b.disconnect();
  c.disconnect();

  /* ───── Room B: hint + reconnect (non-host drawer) ───── */
  const d = mk();
  const e = mk();
  await wait(300);
  const daveCode = await new Promise((resolve, reject) => {
    d.emit('createRoom', { name: 'Dave', avatar: '🦊', pid: 'd-pid' }, (res) => (res && res.ok ? resolve(res.roomCode) : reject(new Error('create failed'))));
  });
  e.emit('joinRoom', { code: daveCode, name: 'Eve', avatar: '🦄', pid: 'e-pid' }, (res) => {});
  await wait(400);

  let daveWord = null;
  let eveWord = null;
  d.on('word', (dd) => (daveWord = dd.word));
  e.on('word', (dd) => (eveWord = dd.word));
  d.emit('startGame');
  await wait(400);

  let eveHint = null;
  e.on('hint', (hh) => (eveHint = hh));
  await wait(7000);
  ok(eveHint && eveHint.letter === daveWord.charAt(0).toUpperCase(), 'hint reveals first letter (' + (eveHint ? eveHint.letter : 'none') + ' vs ' + daveWord.charAt(0).toUpperCase() + ')');
  ok(eveHint && eveHint.wordLength === daveWord.length, 'hint includes word length');

  // Eve guesses correctly to finish round 1 fast; round 2 makes Eve the drawer
  e.emit('guess', daveWord);
  await wait(1200);
  for (let i = 0; i < 25; i++) {
    const st = await reqState(d);
    if (st && st.state === 'playing' && st.round === 2) break;
    await wait(500);
  }
  await wait(300);
  ok(!!eveWord, 'Eve became drawer in round 2 (word: ' + (eveWord || 'none') + ')');

  // reconnect: Eve (drawer, non-host) disconnects then returns with same pid
  let daveGotBack = false;
  d.on('systemMessage', (m) => {
    if (m.text.includes('came back')) daveGotBack = true;
  });
  e.disconnect();
  await wait(300);
  const e2 = mk();
  let reRes = null;
  e2.emit('reconnect', { pid: 'e-pid', name: 'Eve', avatar: '🦄' }, (res) => (reRes = res));
  await wait(400);
  ok(reRes && reRes.ok && reRes.roomCode === daveCode, 'reconnect restored Eve to room ' + (reRes ? reRes.roomCode : 'none'));
  let e2State = await reqState(e2);
  ok(e2State.state === 'playing' && e2State.drawerId === e2.id, 'reconnected drawer reattached as drawer');
  ok(e2State.word === eveWord, 'reconnected drawer receives word again');
  await wait(300);
  ok(daveGotBack, 'others notified of reconnection');

  e2.disconnect();
  d.disconnect();

  /* ───── Room C: host leaving closes the lobby ───── */
  const f = mk();
  const g = mk();
  await wait(300);
  const frankCode = await new Promise((resolve, reject) => {
    f.emit('createRoom', { name: 'Frank', avatar: '🐼', pid: 'f-pid' }, (res) => (res && res.ok ? resolve(res.roomCode) : reject(new Error('create failed'))));
  });
  g.emit('joinRoom', { code: frankCode, name: 'Gina', avatar: '🌟', pid: 'g-pid' }, (res) => {});
  await wait(400);

  let ginaClosed = null;
  g.on('roomClosed', (d) => (ginaClosed = d));
  f.disconnect();
  await wait(500);
  ok(!!ginaClosed, 'host disconnect broadcasts roomClosed to players');
  let ginaState = await reqState(g);
  ok(!ginaState || ginaState.state === 'none', 'room gone after host left (no state)');

  f.close();
  g.close();
  server.kill();
} catch (err) {
  console.error('ERROR', err);
  server.kill();
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(results.every((r) => r.pass) ? 0 : 1);