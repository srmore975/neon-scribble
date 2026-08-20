import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';

const PORT = 3202;
const server = spawn(process.execPath, ['server/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT },
  stdio: 'ignore',
});
const url = `http://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clickEl = (p, sel) => p.evaluate((s) => document.querySelector(s).click(), sel);

const rects = async (p) =>
  p.evaluate(() => {
    const out = {};
    ['topbar', 'players-panel', 'board-wrap', 'chat-panel', 'toolbar', 'word-letters', 'game-screen'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const r = el.getBoundingClientRect();
      out[id] = { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom, display: getComputedStyle(el).display };
    });
    return out;
  });

const overlaps = (a, b) => a && b && !(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y);

try {
  await wait(1500);
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
    headless: 'new',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });

  // ── Desktop 1280x800 ──
  const d = await browser.newPage();
  await d.setViewport({ width: 1280, height: 800 });
  await d.goto(url, { waitUntil: 'networkidle2' });
  await wait(1200);
  await d.type('#input-name', 'Alice');
  await clickEl(d, '#btn-create');
  await wait(700);
  const dctx = await browser.createBrowserContext();
  const d2 = await dctx.newPage();
  await d2.setViewport({ width: 1280, height: 800 });
  await d2.goto(url, { waitUntil: 'networkidle2' });
  await wait(1200);
  await d2.type('#input-name', 'Bob');
  const code = await d.evaluate(() => document.getElementById('lobby-code').textContent);
  await d2.type('#input-room', code);
  await clickEl(d2, '#btn-join');
  await wait(700);
  await clickEl(d, '#btn-start');
  await wait(1600);

  const dr = await rects(d);
  const dgr = await rects(d2);
  console.log('== DESKTOP (1280x800) ==');
  console.log('drawer:', JSON.stringify(dr));
  console.log('guesser:', JSON.stringify(dgr));
  const conflicts = [];
  if (overlaps(dr['players-panel'], dr['board-wrap'])) conflicts.push('players-panel x board-wrap');
  if (overlaps(dr['chat-panel'], dr['board-wrap'])) conflicts.push('chat-panel x board-wrap');
  if (overlaps(dr['topbar'], dr['board-wrap'])) conflicts.push('topbar x board-wrap');
  if (overlaps(dr['toolbar'], dr['board-wrap'])) conflicts.push('toolbar x board-wrap');
  console.log('DESKTOP conflicts:', conflicts.length ? conflicts.join(', ') : 'NONE');

  // ── Mobile 390x844 ──
  const mctx2 = await browser.createBrowserContext();
  const m = await mctx2.newPage();
  await m.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await m.goto(url, { waitUntil: 'networkidle2' });
  await wait(1200);
  await m.type('#input-name', 'Mia');
  await clickEl(m, '#btn-create');
  await wait(700);
  const mctx = await browser.createBrowserContext();
  const m2 = await mctx.newPage();
  await m2.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await m2.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await m2.goto(url, { waitUntil: 'networkidle2' });
  await wait(1200);
  await m2.type('#input-name', 'Max');
  const mcode = await m.evaluate(() => document.getElementById('lobby-code').textContent);
  await m2.type('#input-room', mcode);
  await clickEl(m2, '#btn-join');
  await wait(700);
  await clickEl(m, '#btn-start');
  await wait(1600);

  const mr = await rects(m);
  const mgr = await rects(m2);
  console.log('== MOBILE (390x844) ==');
  console.log('drawer:', JSON.stringify(mr));
  console.log('guesser:', JSON.stringify(mgr));
  const mconf = [];
  if (overlaps(mr['players-panel'], mr['chat-panel'])) mconf.push('players x chat');
  if (overlaps(mr['topbar'], mr['board-wrap'])) mconf.push('topbar x board');
  if (overlaps(mr['toolbar'], mr['chat-panel'])) mconf.push('toolbar x chat');
  if (overlaps(mr['topbar'], mr['board-wrap'])) mconf.push('topbar x board');
  console.log('MOBILE conflicts:', mconf.length ? mconf.join(', ') : 'NONE');

  await mctx.close();
  await mctx2.close();
  await dctx.close();
  await browser.close();
  server.kill();
} catch (e) {
  console.error('ERROR:', e.message);
  server.kill();
}