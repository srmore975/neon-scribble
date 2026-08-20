import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import path from 'path';
import { pickWord, CATEGORY_KEYS } from './words.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'build')));
app.use('/vendor/socket.io', express.static(path.join(__dirname, '..', 'node_modules', 'socket.io', 'client-dist')));

app.get('/health', (req, res) => res.json({ ok: true }));

const ROUND_TIME = Number(process.env.ROUND_TIME) || 80;
const HINT_DELAY = Number(process.env.HINT_DELAY) || ROUND_TIME - 30;
const MIN_PLAYERS = 2;
const OFFLINE_REMOVE_MS = 45000;
const DRAWER_GRACE_MS = 8000;

const rooms = new Map();

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function nextRoomId() {
  let code;
  do {
    code = makeCode();
  } while (rooms.has(code));
  return code;
}

function findRoomForSocket(socket) {
  for (const room of rooms.values()) {
    if (room.players.has(socket.id)) return room;
  }
  return null;
}

function findRoomByPid(pid) {
  for (const room of rooms.values()) {
    for (const p of room.players.values()) {
      if (p.pid === pid) return { room, player: p };
    }
  }
  return null;
}

function broadcast(room, event, payload, exceptId = null) {
  room.players.forEach((p, id) => {
    if (id === exceptId || p.offline) return;
    io.to(id).emit(event, payload);
  });
}

function serializePlayers(room) {
  return [...room.players.values()].map((p) => ({
    id: p.id,
    name: p.name,
    score: p.score,
    guessed: room.state === 'playing' ? p.guessed : false,
    isDrawer: room.drawerId === p.id,
    spectator: !!p.spectator,
    offline: !!p.offline,
    avatar: p.avatar,
  }));
}

function sendRoomState(room) {
  broadcast(room, 'roomState', {
    players: serializePlayers(room),
    hostId: room.hostId,
    state: room.state,
    category: room.category,
    rounds: room.rounds,
  });
}

function closeRoom(room, reason) {
  broadcast(room, 'roomClosed', { reason });
  clearInterval(room.timer);
  clearTimeout(room.endTimer);
  clearTimeout(room._drawerEndTimer);
  room.players.forEach((p) => {
    clearTimeout(p._rmTimer);
    if (p.socket) p.socket.disconnect(true);
  });
  rooms.delete(room.id);
}

function removePlayer(room, id) {
  const player = room.players.get(id);
  if (!player) return;
  room.players.delete(id);
  if (player) broadcast(room, 'systemMessage', { text: `${player.name} left the room.` });

  if (room.players.size === 0) {
    clearInterval(room.timer);
    clearTimeout(room.endTimer);
    clearTimeout(room._drawerEndTimer);
    rooms.delete(room.id);
    return;
  }

  if (room.hostId === id) {
    const next = [...room.players.keys()][0];
    room.hostId = next;
  }
  room.drawOrder = room.drawOrder.filter((pid) => room.players.has(pid) && !room.players.get(pid).offline);
  sendRoomState(room);
}

function endRound(room) {
  clearInterval(room.timer);
  room.timer = null;
  clearTimeout(room._drawerEndTimer);
  room.state = 'roundEnd';
  const drawer = room.players.get(room.drawerId);
  const correctGuessers = [...room.players.values()].filter((p) => p.guessed && p.id !== room.drawerId && !p.offline);
  if (drawer && !drawer.offline) {
    drawer.score += correctGuessers.length * 10;
  }
  const scores = [...room.players.values()].map((p) => ({ id: p.id, name: p.name, score: p.score }));
  broadcast(room, 'roundEnd', {
    word: room.word,
    scores,
    correctGuessers: correctGuessers.map((p) => ({ id: p.id, name: p.name })),
    drawerName: drawer ? drawer.name : 'Unknown',
    timeLeft: room.timeLeft,
  });
  room.endTimer = setTimeout(() => {
    if (!rooms.has(room.id)) return;
    room.round++;
    if (room.round > room.totalRounds) {
      gameOver(room);
    } else {
      startRound(room);
    }
  }, 6000);
  broadcastRating(room);
}

function broadcastRating(room) {
  const ratings = room.ratings || {};
  let likes = 0;
  let dislikes = 0;
  for (const v of Object.values(ratings)) {
    if (v === 'like') likes++;
    else dislikes++;
  }
  io.to(room.id).emit('ratingUpdate', { likes, dislikes, ratings });
}

