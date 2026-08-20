import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';

const PORT = 3200;
const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT },
  stdio: 'ignore',
});

const url = `http://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (cond, label) => {
  results.push(!!cond);
  console.log((cond ? 'PASS' : 'FAIL') + ' | ' + label);
};

const errors = [];
const step = (m) => console.log('[step]', m);

async function withTimeout(p, label, ms = 25000) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT: ' + label)), ms)),
  ]);
}

const clickEl = (p, sel) => p.evaluate((s) => document.querySelector(s).click(), sel);

try {
  await wait(1500);

  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--window-size=1280,800',
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
  await wait(1500);

  // 1. Page loaded, home screen visible, no JS errors
  const homeVisible = await page.evaluate(() => document.getElementById('home-screen').classList.contains('active'));
  ok(homeVisible, 'home screen visible');
  const canvasMounted = await page.evaluate(() => !!document.querySelector('#board-canvas'));
  ok(canvasMounted, '2D board canvas mounted');
  ok(errors.length === 0, 'no page errors on load: ' + errors.join(' | '));

  // 1b. Avatar picker present on home
  const avatarChoices = await page.evaluate(() => document.querySelectorAll('.avatar-choice').length);
  ok(avatarChoices === 10, 'avatar picker has 10 choices: ' + avatarChoices);

  // 2. 2D canvas context working?
  const ctxOk = await page.evaluate(() => {
    const cv = document.querySelector('#board-canvas');
    return cv && cv.getContext('2d') ? '2d' : 'none';
  });
  ok(ctxOk === '2d', '2d drawing context available: ' + ctxOk);

  // 2b. Nickname persistence: typed name is stored and pre-filled on reload
  await page.type('#input-name', 'Persist');
  const storedName = await page.evaluate(() => localStorage.getItem('ddp_name'));
  ok(storedName === 'Persist', 'nickname stored on typing: ' + storedName);
  await page.reload({ waitUntil: 'networkidle2' });
  await wait(800);
  const prefill = await page.evaluate(() => document.getElementById('input-name').value);
  ok(prefill === 'Persist', 'nickname restored on reload: ' + prefill);
  await page.evaluate(() => { document.getElementById('input-name').value = ''; });

  // 3. Create a room
  await page.type('#input-name', 'Alice');
  await clickEl(page, '#btn-create');
  await wait(800);
  const lobbyCode = await page.evaluate(() => document.getElementById('lobby-code').textContent);
  ok(lobbyCode.length === 4, 'room created, lobby shown, code=' + lobbyCode);
  ok(errors.length === 0, 'no errors after create: ' + errors.join(' | '));

  // 3b. Category chips render in lobby
  const catChips = await page.evaluate(() => document.querySelectorAll('.cat-chip').length);
  ok(catChips === 9, 'category row has 9 chips');

  // 3c. Rounds selector renders, host can change it
  const roundChips = await page.evaluate(() => document.querySelectorAll('#rounds-row .round-chip').length);
  ok(roundChips === 11, 'rounds selector has 11 options (Auto + 1-10)');
  await clickEl(page, '#rounds-row .round-chip:nth-child(4)');
  await wait(300);
  const roundActive = await page.evaluate(() => document.querySelector('#rounds-row .round-chip.active')?.textContent);
  ok(roundActive === '3', 'host selected 3 rounds (active: ' + roundActive + ')');
  await clickEl(page, '#rounds-row .round-chip:nth-child(1)');
  await wait(300);
  const roundAuto = await page.evaluate(() => document.querySelector('#rounds-row .round-chip.active')?.textContent);
  ok(roundAuto === 'Auto', 'host switched rounds back to Auto');

  // 4. Second player joins (isolated context = separate browser storage)
  const ctx = await browser.createBrowserContext();
  const page2 = await ctx.newPage();
  await page2.setViewport({ width: 1280, height: 800 });
  page2.on('pageerror', (e) => errors.push(String(e)));
  await page2.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
  await wait(1200);
  await page2.type('#input-name', 'Bob');
  await page2.type('#input-room', lobbyCode);
  await clickEl(page2, '#btn-join');
  await wait(800);
  const bLobby = await page2.evaluate(() => document.getElementById('lobby-screen').classList.contains('active'));
  ok(bLobby, 'Bob reached lobby');

  // 4b. Copy room code button works
  await clickEl(page, '#btn-copy-lobby');
  await wait(300);
  const copiedClass = await page.evaluate(() => document.getElementById('btn-copy-lobby').classList.contains('copied'));
  ok(copiedClass, 'copy room code button works (copied state shown)');

  // 4c. Invite link button works
  await clickEl(page, '#btn-invite');
  await wait(300);
  const inviteCopied = await page.evaluate(() => document.getElementById('btn-invite').classList.contains('copied'));
  ok(inviteCopied, 'invite link copy works');

  // 5. Host starts game
  step('clicking start');
  const startDisabled = await page.evaluate(() => document.getElementById('btn-start').disabled);
  ok(!startDisabled, 'start button enabled with 2 players');
  await withTimeout(clickEl(page, '#btn-start'), 'click start');
  step('start clicked, waiting');
  await wait(1500);
  step('checking drawer state');

  const aIsDrawer = await page.evaluate(() => {
    const w = document.getElementById('word-banner').textContent;
    const tb = document.getElementById('toolbar');
    return { banner: w, toolbar: !tb.classList.contains('hidden-toolbar') };
  });
  ok(aIsDrawer.toolbar, 'drawer (Alice) has toolbar');
  ok(aIsDrawer.banner.includes('You are drawing'), 'drawer sees word banner');
  step('Alice word: ' + aIsDrawer.banner);

  const bToolbarHidden = await page2.evaluate(() => document.getElementById('toolbar').classList.contains('hidden-toolbar'));
  ok(bToolbarHidden, 'guesser (Bob) toolbar hidden');

  // 5b. Stamp tool button + custom color picker present for drawer
  const stampTool = await page.evaluate(() => !!document.querySelector('.tool-btn[data-tool="stamp"]'));
  ok(stampTool, 'stamp tool button present');
  const hasPicker = await page.evaluate(() => !!document.getElementById('color-picker'));
  ok(hasPicker, 'custom color picker present');

  // 5c. Leaderboard box with chat in the right panel
  const lbRows = await page.evaluate(() => document.querySelectorAll('.lb-row').length);
  ok(lbRows === 2, 'leaderboard box shows players: ' + lbRows);
  const lbInsideChat = await page.evaluate(() => !!document.querySelector('#chat-panel #leaderboard'));
  ok(lbInsideChat, 'leaderboard is inside the chat box');

  // 5c. Word letter blanks shown for guesser, hidden for drawer
  const lettersVisible = await page2.evaluate(() => {
    const el = document.getElementById('word-letters');
    return !el.classList.contains('hidden') && el.children.length > 0;
  });
  ok(lettersVisible, 'Bob sees word letter blanks');
  const lettersHiddenAlice = await page.evaluate(() => document.getElementById('word-letters').classList.contains('hidden'));
  ok(lettersHiddenAlice, 'drawer (Alice) word letters hidden');
  const lettersShown = await page2.evaluate(() => document.querySelectorAll('#word-letters span:not(.letters-count)').length);
  ok(lettersShown > 0, 'word length blanks rendered: ' + lettersShown);
  const lettersCountText = await page2.evaluate(() => document.querySelector('#word-letters .letters-count').textContent);
  ok(lettersCountText.includes('letters'), 'letter count shown: ' + lettersCountText);

  // 6. Alice draws a stroke via pointer events on the board canvas
  const drawOk = await page.evaluate(() => {
    const canvas = document.querySelector('#board-canvas');
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    function fire(type, x, y, button = 0) {
      canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button, bubbles: true, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    }
    fire('pointerdown', cx - 100, cy - 50);
    fire('pointermove', cx - 50, cy - 20);
    fire('pointermove', cx, cy);
    fire('pointermove', cx + 50, cy + 20);
    fire('pointerup', cx + 60, cy + 30);
    return true;
  });
  ok(drawOk, 'simulated draw stroke');

  await wait(1200);

  // 7. Bob's board should show non-blank content
  const bobBoardData = await page2.evaluate(() => {
    const b = window.__game.board;
    const c = document.createElement('canvas');
    c.width = b.canvas.width;
    c.height = b.canvas.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(b.canvas, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 3; i < d.length; i += 40) {
      const r = d[i], g = d[i + 1], bl = d[i + 2];
      if (r > 20 || g > 20 || bl > 20) lit++;
    }
    return { strokes: b.strokes.length, lit };
  });
  ok(bobBoardData.strokes >= 1 && bobBoardData.lit > 50, 'Bob received and rendered the stroke (strokes=' + bobBoardData.strokes + ', lit=' + bobBoardData.lit + ')');

  // 8. Alice draws a few more strokes then undo/clear
  await page.evaluate(() => {
    const g = window.__game;
    g.board.setColor('#ff2bd6');
    g.board.setTool('glow');
    g.board.startStroke(0.3, 0.3);
    g.board.moveStroke(0.5, 0.5);
    g.board.endStroke();
    g.board.startStroke(0.7, 0.7);
    g.board.endStroke();
  });
  await wait(600);
  const undoOk = await page.evaluate(() => {
    document.getElementById('btn-undo').click();
    return true;
  });
  await wait(600);
  const bobStrokesAfterUndo = await page2.evaluate(() => window.__game.board.strokes.length);
  ok(bobStrokesAfterUndo === 2, 'undo synced (Bob sees 2 strokes): ' + bobStrokesAfterUndo);

  await page.evaluate(() => {
    document.getElementById('btn-clear').click();
  });
  await wait(600);
  const bobStrokesAfterClear = await page2.evaluate(() => window.__game.board.strokes.length);
  ok(bobStrokesAfterClear === 0, 'clear synced (Bob sees 0 strokes)');

  // 8b. Stamp tool places synced stamps
  await page.evaluate(() => {
    const g = window.__game;
    g.board.setTool('stamp');
    g.board.setStamp('⭐');
    g.board.startStroke(0.5, 0.5);
    g.board.startStroke(0.6, 0.3);
  });
  await wait(700);
  const bobStamps = await page2.evaluate(() => window.__game.board.strokes);
  ok(bobStamps.length === 2 && bobStamps.every((s) => s.tool === 'stamp' && s.stamp === '⭐'), 'stamp strokes synced to Bob (' + bobStamps.length + ')');

  // 9. Bob guesses the word by typing it in chat
  const word = await page.evaluate(() => window.__game.word);
  await page2.type('#chat-input', word);
  await page2.keyboard.press('Enter');
  await wait(900);
  const correctShown = await page2.evaluate(() => document.querySelectorAll('.chat-msg.correct').length > 0);
  ok(correctShown, 'correct guess highlighted in chat');
  const confettiCount = await page2.evaluate(() => document.querySelectorAll('.confetti-piece').length);
  ok(confettiCount > 0, 'confetti spawned on correct guess: ' + confettiCount);

  // 10. Round end overlay shows the word + like/dislike rating
  await wait(1500);
  const roundEndShown = await page2.evaluate((w) => {
    const oe = document.getElementById('round-end');
    return !oe.classList.contains('hidden') && document.getElementById('round-end-word').textContent === w;
  }, word);
  ok(roundEndShown, 'round end overlay reveals word: ' + word);

  const drawerRateDisabled = await page.evaluate(() => document.getElementById('btn-like').disabled);
  ok(drawerRateDisabled, 'drawer cannot rate own drawing');
  await clickEl(page2, '#btn-like');
  await wait(400);
  const likeCount = await page.evaluate(() => document.getElementById('like-count').textContent);
  ok(likeCount === '1', 'like registered on round end (likes=' + likeCount + ')');
  await clickEl(page2, '#btn-dislike');
  await wait(400);
  const dislikeCount = await page2.evaluate(() => document.getElementById('dislike-count').textContent);
  ok(dislikeCount === '1', 'rating switched to dislike (dislikes=' + dislikeCount + ')');

  // 11. Full game loop to game over (Bob draws next, Alice guesses)
  await wait(7000); // next round starts
  const nextRound = await page2.evaluate(() => {
    const label = document.getElementById('round-label').textContent;
    return label;
  });
  ok(nextRound.includes('ROUND 2'), 'second round started: ' + nextRound);

  const bobIsDrawerNow = await page2.evaluate(() => window.__game.isDrawer);
  ok(bobIsDrawerNow, 'Bob is drawer in round 2');

  // Bob draws, Alice guesses
  await page2.evaluate(() => {
    const b = window.__game.board;
    b.startStroke(0.4, 0.4);
    b.moveStroke(0.6, 0.6);
    b.endStroke();
  });
  await wait(600);
  const aliceWord2 = await page2.evaluate(() => window.__game.word);
  await page.type('#chat-input', aliceWord2);
  await page.keyboard.press('Enter');
  await wait(2000);

  // wait for game over after round 2
  await wait(9000);
  const gameOverShown = await page.evaluate(() => !document.getElementById('game-over').classList.contains('hidden'));
  ok(gameOverShown, 'game over podium shown');

  const podiumCount = await page.evaluate(() => document.querySelectorAll('.podium-item').length);
  ok(podiumCount === 2, 'podium shows 2 players');

  ok(errors.length === 0, 'no page errors across whole flow: ' + errors.join(' | '));

  await ctx.close();
  await browser.close();
  server.kill();
} catch (e) {
  console.error('ERROR:', e.message);
  server.kill();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} browser checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);