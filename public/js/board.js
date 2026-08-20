export const BOARD_W = 1600;
export const BOARD_H = 1000;

export const CRAYON_COLORS = [
  '#ff5a8a', '#ff9f43', '#ffd93d', '#4ade80',
  '#5bc7ff', '#9b5de5', '#ff85c0', '#7c4dff', '#ff6b6b', '#3ddad7',
];

const TOOLS = ['brush', 'glow', 'spray', 'eraser', 'stamp'];

export const STAMPS = ['⭐', '❤️', '😀', '🌈', '🦄', '🎈', '🌻', '⚡', '🍕', '🎂'];

function rnd(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class Board {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.canvas.width = BOARD_W;
    this.canvas.height = BOARD_H;
    this.ctx = this.canvas.getContext('2d');

    this.tool = 'brush';
    this.color = CRAYON_COLORS[0];
    this.size = 10;
    this.stamp = '⭐';

    this.strokes = [];
    this.current = null;
    this._strokeId = 0;

    this.onStrokeUpdate = () => {};
    this.onClear = () => {};

    this.resetCanvas();
    this._drawWelcome();

    this._flushTimer = setInterval(() => {
      if (this.current) this._sendBatch(false);
    }, 40);
  }

  resetCanvas() {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);
  }

  _drawWelcome() {
    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '900 150px Fredoka, sans-serif';
    ctx.fillStyle = '#ff5a8a';
    ctx.fillText('Scribble', BOARD_W / 2, BOARD_H * 0.34);
    ctx.font = '900 150px Fredoka, sans-serif';
    ctx.fillStyle = '#5bc7ff';
    ctx.fillText('Party!', BOARD_W / 2, BOARD_H * 0.55);

    ctx.font = '600 54px "Baloo 2", cursive';
    ctx.fillStyle = '#9b5de5';
    ctx.fillText('Draw · Guess · Laugh 🎈', BOARD_W / 2, BOARD_H * 0.76);

    // scribble squiggles
    ctx.strokeStyle = '#ff9f43';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(BOARD_W * 0.12, BOARD_H * 0.18);
    ctx.quadraticCurveTo(BOARD_W * 0.2, BOARD_H * 0.08, BOARD_W * 0.28, BOARD_H * 0.18);
    ctx.stroke();
    ctx.strokeStyle = '#ff5a8a';
    ctx.beginPath();
    ctx.moveTo(BOARD_W * 0.72, BOARD_H * 0.84);
    ctx.quadraticCurveTo(BOARD_W * 0.8, BOARD_H * 0.74, BOARD_W * 0.88, BOARD_H * 0.84);
    ctx.stroke();

    ctx.font = '700 70px Fredoka, sans-serif';
    ctx.fillStyle = '#4ade80';
    ctx.fillText('★', BOARD_W * 0.88, BOARD_H * 0.12);
    ctx.fillStyle = '#ffd93d';
    ctx.fillText('★', BOARD_W * 0.1, BOARD_H * 0.88);
    ctx.restore();
  }

  setTool(tool) {
    if (TOOLS.includes(tool)) this.tool = tool;
  }
  setColor(color) {
    this.color = color;
  }
  setSize(size) {
    this.size = Math.max(1, Math.min(60, size));
  }
  setStamp(stamp) {
    this.stamp = stamp;
  }

  toCanvas(nx, ny) {
    return {
      x: Math.round(nx * BOARD_W),
      y: Math.round(ny * BOARD_H),
    };
  }

  startStroke(nx, ny) {
    const p = this.toCanvas(nx, ny);
    if (this.tool === 'stamp') {
      const stamp = {
        id: 's' + ++this._strokeId,
        tool: 'stamp',
        color: this.color,
        size: this.size,
        points: [p],
        end: true,
        stamp: this.stamp,
      };
      this.strokes.push(stamp);
      this._renderStrokePart(stamp, [p], false);
      this.onStrokeUpdate({
        strokeId: stamp.id,
        points: [[p.x, p.y]],
        tool: 'stamp',
        color: this.color,
        size: this.size,
        stamp: this.stamp,
        end: true,
      });
      return;
    }
    const stroke = {
      id: 's' + ++this._strokeId,
      tool: this.tool,
      color: this.color,
      size: this.size,
      points: [],
      end: false,
    };
    stroke._unsent = 0;
    this.strokes.push(stroke);
    this.current = stroke;
    this._appendPoint(p);
    this._renderIncremental(stroke, [p]);
  }

  moveStroke(nx, ny) {
    if (!this.current) return;
    const p = this.toCanvas(nx, ny);
    if (this._appendPoint(p)) this._renderIncremental(this.current, [p]);
  }

  endStroke() {
    if (!this.current) return;
    this.current.end = true;
    this._sendBatch(true);
    this.current = null;
  }

  _appendPoint(p) {
    const cur = this.current;
    if (!cur) return false;
    const last = cur.points[cur.points.length - 1];
    if (last && Math.abs(last.x - p.x) < 1.0 && Math.abs(last.y - p.y) < 1.0) return false;
    cur.points.push(p);
    return true;
  }

  _sendBatch(end) {
    const cur = this.current;
    if (!cur || cur._unsent >= cur.points.length) return;
    const points = cur.points.slice(cur._unsent).map((p) => [p.x, p.y]);
    cur._unsent = cur.points.length;
    if (!points.length) return;
    this.onStrokeUpdate({
      strokeId: cur.id,
      points,
      tool: cur.tool,
      color: cur.color,
      size: cur.size,
      end: !!end,
    });
  }

  flush() {
    this._sendBatch(false);
  }

  /* ─────────── RENDERING ─────────── */

  _renderIncremental(stroke, points) {
    this._renderStrokePart(stroke, points, true);
  }

  renderRemoteStroke(data) {
    let stroke = this.strokes.find((s) => s.id === data.id);
    if (!stroke) {
      stroke = { id: data.id, tool: data.tool, color: data.color, size: data.size, stamp: data.stamp, points: [], end: false };
      this.strokes.push(stroke);
    }
    stroke.tool = data.tool;
    stroke.color = data.color;
    stroke.size = data.size;
    stroke.stamp = data.stamp;
    for (const [x, y] of data.points) stroke.points.push({ x, y });
    if (data.end) stroke.end = true;
    this._renderIncremental(stroke, data.points.map(([x, y]) => ({ x, y })));
  }

  _renderStrokePart(stroke, points, fromLast) {
    const ctx = this.ctx;
    const { tool, color, size } = stroke;
    if (!points || points.length === 0) return;
    ctx.save();

    if (tool === 'stamp') {
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.font = `${Math.max(24, size * 3)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const p = points[points.length - 1];
      ctx.fillText(stroke.stamp || '⭐', p.x, p.y);
      ctx.restore();
      return;
    }

    if (tool === 'spray') {
      ctx.globalCompositeOperation = 'source-over';
      const n = Math.max(3, Math.round(size * 0.35));
      const radius = size * 1.6;
      const seedBase = fromLast ? stroke._spraySeed || 0 : 0;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        for (let j = 0; j < n; j++) {
          const seed = seedBase + i * 91 + j;
          const a = rnd(seed * 1.7) * Math.PI * 2;
          const r = rnd(seed * 3.1) * radius;
          const dx = p.x + Math.cos(a) * r;
          const dy = p.y + Math.sin(a) * r;
          ctx.globalAlpha = 0.45 + rnd(seed * 5.3) * 0.4;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(dx, dy, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();
      if (fromLast) stroke._spraySeed = (stroke._spraySeed || 0) + points.length * 91 + n;
      return;
    }

    const all = stroke.points;
    if (all.length === 0) {
      ctx.restore();
      return;
    }

    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      ctx.strokeStyle = '#000';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (all.length === 1) {
        ctx.beginPath();
        ctx.arc(all[0].x, all[0].y, size * 1.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.lineWidth = size * 2.4;
        ctx.beginPath();
        this._traceSmooth(ctx, all);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    const passes =
      tool === 'glow'
        ? [[size, 1], [size * 2.2, 0.4], [size * 4.2, 0.16]]
        : [[size, 1], [size * 2.6, 0.18]];

    if (all.length === 1) {
      const p = all[0];
      for (const [w, a] of passes) {
        ctx.globalAlpha = a;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [w, a] of passes) {
      ctx.globalAlpha = a;
      ctx.lineWidth = w;
      ctx.strokeStyle = color;
      ctx.beginPath();
      this._traceSmooth(ctx, all);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  _traceSmooth(ctx, pts) {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const xc = (pts[i].x + pts[i + 1].x) / 2;
      const yc = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  }

  applyStrokes(strokes) {
    this.strokes = [];
    this.current = null;
    this.resetCanvas();
    for (const s of strokes) {
      const stroke = { id: s.id, tool: s.tool, color: s.color, size: s.size, stamp: s.stamp, points: s.points.map((p) => ({ x: p[0], y: p[1] })), end: !!s.end };
      this.strokes.push(stroke);
      this._renderStrokePart(stroke, stroke.points, false);
    }
  }

  undo() {
    if (this.strokes.length === 0) return;
    this.strokes.pop();
    this.resetCanvas();
    for (const s of this.strokes) {
      delete s._last;
      delete s._spraySeed;
      this._renderStrokePart(s, s.points, false);
    }
  }

  clear() {
    this.strokes = [];
    this.current = null;
    this.resetCanvas();
  }
}