function gameOver(room) {
  clearTimeout(room.endTimer);
  room.state = 'gameOver';
  const standings = [...room.players.values()]
    .filter((p) => !p.spectator)
    .map((p) => ({ id: p.id, name: p.name, score: p.score }))
    .sort((a, b) => b.score - a.score);
  broadcast(room, 'gameEnd', { standings });
  setTimeout(() => {
    if (rooms.has(room.id) && room.players.size >= MIN_PLAYERS) {
      resetRoom(room);
    }
  }, 10000);
}

function resetRoom(room) {
  room.state = 'lobby';
  room.round = 0;
  room.ratings = {};
  room.drawerId = null;
  room.word = null;
  room.strokes = [];
  room.hintSent = false;
  room.timeLeft = 0;
  room.players.forEach((p) => {
    p.score = 0;
    p.guessed = false;
    p.spectator = false;
  });
  room.drawOrder = [...room.players.keys()];
  broadcast(room, 'resetGame');
  sendRoomState(room);
}

function startRound(room) {
  const order = room.drawOrder.filter((id) => room.players.has(id) && !room.players.get(id).offline);
  if (order.length === 0) return resetRoom(room);
  room.drawerId = order[(room.round - 1) % order.length];
  room.word = pickWord(room.category, room.usedWords);
  room.usedWords.add(room.word);
  room.state = 'playing';
  room.timeLeft = ROUND_TIME;
  room.strokes = [];
  room.hintSent = false;
  room.ratings = {};
  room.players.forEach((p) => (p.guessed = false));

  broadcast(room, 'gameStart', {
    round: room.round,
    totalRounds: room.totalRounds,
    drawerId: room.drawerId,
    time: ROUND_TIME,
    category: room.category,
    wordLength: room.word.length,
  });

  const drawer = room.players.get(room.drawerId);
  if (drawer && !drawer.offline) {
    io.to(room.drawerId).emit('word', { word: room.word });
    io.to(room.drawerId).emit('systemMessage', { text: `You are drawing the word: ${room.word}` });
  }
  broadcast(room, 'systemMessage', { text: `${drawer ? drawer.name : 'A player'} is drawing...` }, room.drawerId);

  sendRoomState(room);

  clearInterval(room.timer);
  room.timer = setInterval(() => {
    if (room.state !== 'playing') return;
    room.timeLeft--;
    io.to(room.id).emit('time', { time: room.timeLeft });

    if (!room.hintSent && room.timeLeft <= HINT_DELAY) {
      room.hintSent = true;
      io.to(room.id).emit('hint', { letter: room.word.charAt(0).toUpperCase(), wordLength: room.word.length });
    }

    if (room.timeLeft <= 0) {
      endRound(room);
    }
  }, 1000);
}

function startGame(room, hostId) {
  room.drawOrder = [...room.players.keys()].filter((id) => !room.players.get(id).offline);
  room.round = 1;
  room.totalRounds = room.rounds > 0 ? Math.min(10, room.rounds) : Math.max(room.drawOrder.length, 2);
  room.usedWords = new Set();
  room.players.forEach((p) => {
    p.score = 0;
    p.guessed = false;
    p.spectator = false;
  });
  startRound(room);
}

function normalize(s) {
  return s.toLowerCase().trim().replace(/[^a-z0-9 ]/g, '');
}

function handleGuess(room, socket, raw) {
  const guess = normalize(raw);
  if (!guess) return;
  const player = room.players.get(socket.id);
  if (!player || room.state !== 'playing' || player.spectator) {
    broadcast(room, 'chatMessage', { type: 'chat', id: socket.id, name: player ? player.name : '?', text: raw, isDrawer: false });
    return;
  }
  const isDrawer = room.drawerId === socket.id;
  if (isDrawer) {
    broadcast(room, 'chatMessage', { type: 'chat', id: socket.id, name: player.name, text: raw, isDrawer: true });
    return;
  }
  const correct = normalize(room.word) === guess;
  if (correct && !player.guessed) {
    player.guessed = true;
    const points = 100 + room.timeLeft;
    player.score += points;
    broadcast(room, 'chatMessage', {
      type: 'correct',
      id: socket.id,
      name: player.name,
      text: raw,
      points,
      guessedWord: room.word,
    });
    broadcast(room, 'playerGuessed', { id: socket.id, name: player.name, points, score: player.score });
    sendRoomState(room);
    const allGuessed = [...room.players.values()].every((p) => p.id === room.drawerId || p.spectator || p.offline || p.guessed);
    if (allGuessed && room.players.size > 1) {
      setTimeout(() => endRound(room), 1200);
    }
  } else {
    broadcast(room, 'chatMessage', { type: 'guess', id: socket.id, name: player.name, text: raw, isDrawer: false });
  }
}

