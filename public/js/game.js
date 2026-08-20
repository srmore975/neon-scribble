import { CRAYON_COLORS, STAMPS } from './board.js';

const AVATARS = ['🐱', '🐶', '🦊', '🐼', '🦄', '🐸', '🐙', '🦋', '🌟', '🎈'];
const CATEGORY_UI = [
  ['all', 'All'], ['animals', 'Animals'], ['food', 'Food'], ['nature', 'Nature'],
  ['objects', 'Objects'], ['people', 'People'], ['places', 'Places'], ['sports', 'Sports'], ['festive', 'Festive'],
];
const CONFETTI_COLORS = ['#ff5a8a', '#ffd93d', '#4ade80', '#5bc7ff', '#9b5de5', '#ff9f43', '#ff85c0'];

function hashColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return CRAYON_COLORS[h % CRAYON_COLORS.length];
}

function getPid() {
  let pid = localStorage.getItem('ddp_pid');
  if (!pid) {
    pid = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem('ddp_pid', pid);
  }
  return pid;
}

class Sfx {
  constructor() {
    this.ctx = null;
  }
  _ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    return this.ctx;
  }
  tone(freq, dur = 0.12, type = 'sine', gain = 0.08, when = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, ctx.currentTime + when);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + when + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(ctx.currentTime + when);
    osc.stop(ctx.currentTime + when + dur);
  }
  correct() {
    this.tone(660, 0.12, 'square', 0.07);
    this.tone(990, 0.14, 'square', 0.07, 0.12);
  }
  wrong() {
    this.tone(180, 0.15, 'sawtooth', 0.04);
  }
  start() {
    this.tone(520, 0.1, 'triangle', 0.06);
    this.tone(780, 0.12, 'triangle', 0.06, 0.1);
  }
  low() {
    this.tone(420, 0.08, 'square', 0.05);
  }
}

export class Game {
  constructor({ socket, board }) {
    this.socket = socket;
    this.board = board;
    this.sfx = new Sfx();

    this.myId = null;
    this.roomCode = null;
    this.hostId = null;
    this.state = 'home';
    this.players = new Map();
    this.round = 0;
    this.totalRounds = 0;
    this.isDrawer = false;
    this.isSpectator = false;
    this.word = null;
    this.canDraw = false;
    this.category = 'all';
    this.rounds = 0;
    this._drawing = false;
    this._countdown = null;
    this._roundEndLeft = 0;

    this.avatar = localStorage.getItem('ddp_avatar') || AVATARS[0];
    const params = new URLSearchParams(location.search);
    this._urlRoom = (params.get('room') || '').toUpperCase().trim();

    this._bindDom();
    this._bindBoard();
    this._bindSocket();
    this._buildToolbar();
    this.showScreen('home');
    this._maybeReconnect();
  }

  /* ─────────── DOM REFS ─────────── */

  _bindDom() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      app: $('app'),
      home: $('home-screen'),
      lobby: $('lobby-screen'),
      game: $('game-screen'),
      inputName: $('input-name'),
      inputRoom: $('input-room'),
      btnCreate: $('btn-create'),
      btnJoin: $('btn-join'),
      homeError: $('home-error'),
      avatarRow: $('avatar-row'),
      lobbyCode: $('lobby-code'),
      lobbySub: $('lobby-sub'),
      lobbyPlayers: $('lobby-players'),
      categoryRow: $('category-row'),
      roundsRow: $('rounds-row'),
      btnCopyLobby: $('btn-copy-lobby'),
      btnCopyGame: $('btn-copy-game'),
      btnInvite: $('btn-invite'),
      btnStart: $('btn-start'),
      btnLeaveLobby: $('btn-leave-lobby'),
      gameCode: $('game-code'),
      roundLabel: $('round-label'),
      wordBanner: $('word-banner'),
      wordLetters: $('word-letters'),
      timer: $('timer'),
      btnLeaveGame: $('btn-leave-game'),
      playerList: $('player-list'),
      panelHint: $('panel-hint'),
      chatMessages: $('chat-messages'),
      leaderboard: $('leaderboard'),
      leaderboardList: $('leaderboard-list'),
      chatForm: $('chat-form'),
      chatInput: $('chat-input'),
      toolbar: $('toolbar'),
      sizeSlider: $('size-slider'),
      colorRow: $('color-row'),
      colorPicker: $('color-picker'),
      stampRow: $('stamp-row'),
      btnUndo: $('btn-undo'),
      btnClear: $('btn-clear'),
      roundEnd: $('round-end'),
      roundEndWord: $('round-end-word'),
      roundEndCorrect: $('round-end-correct'),
      roundEndTimer: $('round-end-timer'),
      roundEndRate: $('round-end-rate'),
      btnLike: $('btn-like'),
      btnDislike: $('btn-dislike'),
      likeCount: $('like-count'),
      dislikeCount: $('dislike-count'),
      gameOver: $('game-over'),
      podium: $('podium'),
      btnPlayAgain: $('btn-play-again'),
      btnBackLobby: $('btn-back-lobby'),
      toast: $('toast'),
    };

    this.el.app.classList.remove('hidden');
    if (this._urlRoom) this.el.inputRoom.value = this._urlRoom;
    this.el.inputName.value = localStorage.getItem('ddp_name') || '';
    this.el.inputName.addEventListener('input', () => {
      const n = this.el.inputName.value.trim().slice(0, 16);
      if (n) localStorage.setItem('ddp_name', n);
    });

    this.el.btnCreate.addEventListener('click', () => this.createRoom());
    this.el.btnJoin.addEventListener('click', () => this.joinRoom());
    this.el.inputName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.createRoom();
    });
    this.el.inputRoom.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.joinRoom();
    });

    this.el.btnStart.addEventListener('click', () => this.socket.emit('startGame'));
    this.el.btnLeaveLobby.addEventListener('click', () => this.leave());
    this.el.btnLeaveGame.addEventListener('click', () => this.leave());

    this.el.btnCopyLobby.addEventListener('click', () => this.copyRoomCode(this.el.btnCopyLobby));
    this.el.btnCopyGame.addEventListener('click', () => this.copyRoomCode(this.el.btnCopyGame));
    this.el.btnInvite.addEventListener('click', () => this.copyInviteLink());

    this.el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.sendChat();
    });

    this.el.btnPlayAgain.addEventListener('click', () => this.closeOverlays());
    this.el.btnBackLobby.addEventListener('click', () => this.closeOverlays());

    this.el.btnLike.addEventListener('click', () => this.rateDrawing('like'));
    this.el.btnDislike.addEventListener('click', () => this.rateDrawing('dislike'));

    this.el.btnUndo.addEventListener('click', () => {
      this.board.undo();
      this.socket.emit('undo');
    });
    this.el.btnClear.addEventListener('click', () => {
      this.board.clear();
      this.socket.emit('clearCanvas');
    });

    this.el.colorPicker.addEventListener('input', () => {
      this._color = this.el.colorPicker.value;
      this.board.setColor(this._color);
      this.el.colorRow.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('active'));
    });

    this._buildAvatarRow();
    this._buildCategoryRow();
    this._buildRoundsRow();
    this._buildStampRow();

    this._tool = 'brush';
    this._color = CRAYON_COLORS[0];
  }

  _buildAvatarRow() {
    const row = this.el.avatarRow;
    AVATARS.forEach((a) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'avatar-choice' + (a === this.avatar ? ' active' : '');
      btn.textContent = a;
      btn.addEventListener('click', () => {
        this.avatar = a;
        localStorage.setItem('ddp_avatar', a);
        row.querySelectorAll('.avatar-choice').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      row.appendChild(btn);
    });
  }

  _buildCategoryRow() {
    const row = this.el.categoryRow;
    this._catBtns = [];
    CATEGORY_UI.forEach(([key, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-chip' + (key === this.category ? ' active' : '');
      btn.textContent = label;
      btn.addEventListener('click', () => {
        if (this.hostId !== this.myId || this.state !== 'lobby') return;
        this.socket.emit('setCategory', key);
      });
      this._catBtns.push({ key, btn });
      row.appendChild(btn);
    });
  }

  _renderCategoryRow() {
    (this._catBtns || []).forEach(({ key, btn }) => {
      btn.classList.toggle('active', key === this.category);
      btn.disabled = !(this.hostId === this.myId && this.state === 'lobby');
    });
  }

  _buildRoundsRow() {
    const row = this.el.roundsRow;
    this._roundBtns = [];
    const add = (n, label) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'round-chip' + (n === this.rounds ? ' active' : '');
      btn.textContent = label;
      btn.title = n === 0 ? 'Auto (each player draws once)' : n + ' rounds';
      btn.addEventListener('click', () => {
        if (this.hostId !== this.myId || this.state !== 'lobby') return;
        this.socket.emit('setRounds', n);
      });
      this._roundBtns.push({ n, btn });
      row.appendChild(btn);
    };
    add(0, 'Auto');
    for (let n = 1; n <= 10; n++) add(n, n);
  }

  _renderRoundsRow() {
    (this._roundBtns || []).forEach(({ n, btn }) => {
      btn.classList.toggle('active', n === this.rounds);
      btn.disabled = !(this.hostId === this.myId && this.state === 'lobby');
    });
  }

  _buildStampRow() {
    const row = this.el.stampRow;
    row.innerHTML = '';
    STAMPS.forEach((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stamp-btn' + (s === this.board.stamp ? ' active' : '');
      btn.textContent = s;
      btn.title = 'Stamp ' + s;
      btn.addEventListener('click', () => {
        this.board.setStamp(s);
        row.querySelectorAll('.stamp-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      row.appendChild(btn);
    });
  }

  _buildToolbar() {
    const row = this.el.colorRow;
    for (const c of CRAYON_COLORS) {
      const btn = document.createElement('button');
      btn.className = 'color-swatch' + (c === this._color ? ' active' : '');
      btn.style.background = c;
      btn.style.color = c;
      btn.addEventListener('click', () => {
        this._color = c;
        this.board.setColor(c);
        this.el.colorPicker.value = c;
        row.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      row.appendChild(btn);
    }
    document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._tool = btn.dataset.tool;
        this.board.setTool(this._tool);
        document.querySelectorAll('.tool-btn[data-tool]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.el.stampRow.classList.toggle('hidden-stamp', this._tool !== 'stamp');
      });
    });
    this.el.sizeSlider.addEventListener('input', () => this.board.setSize(parseInt(this.el.sizeSlider.value)));
  }

  _bindBoard() {
    this.board.onStrokeUpdate = (batch) => {
      this.socket.emit('drawEvent', batch);
    };
    this.board.onClear = () => this.socket.emit('clearCanvas');

    const cv = this.board.canvas;
    cv.addEventListener('pointerdown', (e) => {
      if (!this.canDraw || e.button !== 0) return;
      cv.setPointerCapture(e.pointerId);
      this._drawing = true;
      const p = this._canvasPoint(e);
      this.board.startStroke(p.nx, p.ny);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this._drawing) return;
      const p = this._canvasPoint(e);
      this.board.moveStroke(p.nx, p.ny);
    });
    const end = () => {
      if (!this._drawing) return;
      this._drawing = false;
      this.board.endStroke();
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }

  _canvasPoint(e) {
    const rect = this.board.canvas.getBoundingClientRect();
    let nx = (e.clientX - rect.left) / rect.width;
    let ny = (e.clientY - rect.top) / rect.height;
    nx = Math.min(1, Math.max(0, nx));
    ny = Math.min(1, Math.max(0, ny));
    return { nx, ny };
  }

  setDrawMode(on) {
    this.canDraw = !!on;
    this.board.canvas.style.cursor = on ? 'crosshair' : 'default';
  }

  _bindSocket() {
    const s = this.socket;

    s.on('roomState', ({ players, hostId, state, category, rounds }) => {
      this.hostId = hostId;
      if (category) this.category = category;
      if (typeof rounds === 'number') this.rounds = rounds;
      if (state === 'lobby' && this.state !== 'lobby') {
        this.state = 'lobby';
        this.showScreen('lobby');
      }
      this.syncPlayers(players);
      this._renderCategoryRow();
      this._renderRoundsRow();
    });

    s.on('systemMessage', ({ text }) => this.addChatMessage('system', '', text));

    s.on('gameStart', ({ round, totalRounds, drawerId, time, wordLength }) => {
      this.state = 'playing';
      this.round = round;
      this.totalRounds = totalRounds;
      this.isDrawer = drawerId === this.myId;
      this.wordLength = wordLength || 0;
      this.board.applyStrokes([]);
      this.showScreen('game');
      this.updateRoundLabel();
      this.setTimer(time);
      this.el.panelHint.textContent = '';
      this.updateWordLetters();
      this.sfx.start();
      if (this.isDrawer) {
        this.setDrawMode(true);
        this.el.toolbar.classList.remove('hidden-toolbar');
        this.el.wordBanner.textContent = 'You are drawing...';
        this.el.chatInput.placeholder = 'Type a message...';
        this.showToast('You are drawing! Pick a color and go! ✏️', 'var(--lemon)');
      } else {
        this.setDrawMode(false);
        this.el.toolbar.classList.add('hidden-toolbar');
        this.el.chatInput.placeholder = this.isSpectator ? 'Chat as a spectator...' : 'Guess the word or type a message...';
      }
      this.updateWordBanner();
    });

    s.on('word', ({ word }) => {
      this.word = word;
      this.el.wordBanner.textContent = `You are drawing: ${word}`;
      this.el.wordBanner.style.color = 'var(--outline)';
    });

    s.on('hint', ({ letter, wordLength }) => {
      this.el.panelHint.textContent = `💡 Hint: starts with "${letter}" · ${wordLength} letters`;
      this.addChatMessage('system', '', `💡 Hint: the word starts with "${letter}"`);
      this.sfx.wrong();
    });

    s.on('time', ({ time }) => this.setTimer(time));

    s.on('drawEvent', (stroke) => {
      if (this.state === 'playing') this.board.renderRemoteStroke(stroke);
    });

    s.on('undo', () => {
      if (this.state === 'playing') this.board.undo();
    });

    s.on('clearCanvas', () => {
      if (this.state === 'playing') this.board.clear();
    });

    s.on('ratingUpdate', ({ likes, dislikes, ratings }) => {
      this.renderRating(likes, dislikes, ratings);
    });

    s.on('chatMessage', (msg) => {
      if (msg.type === 'correct') {
        this.addChatMessage('correct', msg.name, `guessed the word! (+${msg.points})`);
        this.spawnConfetti();
        this.sfx.correct();
      } else if (msg.type === 'guess') {
        this.addChatMessage('guess', msg.name, msg.text);
      } else {
        this.addChatMessage('chat', msg.name, msg.text);
      }
    });

    s.on('playerGuessed', ({ id, name, points, score }) => {
      this.showToast(`${name} guessed it! +${points} ⭐`, 'var(--mint)');
      const p = this.players.get(id);
      if (p) {
        p.guessed = true;
        p.score = score;
      }
      this.renderGamePlayers();
    });

    s.on('roundEnd', ({ word, scores, correctGuessers, drawerName }) => {
      this._lastWasDrawer = this.isDrawer;
      this.state = 'roundEnd';
      this.isDrawer = false;
      this.setDrawMode(false);
      this.el.toolbar.classList.add('hidden-toolbar');
      this.el.wordBanner.textContent = '';
      this.el.panelHint.textContent = '';
      this.hideWordLetters();
      this.setTimer(0);
      scores.forEach((sc) => {
        const p = this.players.get(sc.id);
        if (p) p.score = sc.score;
      });
      this.renderGamePlayers();
      this.showRoundEnd(word, correctGuessers);
    });

    s.on('gameEnd', ({ standings }) => {
      this.state = 'gameOver';
      this.isDrawer = false;
      this.setDrawMode(false);
      this.el.toolbar.classList.add('hidden-toolbar');
      this.hideRoundEnd();
      this.showPodium(standings);
    });

    s.on('resetGame', () => {
      this.closeOverlays();
      this.state = 'lobby';
      this.isDrawer = false;
      this.isSpectator = false;
      this.setDrawMode(false);
      this.el.toolbar.classList.add('hidden-toolbar');
      this.hideWordLetters();
      this.showScreen('lobby');
    });

    s.on('roomClosed', () => {
      localStorage.removeItem('ddp_room');
      this.closeOverlays();
      this.state = 'none';
      this.isDrawer = false;
      this.setDrawMode(false);
      this.el.toolbar.classList.add('hidden-toolbar');
      this.showScreen('home');
      this.showToast('Host left — room closed.', 'var(--coral)');
    });

    s.on('connect_error', () => this.setHomeError('Connection failed. Check the server is running.'));
  }

  /* ─────────── NAVIGATION ─────────── */

  showScreen(name) {
    this.el.home.classList.toggle('active', name === 'home');
    this.el.lobby.classList.toggle('active', name === 'lobby');
    this.el.game.classList.toggle('active', name === 'game');
    if (name === 'lobby') {
      this.renderLobby();
      this._renderCategoryRow();
      this._renderRoundsRow();
    }
    if (name === 'game') {
      this.renderGamePlayers();
      this.setDrawMode(this.isDrawer && this.state === 'playing');
    }
  }

  createRoom() {
    const name = this.el.inputName.value.trim() || 'Player';
    this.setHomeError('');
    this.socket.emit('createRoom', { name, avatar: this.avatar, pid: getPid() }, (res) => {
      if (res && res.ok) this.afterJoin(res.roomCode, res.hostId);
      else this.setHomeError('Could not create room.');
    });
  }

  joinRoom() {
    const name = this.el.inputName.value.trim() || 'Player';
    const code = this.el.inputRoom.value.trim();
    if (!code) {
      this.setHomeError('Enter a room code.');
      return;
    }
    this.setHomeError('');
    this.socket.emit('joinRoom', { code, name, avatar: this.avatar, pid: getPid() }, (res) => {
      if (res && res.ok) this.afterJoin(res.roomCode, res.hostId);
      else this.setHomeError((res && res.error) || 'Could not join room.');
    });
  }

  afterJoin(roomCode, hostId) {
    this.roomCode = roomCode;
    this.hostId = hostId;
    this.myId = this.socket.id;
    localStorage.setItem('ddp_room', roomCode);
    localStorage.setItem('ddp_name', this.el.inputName.value.trim() || 'Player');
    localStorage.setItem('ddp_avatar', this.avatar);
    this.el.lobbyCode.textContent = roomCode;
    this.el.gameCode.textContent = roomCode;
    this.state = 'lobby';
    this.showScreen('lobby');
    this.socket.emit('requestState', (data) => this._enterGame(data));
  }

  _enterGame(data) {
    if (!data || data.state === 'none') return;
    this.syncPlayers(data.players || []);
    if (data.state === 'playing') {
      this.state = 'playing';
      this.round = data.round;
      this.totalRounds = data.totalRounds;
      this.isDrawer = data.drawerId === this.myId;
      this.wordLength = data.wordLength || 0;
      this.board.applyStrokes(data.strokes || []);
      this.showScreen('game');
      this.updateRoundLabel();
      this.setTimer(data.time || 0);
      this.updateWordLetters();
      if (data.word) this.word = data.word;
      if (this.isDrawer) {
        this.el.toolbar.classList.remove('hidden-toolbar');
        this.setDrawMode(true);
        this.el.chatInput.placeholder = 'Type a message...';
        if (data.word) {
          this.el.wordBanner.textContent = `You are drawing: ${data.word}`;
this.el.wordBanner.style.color = 'var(--outline)';
        }
      } else {
        this.el.toolbar.classList.add('hidden-toolbar');
        this.setDrawMode(false);
        this.el.chatInput.placeholder = this.isSpectator ? 'Chat as a spectator...' : 'Guess the word or type a message...';
      }
      this.updateWordBanner();
    } else {
      this.state = data.state;
    }
  }

  _maybeReconnect() {
    const pid = localStorage.getItem('ddp_pid');
    const code = this._urlRoom || localStorage.getItem('ddp_room');
    if (!pid || !code) return;
    this.socket.emit('reconnect', { pid, name: localStorage.getItem('ddp_name') || '', avatar: localStorage.getItem('ddp_avatar') || '' }, (res) => {
      if (res && res.ok) {
        this.afterJoin(res.roomCode, res.hostId);
      } else {
        localStorage.removeItem('ddp_room');
      }
    });
  }

  leave() {
    this.closeOverlays();
    localStorage.removeItem('ddp_room');
    window.location.reload();
  }

  setHomeError(msg) {
    this.el.homeError.textContent = msg;
  }

  /* ─────────── PLAYERS ─────────── */

  syncPlayers(list) {
    this.players = new Map();
    for (const p of list || []) {
      this.players.set(p.id, {
        id: p.id,
        name: p.name,
        score: p.score || 0,
        guessed: p.guessed,
        isDrawer: p.isDrawer,
        spectator: p.spectator,
        offline: p.offline,
        avatar: p.avatar || '🐱',
      });
    }
    this.isSpectator = this.players.get(this.myId) ? !!this.players.get(this.myId).spectator : false;
    this.renderLeaderboard();
    if (this.state === 'lobby') this.renderLobby();
    else this.renderGamePlayers();
  }

  renderLeaderboard() {
    const cont = this.el.leaderboardList;
    cont.innerHTML = '';
    const sorted = [...this.players.values()].sort((a, b) => (b.score || 0) - (a.score || 0));
    sorted.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'lb-row' + (p.id === this.myId ? ' me' : '');
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`;
      row.innerHTML = `
        <span class="lb-rank">${medal}</span>
        <span class="lb-avatar">${p.avatar}</span>
        <span class="lb-name">${this.escape(p.name)}${p.offline ? ' 😴' : ''}</span>
        <span class="lb-score">${p.score || 0}</span>`;
      cont.appendChild(row);
    });
  }

  renderLobby() {
    const cont = this.el.lobbyPlayers;
    cont.innerHTML = '';
    this.players.forEach((p) => {
      const card = document.createElement('div');
      card.className = 'lobby-player' + (p.offline ? ' offline' : '');
      const color = hashColor(p.name);
      card.innerHTML = `
        <div class="avatar" style="background:${color};color:#04020c">${p.avatar}</div>
        <div>
          <div class="p-name">${this.escape(p.name)}${p.id === this.hostId ? ' 👑' : ''}${p.id === this.myId ? ' (you)' : ''}${p.offline ? ' 😴' : ''}</div>
          <div class="p-tag">${p.id === this.hostId ? 'Host' : p.spectator ? 'Spectator' : 'Player'}</div>
        </div>`;
      cont.appendChild(card);
    });
    const isHost = this.hostId === this.myId;
    this.el.btnStart.disabled = !isHost || this.players.size < 2;
    this.el.btnStart.textContent = isHost ? 'Start Game' : 'Waiting for host...';
    this.el.lobbySub.textContent = `${this.players.size} player${this.players.size === 1 ? '' : 's'} in the room`;
  }

  renderGamePlayers() {
    const cont = this.el.playerList;
    cont.innerHTML = '';
    this.players.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'player-item' +
        (p.id === this.myId ? ' me' : '') +
        (p.isDrawer && this.state === 'playing' ? ' drawer' : '') +
        (p.offline ? ' offline' : '');
      const color = hashColor(p.name);
      const badges = [];
      if (p.id === this.hostId) badges.push('👑');
      if (p.isDrawer && this.state === 'playing') badges.push('✏️');
      if (p.guessed && this.state === 'playing' && !p.isDrawer) badges.push('✓');
      if (p.spectator) badges.push('👀');
      if (p.offline) badges.push('😴');
      item.innerHTML = `
        <div class="avatar" style="background:${color};color:#04020c">${p.avatar}</div>
        <div class="p-name">${this.escape(p.name)}</div>
        <div class="p-badge">${badges.join(' ')}</div>
        <div class="p-score">${p.score}</div>`;
      cont.appendChild(item);
    });
    this.updateWordBanner();
  }

  updateWordBanner() {
    const drawer = [...this.players.values()].find((p) => p.isDrawer);
    if (this.state !== 'playing') {
      this.el.wordBanner.textContent = '';
      return;
    }
    if (this.isDrawer) return;
    if (this.isSpectator) {
      this.el.wordBanner.textContent = 'You are watching 👀';
      this.el.wordBanner.style.color = 'var(--outline)';
      return;
    }
    if (drawer) {
      this.el.wordBanner.textContent = `${drawer.name} is drawing...`;
      this.el.wordBanner.style.color = 'var(--outline)';
    }
  }

  updateWordLetters() {
    const el = this.el.wordLetters;
    if (this.state !== 'playing' || this.isDrawer || this.isSpectator || !this.wordLength) {
      el.classList.add('hidden');
      return;
    }
    el.innerHTML = '';
    for (let i = 0; i < this.wordLength; i++) {
      const span = document.createElement('span');
      span.textContent = '_';
      el.appendChild(span);
    }
    const count = document.createElement('span');
    count.className = 'letters-count';
    count.textContent = `(${this.wordLength} letters)`;
    el.appendChild(count);
    el.classList.remove('hidden');
  }

  hideWordLetters() {
    this.el.wordLetters.classList.add('hidden');
    this.el.wordLetters.innerHTML = '';
  }

  updateRoundLabel() {
    this.el.roundLabel.textContent = `ROUND ${this.round} / ${this.totalRounds}`;
  }

  setTimer(t) {
    const el = this.el.timer;
    el.textContent = Math.max(0, t);
    el.classList.toggle('low', t <= 10);
    if (t <= 10 && t > 0) this.sfx.low();
  }

  /* ─────────── CHAT ─────────── */

  sendChat() {
    const text = this.el.chatInput.value.trim();
    if (!text) return;
    if (this.isDrawer || this.isSpectator) this.socket.emit('chat', text);
    else this.socket.emit('guess', text);
    this.el.chatInput.value = '';
    this.el.chatInput.focus();
  }

  addChatMessage(type, name, text) {
    const cont = this.el.chatMessages;
    const div = document.createElement('div');
    div.className = 'chat-msg ' + type;
    if (type === 'system') {
      div.textContent = text;
    } else {
      const span = document.createElement('span');
      span.className = 'c-name';
      span.style.color = hashColor(name);
      span.textContent = name + ':';
      div.appendChild(span);
      div.appendChild(document.createTextNode(' ' + text));
    }
    cont.appendChild(div);
    while (cont.children.length > 120) cont.removeChild(cont.firstChild);
    cont.scrollTop = cont.scrollHeight;
  }

  /* ─────────── FX ─────────── */

  spawnConfetti() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 70; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.left = Math.random() * 100 + 'vw';
      piece.style.background = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
      piece.style.animationDuration = (1.4 + Math.random() * 1.4) + 's';
      piece.style.animationDelay = Math.random() * 0.4 + 's';
      piece.style.transform = `rotate(${Math.random() * 360}deg)`;
      piece.style.width = (7 + Math.random() * 7) + 'px';
      piece.style.height = (10 + Math.random() * 8) + 'px';
      frag.appendChild(piece);
    }
    document.body.appendChild(frag);
    setTimeout(() => frag.querySelectorAll('*').forEach((n) => n.remove()), 3200);
  }

  /* ─────────── ROUND END / GAME OVER ─────────── */

  showRoundEnd(word, correctGuessers) {
    this.el.roundEndWord.textContent = word;
    const cont = this.el.roundEndCorrect;
    cont.innerHTML = '';
    if (correctGuessers && correctGuessers.length) {
      const title = document.createElement('div');
      title.style.color = 'var(--mint)';
      title.textContent = 'Correct guessers:';
      cont.appendChild(title);
      correctGuessers.forEach((g) => {
        const row = document.createElement('div');
        row.textContent = `✓ ${g.name}`;
        cont.appendChild(row);
      });
    } else {
      cont.textContent = 'No one guessed the word.';
    }
    this.el.likeCount.textContent = '0';
    this.el.dislikeCount.textContent = '0';
    this.el.btnLike.classList.remove('active');
    this.el.btnDislike.classList.remove('active');
    this.el.btnLike.disabled = !!this._lastWasDrawer;
    this.el.btnDislike.disabled = !!this._lastWasDrawer;
    this.el.roundEndRate.classList.remove('hidden');
    this.el.roundEnd.classList.remove('hidden');
    this._roundEndLeft = 6;
    this.el.roundEndTimer.textContent = 'Next round in 6...';
    clearInterval(this._countdown);
    this._countdown = setInterval(() => {
      this._roundEndLeft--;
      if (this._roundEndLeft <= 0) {
        clearInterval(this._countdown);
        this.el.roundEnd.classList.add('hidden');
      } else {
        this.el.roundEndTimer.textContent = `Next round in ${this._roundEndLeft}...`;
      }
    }, 1000);
  }

  hideRoundEnd() {
    clearInterval(this._countdown);
    this.el.roundEnd.classList.add('hidden');
  }

  rateDrawing(rating) {
    if (this._lastWasDrawer || this.state !== 'roundEnd') return;
    this.socket.emit('rateDrawing', rating);
  }

  renderRating(likes, dislikes, ratings) {
    this.el.likeCount.textContent = likes;
    this.el.dislikeCount.textContent = dislikes;
    const mine = ratings[this.myId];
    this.el.btnLike.classList.toggle('active', mine === 'like');
    this.el.btnDislike.classList.toggle('active', mine === 'dislike');
  }

  showPodium(standings) {
    const cont = this.el.podium;
    cont.innerHTML = '';
    standings.forEach((s, i) => {
      const item = document.createElement('div');
      item.className = 'podium-item';
      const medal = ['🥇', '🥈', '🥉'][i] || `${i + 1}`;
      item.innerHTML = `
        <div class="podium-rank">${medal}</div>
        <div class="podium-name">${this.escape(s.name)}${s.id === this.myId ? ' (you)' : ''}</div>
        <div class="podium-score">${s.score}</div>`;
      item.style.animationDelay = `${i * 0.12}s`;
      cont.appendChild(item);
    });
    this.el.gameOver.classList.remove('hidden');
  }

  closeOverlays() {
    clearInterval(this._countdown);
    this.el.roundEnd.classList.add('hidden');
    this.el.gameOver.classList.add('hidden');
  }

  /* ─────────── TOAST / MISC ─────────── */

  _copyText(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => this._legacyCopy(text, done));
    } else {
      this._legacyCopy(text, done);
    }
  }

  copyRoomCode(btn) {
    const code = this.roomCode || '';
    if (!code) return;
    const done = () => {
      btn.classList.add('copied');
      btn.textContent = btn.classList.contains('tiny') ? '✅' : '✅ Copied';
      this.showToast(`Room code ${code} copied! Share it with friends 🎉`, 'var(--mint)');
      clearTimeout(this._copyTimer);
      this._copyTimer = setTimeout(() => {
        btn.classList.remove('copied');
        btn.textContent = btn.classList.contains('tiny') ? '📋' : '📋 Copy';
      }, 2000);
    };
    this._copyText(code, done);
  }

  copyInviteLink() {
    const code = this.roomCode || '';
    if (!code) return;
    const url = location.origin + '/?room=' + code;
    const done = () => {
      this.el.btnInvite.classList.add('copied');
      this.el.btnInvite.textContent = '✅ Copied';
      this.showToast('Invite link copied! 🎈', 'var(--sky)');
      clearTimeout(this._inviteTimer);
      this._inviteTimer = setTimeout(() => {
        this.el.btnInvite.classList.remove('copied');
        this.el.btnInvite.textContent = '🔗 Invite';
      }, 2000);
    };
    this._copyText(url, done);
  }

  _legacyCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      done();
    } catch (e) {
      this.showToast('Press Ctrl+C to copy: ' + text, 'var(--lemon)');
    }
    document.body.removeChild(ta);
  }

  showToast(text, color = 'var(--mint)') {
    const el = this.el.toast;
    el.textContent = text;
    el.style.borderColor = color;
    el.style.color = color;
    el.style.boxShadow = `0 0 24px ${color}`;
    el.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  escape(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
}