function createRoom(name, avatar, pid) {
  const id = nextRoomId();
  const room = {
    id,
    hostId: null,
    players: new Map(),
    state: 'lobby',
    round: 0,
    totalRounds: 0,
    drawerId: null,
    word: null,
    usedWords: new Set(),
    drawOrder: [],
    strokes: [],
    timeLeft: 0,
    timer: null,
    endTimer: null,
    category: 'all',
    rounds: 0,
    hintSent: false,
    ratings: {},
  };
  rooms.set(id, room);
  return room;
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ name, avatar, pid }, cb) => {
    const cleanName = (name || '').trim().slice(0, 16) || 'Player';
    const room = createRoom(cleanName, avatar, pid);
    socket.join(room.id);
    room.hostId = socket.id;
    room.players.set(socket.id, {
      id: socket.id, pid: pid || socket.id, name: cleanName, score: 0, guessed: false,
      spectator: false, offline: false, socket, avatar: avatar || '🐱',
    });
    room.drawOrder = [socket.id];
    cb({ ok: true, roomCode: room.id, hostId: room.hostId });
  });

  socket.on('joinRoom', ({ code, name, avatar, pid }, cb) => {
    const roomCode = (code || '').toUpperCase().trim();
    const room = rooms.get(roomCode);
    const cleanName = (name || '').trim().slice(0, 16) || 'Player';
    if (!room) return cb({ ok: false, error: 'Room not found.' });
    if (room.players.size >= 8) return cb({ ok: false, error: 'Room is full.' });

    const spectator = room.state !== 'lobby';
    socket.join(roomCode);
    room.players.set(socket.id, {
      id: socket.id, pid: pid || socket.id, name: cleanName, score: 0, guessed: false,
      spectator, offline: false, socket, avatar: avatar || '🐱',
    });
    if (!spectator) room.drawOrder = [...room.players.keys()];
    broadcast(room, 'systemMessage', { text: spectator ? `${cleanName} joined as a spectator 👀` : `${cleanName} joined the room.` });
    sendRoomState(room);
    cb({ ok: true, roomCode, hostId: room.hostId, state: room.state, spectator });
  });

  socket.on('reconnect', ({ pid, name, avatar }, cb) => {
    const found = findRoomByPid(pid);
    if (!found) return cb({ ok: false });
    const { room, player } = found;
    if (player.offline === false && player.socket === socket) return cb({ ok: true, roomCode: room.id, hostId: room.hostId, state: room.state });
    const oldId = player.id;
    clearTimeout(player._rmTimer);
    room.players.delete(oldId);
    if (room.drawerId === oldId) room.drawerId = socket.id;
    room.drawOrder = room.drawOrder.map((id) => (id === oldId ? socket.id : id));
    player.id = socket.id;
    player.socket = socket;
    player.offline = false;
    player.name = name || player.name;
    player.avatar = avatar || player.avatar;
    room.players.set(socket.id, player);
    socket.join(room.id);
    if (room.state === 'playing' && room.drawerId === socket.id) {
      clearTimeout(room._drawerEndTimer);
      io.to(socket.id).emit('word', { word: room.word });
    }
    broadcast(room, 'systemMessage', { text: `${player.name} came back! 🎈` });
    sendRoomState(room);
    cb({ ok: true, roomCode: room.id, hostId: room.hostId, state: room.state });
  });

  socket.on('startGame', () => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    if (room.hostId !== socket.id) return;
    if (room.state !== 'lobby') return;
    const active = [...room.players.values()].filter((p) => !p.offline).length;
    if (active < MIN_PLAYERS) return;
    startGame(room, socket.id);
  });

  socket.on('setCategory', (cat) => {
    const room = findRoomForSocket(socket);
    if (!room || room.state !== 'lobby' || room.hostId !== socket.id) return;
    if (CATEGORY_KEYS.includes(cat)) {
      room.category = cat;
      sendRoomState(room);
    }
  });

  socket.on('setRounds', (n) => {
    const room = findRoomForSocket(socket);
    if (!room || room.state !== 'lobby' || room.hostId !== socket.id) return;
    const val = Math.max(0, Math.min(10, parseInt(n, 10) || 0));
    room.rounds = val;
    sendRoomState(room);
  });

  socket.on('guess', (text) => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    handleGuess(room, socket, String(text).slice(0, 200));
  });

  socket.on('chat', (text) => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    const player = room.players.get(socket.id);
    broadcast(room, 'chatMessage', {
      type: 'chat',
      id: socket.id,
      name: player ? player.name : '?',
      text: String(text).slice(0, 300),
      isDrawer: room.drawerId === socket.id,
    });
  });

  socket.on('rateDrawing', (rating) => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player || room.state !== 'roundEnd' || room.drawerId === socket.id) return;
    const r = String(rating);
    if (r !== 'like' && r !== 'dislike') return;
    if (room.ratings[socket.id] === r) delete room.ratings[socket.id];
    else room.ratings[socket.id] = r;
    broadcastRating(room);
  });

  socket.on('drawEvent', (data) => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    if (room.state !== 'playing' || room.drawerId !== socket.id) return;
    const stroke = {
      id: String(data.strokeId || 's'),
      points: Array.isArray(data.points) ? data.points : [],
      tool: data.tool || 'brush',
      color: data.color || '#ff5a8a',
      size: Math.max(1, Math.min(60, Number(data.size) || 6)),
      stamp: data.stamp,
      end: !!data.end,
    };
    const existing = room.strokes.find((s) => s.id === stroke.id);
    if (existing) {
      existing.points.push(...stroke.points);
      if (stroke.end) existing.end = true;
    } else {
      room.strokes.push(stroke);
    }
    broadcast(room, 'drawEvent', stroke, socket.id);
  });

  socket.on('undo', () => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    if (room.state !== 'playing' || room.drawerId !== socket.id) return;
    room.strokes.pop();
    broadcast(room, 'undo');
  });

  socket.on('clearCanvas', () => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    if (room.state !== 'playing' || room.drawerId !== socket.id) return;
    room.strokes = [];
    broadcast(room, 'clearCanvas');
  });

  socket.on('requestState', (cb) => {
    const room = findRoomForSocket(socket);
    if (!room) return cb && cb({ state: 'none' });
    if (room.state === 'playing') {
      const player = room.players.get(socket.id);
      cb({
        state: 'playing',
        strokes: room.strokes,
        round: room.round,
        totalRounds: room.totalRounds,
        drawerId: room.drawerId,
        time: room.timeLeft,
        players: serializePlayers(room),
        category: room.category,
        rounds: room.rounds,
        word: room.drawerId === socket.id ? room.word : null,
        wordLength: room.word ? room.word.length : 0,
      });
    } else {
      cb({
        state: room.state,
        players: serializePlayers(room),
        hostId: room.hostId,
        round: room.round,
        totalRounds: room.totalRounds,
        category: room.category,
        rounds: room.rounds,
      });
    }
  });

  socket.on('disconnect', () => {
    const room = findRoomForSocket(socket);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;
    const wasDrawer = room.drawerId === socket.id;
    const wasHost = room.hostId === socket.id;

    if (wasHost) {
      closeRoom(room, 'host-left');
      return;
    }

    player.offline = true;
    player.socket = null;
    broadcast(room, 'systemMessage', { text: `${player.name} went offline... waiting a bit.` });

    clearTimeout(player._rmTimer);
    player._rmTimer = setTimeout(() => {
      const cur = room.players.get(player.id);
      if (cur && cur.offline) {
        removePlayer(room, player.id);
      }
    }, OFFLINE_REMOVE_MS);

    if (room.state === 'playing' && wasDrawer) {
      clearTimeout(room._drawerEndTimer);
      room._drawerEndTimer = setTimeout(() => {
        const cur = room.players.get(room.drawerId);
        if (room.state === 'playing' && cur && cur.offline) endRound(room);
      }, DRAWER_GRACE_MS);
    }

    sendRoomState(room);
  });
});

httpServer.listen(PORT, () => {
  console.log(`Scribble Party - Word Guess Game running at http://localhost:${PORT}`);
});