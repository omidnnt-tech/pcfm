import { useState, useEffect, useRef, useCallback } from 'react';
import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent, ReactNode } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import mammoth from 'mammoth';
import {
  MousePointer2,
  Pen,
  Feather,
  Highlighter,
  Eraser,
  Type,
  StickyNote,
  Minus,
  Plus,
  MoveUpRight,
  ArrowLeftRight,
  Square,
  Circle,
  Triangle,
  Diamond,
  Star,
  Axis3d,
  Undo2,
  Redo2,
  Trash2,
  Download,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Ruler,
  Crosshair,
  Flashlight,
  ChevronRight,
  ChevronLeft,
  FilePlus2,
  Shapes,
  Copy,
  Magnet,
  PaintBucket,
  Keyboard,
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type {
  ClassFileRecord,
  NormalizedPoint,
  ReactionBurst,
  StageState,
  WbBgType,
  WbStroke,
  WbToolType,
} from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

const CANVAS_W = 1920;
const CANVAS_H = 1080;

const COLOR_SWATCHES = [
  { hex: '#0f172a', label: 'مشکی جوهر' },
  { hex: '#f8fafc', label: 'سفید گچی' },
  { hex: '#2563eb', label: 'آبی کبالت' },
  { hex: '#0d9488', label: 'سبز فیروزه‌ای' },
  { hex: '#dc2626', label: 'قرمز' },
  { hex: '#d97706', label: 'نارنجی' },
  { hex: '#7c3aed', label: 'بنفش' },
  { hex: '#db2777', label: 'سرخابی' },
];

const STICKY_COLORS = [
  { hex: '#fef08a', label: 'زرد' },
  { hex: '#bae6fd', label: 'آبی' },
  { hex: '#bbf7d0', label: 'سبز' },
  { hex: '#fecdd3', label: 'صورتی' },
];

const MATH_SYMBOLS = ['π', '√', '∑', '∫', '≤', '≥', '≠', '∞', '°', 'α', 'β', 'θ', '×', '÷', '²', '³'];

const SHAPE_TOOLS: Array<{ id: WbToolType; label: string; shortcut?: string }> = [
  { id: 'line', label: 'خط صاف', shortcut: 'L' },
  { id: 'dashed', label: 'خط‌چین' },
  { id: 'arrow', label: 'فلش یک‌طرفه', shortcut: 'A' },
  { id: 'double-arrow', label: 'فلش دوطرفه' },
  { id: 'rect', label: 'مستطیل', shortcut: 'R' },
  { id: 'rounded-rect', label: 'مستطیل گرد' },
  { id: 'circle', label: 'دایره / بیضی', shortcut: 'C' },
  { id: 'triangle', label: 'مثلث' },
  { id: 'diamond', label: 'لوزی' },
  { id: 'star', label: 'ستاره' },
  { id: 'axis', label: 'دستگاه مختصات' },
];

const BG_OPTIONS: Array<{ id: WbBgType; label: string }> = [
  { id: 'plain', label: 'تخته سفید ساده' },
  { id: 'grid', label: 'شطرنجی مهندسی' },
  { id: 'lined', label: 'خط‌دار دفتر' },
  { id: 'dotted', label: 'نقطه‌چین' },
  { id: 'chalkboard', label: 'تخته سیاه کلاسیک' },
  { id: 'coordinate', label: 'صفحه مختصات' },
];

interface WhiteboardStageProps {
  socket: Socket | null;
  isHost: boolean;
  stage: StageState;
  wbBackgrounds: Record<string, WbBgType>;
  strokesMap: Record<string, WbStroke[]>;
  files: ClassFileRecord[];
  reactions: ReactionBurst[];
  onSwitchToWhiteboard: () => void;
  onOpenFilesModal: () => void;
  askConfirm: (title: string, message: string, danger?: boolean) => Promise<boolean>;
  notify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onLocalStrokesUpdate: (contextKey: string, updater: (prev: WbStroke[]) => WbStroke[]) => void;
}

function getContextKey(stage: StageState): string {
  return stage.mode === 'whiteboard'
    ? `wb-${stage.wbPage}`
    : `doc-${stage.fileId}-p-${stage.filePage}`;
}

function drawArrowHead(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, size: number) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLen = Math.max(16, size * 2.4 + 10);
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rx = w >= 0 ? x : x + w;
  const ry = h >= 0 ? y : y + h;
  const rw = Math.abs(w);
  const rh = Math.abs(h);
  const rad = Math.min(r, rw / 2, rh / 2);
  ctx.moveTo(rx + rad, ry);
  ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rad);
  ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rad);
  ctx.arcTo(rx, ry + rh, rx, ry, rad);
  ctx.arcTo(rx, ry, rx + rw, ry, rad);
  ctx.closePath();
}

function drawStarPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerR: number, innerR: number) {
  const spikes = 5;
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / spikes;
  ctx.moveTo(cx, cy - outerR);
  for (let i = 0; i < spikes; i++) {
    ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
    rot += step;
  }
  ctx.closePath();
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    lines.push(current);
  }
  return lines;
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: WbStroke) {
  const w = CANVAS_W;
  const h = CANVAS_H;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const baseOpacity = typeof stroke.opacity === 'number' ? stroke.opacity : 1;

  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.lineWidth = Math.max(4, stroke.size * 2.2);
  } else if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = Math.min(0.42, baseOpacity * 0.42);
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = Math.max(8, stroke.size * 2.6);
  } else {
    ctx.globalAlpha = baseOpacity;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(1, stroke.size);
  }

  // Sticky note
  if (stroke.tool === 'sticky') {
    const nx = (stroke.x ?? 0.2) * w;
    const ny = (stroke.y ?? 0.2) * h;
    const nw = (stroke.w ?? 0.19) * w;
    const nh = (stroke.h ?? 0.2) * h;
    const noteBg = stroke.noteColor || '#fef08a';

    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = noteBg;
    ctx.beginPath();
    drawRoundedRectPath(ctx, nx, ny, nw, nh, 16);
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Top tape/header strip
    ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.fillRect(nx + nw * 0.35, ny - 6, nw * 0.3, 14);

    ctx.fillStyle = '#0f172a';
    const fSize = Math.max(20, Math.min(34, stroke.size * 2.2 + 16));
    ctx.font = `600 ${fSize}px Vazirmatn, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.direction = 'rtl';
    const lines = wrapTextLines(ctx, stroke.text || '', nw - 36);
    lines.slice(0, 7).forEach((line, idx) => {
      ctx.fillText(line, nx + nw - 18, ny + 22 + idx * (fSize * 1.38));
    });
    ctx.restore();
    return;
  }

  // Rich Text
  if (stroke.tool === 'text') {
    const fSize = stroke.fontSize || Math.max(22, stroke.size * 3.2 + 14);
    ctx.font = `700 ${fSize}px Vazirmatn, sans-serif`;
    ctx.textBaseline = 'top';
    const textLines = (stroke.text || '').split('\n');
    textLines.forEach((line, idx) => {
      ctx.fillText(line, (stroke.x ?? 0) * w, (stroke.y ?? 0) * h + idx * (fSize * 1.35));
    });
    ctx.restore();
    return;
  }

  // Freehand strokes (Smooth Quadratic Curves)
  if (['pen', 'calligraphy', 'highlighter', 'eraser'].includes(stroke.tool)) {
    const pts = stroke.points;
    if (!pts || pts.length === 0) {
      ctx.restore();
      return;
    }

    if (stroke.tool === 'calligraphy' && pts.length > 2) {
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const dist = Math.hypot((p1.x - p0.x) * w, (p1.y - p0.y) * h);
        const dynamicWidth = Math.max(1.5, stroke.size * (1.35 - Math.min(0.75, dist / 60)));
        ctx.beginPath();
        ctx.lineWidth = dynamicWidth;
        ctx.moveTo(p0.x * w, p0.y * h);
        ctx.lineTo(p1.x * w, p1.y * h);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    if (pts.length === 1) {
      ctx.lineTo(pts[0].x * w + 0.1, pts[0].y * h + 0.1);
    } else if (pts.length === 2) {
      ctx.lineTo(pts[1].x * w, pts[1].y * h);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = ((pts[i].x + pts[i + 1].x) / 2) * w;
        const midY = ((pts[i].y + pts[i + 1].y) / 2) * h;
        ctx.quadraticCurveTo(pts[i].x * w, pts[i].y * h, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * w, last.y * h);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Geometric Shapes
  const x1 = (stroke.x1 ?? 0) * w;
  const y1 = (stroke.y1 ?? 0) * h;
  const x2 = (stroke.x2 ?? 0) * w;
  const y2 = (stroke.y2 ?? 0) * h;

  ctx.beginPath();

  if (stroke.tool === 'line') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  } else if (stroke.tool === 'dashed') {
    ctx.setLineDash([Math.max(10, stroke.size * 2.5), Math.max(8, stroke.size * 1.8)]);
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  } else if (stroke.tool === 'arrow') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    drawArrowHead(ctx, x1, y1, x2, y2, stroke.size);
  } else if (stroke.tool === 'double-arrow') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    drawArrowHead(ctx, x1, y1, x2, y2, stroke.size);
    drawArrowHead(ctx, x2, y2, x1, y1, stroke.size);
  } else if (stroke.tool === 'rect') {
    ctx.rect(x1, y1, x2 - x1, y2 - y1);
  } else if (stroke.tool === 'rounded-rect') {
    drawRoundedRectPath(ctx, x1, y1, x2 - x1, y2 - y1, 22);
  } else if (stroke.tool === 'circle') {
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
  } else if (stroke.tool === 'triangle') {
    ctx.moveTo((x1 + x2) / 2, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x1, y2);
    ctx.closePath();
  } else if (stroke.tool === 'diamond') {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    ctx.moveTo(cx, y1);
    ctx.lineTo(x2, cy);
    ctx.lineTo(cx, y2);
    ctx.lineTo(x1, cy);
    ctx.closePath();
  } else if (stroke.tool === 'star') {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const r = Math.max(10, Math.min(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 2);
    drawStarPath(ctx, cx, cy, r, r * 0.45);
  } else if (stroke.tool === 'axis') {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // X axis
    ctx.moveTo(minX, cy);
    ctx.lineTo(maxX, cy);
    drawArrowHead(ctx, minX, cy, maxX, cy, stroke.size * 0.7);
    // Y axis
    ctx.moveTo(cx, maxY);
    ctx.lineTo(cx, minY);
    drawArrowHead(ctx, cx, maxY, cx, minY, stroke.size * 0.7);
    // Tick marks
    const step = 36;
    for (let tx = cx + step; tx < maxX - 24; tx += step) {
      ctx.moveTo(tx, cy - 6);
      ctx.lineTo(tx, cy + 6);
    }
    for (let tx = cx - step; tx > minX + 14; tx -= step) {
      ctx.moveTo(tx, cy - 6);
      ctx.lineTo(tx, cy + 6);
    }
    for (let ty = cy + step; ty < maxY - 14; ty += step) {
      ctx.moveTo(cx - 6, ty);
      ctx.lineTo(cx + 6, ty);
    }
    for (let ty = cy - step; ty > minY + 24; ty -= step) {
      ctx.moveTo(cx - 6, ty);
      ctx.lineTo(cx + 6, ty);
    }
  }

  if (stroke.filled && !['line', 'dashed', 'arrow', 'double-arrow', 'axis'].includes(stroke.tool)) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.14, baseOpacity * 0.25);
    ctx.fillStyle = stroke.fillColor || stroke.color;
    ctx.fill();
    ctx.restore();
  }

  ctx.stroke();
  ctx.restore();
}

function getStrokeBounds(s: WbStroke): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (s.tool === 'sticky') {
    const x = s.x ?? 0.2;
    const y = s.y ?? 0.2;
    return { minX: x, minY: y, maxX: x + (s.w ?? 0.19), maxY: y + (s.h ?? 0.2) };
  }
  if (s.tool === 'text') {
    const x = s.x ?? 0;
    const y = s.y ?? 0;
    const lines = (s.text || '').split('\n');
    const maxLen = Math.max(...lines.map((l) => l.length), 4);
    const estW = Math.min(0.5, Math.max(0.08, maxLen * 0.012));
    const estH = Math.max(0.05, lines.length * 0.045);
    return { minX: x - 0.02, minY: y, maxX: x + estW, maxY: y + estH };
  }
  if (s.points && s.points.length > 0) {
    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = Math.max(0.012, (s.size / CANVAS_W) * 2);
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  }
  if (typeof s.x1 === 'number' && typeof s.x2 === 'number' && typeof s.y1 === 'number' && typeof s.y2 === 'number') {
    return {
      minX: Math.min(s.x1, s.x2) - 0.01,
      minY: Math.min(s.y1, s.y2) - 0.01,
      maxX: Math.max(s.x1, s.x2) + 0.01,
      maxY: Math.max(s.y1, s.y2) + 0.01,
    };
  }
  return null;
}

function translateStroke(s: WbStroke, dx: number, dy: number): WbStroke {
  const copy: WbStroke = { ...s };
  if (copy.points) {
    copy.points = copy.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  }
  if (typeof copy.x === 'number') copy.x += dx;
  if (typeof copy.y === 'number') copy.y += dy;
  if (typeof copy.x1 === 'number') copy.x1 += dx;
  if (typeof copy.y1 === 'number') copy.y1 += dy;
  if (typeof copy.x2 === 'number') copy.x2 += dx;
  if (typeof copy.y2 === 'number') copy.y2 += dy;
  return copy;
}

export function WhiteboardStage({
  socket,
  isHost,
  stage,
  wbBackgrounds,
  strokesMap,
  files,
  reactions,
  onSwitchToWhiteboard,
  onOpenFilesModal,
  askConfirm,
  notify,
  onLocalStrokesUpdate,
}: WhiteboardStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const docInnerRef = useRef<HTMLDivElement | null>(null);
  const docContainerRef = useRef<HTMLDivElement | null>(null);

  // Tool states
  const [tool, setTool] = useState<WbToolType>('pen');
  const [color, setColor] = useState('#0f172a');
  const [penSize, setPenSize] = useState<number>(6);
  const [penSizeInput, setPenSizeInput] = useState<string>('6');
  const [opacity, setOpacity] = useState<number>(100);
  const [filledShape, setFilledShape] = useState<boolean>(false);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(false);
  const [shapesMenuOpen, setShapesMenuOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(100);
  const [showRuler, setShowRuler] = useState<boolean>(false);
  const [rulerPos, setRulerPos] = useState<{ x: number; y: number; angle: number }>({
    x: 28,
    y: 44,
    angle: 0,
  });
  const rulerDragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 28,
    origY: 44,
  });

  // Drawing refs
  const isDrawingRef = useRef(false);
  const currentStrokeRef = useRef<WbStroke | null>(null);
  const selectedStrokeIdRef = useRef<string | null>(null);
  const [selectedStrokeId, setSelectedStrokeId] = useState<string | null>(null);
  const dragMoveRef = useRef<{ active: boolean; lastPos: NormalizedPoint; draft: WbStroke | null }>({
    active: false,
    lastPos: { x: 0, y: 0 },
    draft: null,
  });

  // Floating Text / Sticky editor
  const [textDraft, setTextDraft] = useState<{
    open: boolean;
    mode: 'text' | 'sticky';
    nx: number;
    ny: number;
    value: string;
    noteColor: string;
  }>({
    open: false,
    mode: 'text',
    nx: 0.5,
    ny: 0.5,
    value: '',
    noteColor: '#fef08a',
  });

  // Laser & Spotlight overlays
  const [laserTrail, setLaserTrail] = useState<Array<{ x: number; y: number; t: number }>>([]);
  const [spotlightState, setSpotlightState] = useState<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0.5,
    y: 0.5,
  });

  // PDF & DOCX states
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadedPdfUrlRef = useRef<string | null>(null);
  const loadedDocxUrlRef = useRef<string | null>(null);
  const [pdfTotalPages, setPdfTotalPages] = useState(1);
  const [docTotalPages, setDocTotalPages] = useState(1);

  const contextKey = getContextKey(stage);
  const activeFile = stage.mode === 'file' ? files.find((f) => f.id === stage.fileId) || null : null;
  const currentBg: WbBgType =
    stage.mode === 'whiteboard' ? wbBackgrounds[`wb-${stage.wbPage}`] || 'plain' : 'plain';

  const commitPenSize = useCallback((val: number) => {
    const clamped = Math.max(1, Math.min(120, Math.round(val)));
    setPenSize(clamped);
    setPenSizeInput(String(clamped));
  }, []);

  // Redraw canvas whenever strokes or selection change
  const redrawCanvas = useCallback(
    (overrideStroke?: WbStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      const list = strokesMap[contextKey] || [];
      for (const s of list) {
        if (overrideStroke && s.id === overrideStroke.id) {
          drawStroke(ctx, overrideStroke);
        } else {
          drawStroke(ctx, s);
        }
      }

      if (isDrawingRef.current && currentStrokeRef.current) {
        drawStroke(ctx, currentStrokeRef.current);
      }

      // Selection bounding box
      if (isHost && selectedStrokeId) {
        const target =
          overrideStroke && overrideStroke.id === selectedStrokeId
            ? overrideStroke
            : list.find((item) => item.id === selectedStrokeId);
        if (target) {
          const bounds = getStrokeBounds(target);
          if (bounds) {
            ctx.save();
            ctx.strokeStyle = '#0d9488';
            ctx.lineWidth = 3;
            ctx.setLineDash([10, 6]);
            ctx.strokeRect(
              bounds.minX * CANVAS_W,
              bounds.minY * CANVAS_H,
              (bounds.maxX - bounds.minX) * CANVAS_W,
              (bounds.maxY - bounds.minY) * CANVAS_H
            );
            ctx.restore();
          }
        }
      }
    },
    [contextKey, strokesMap, isHost, selectedStrokeId]
  );

  useEffect(() => {
    redrawCanvas();
  }, [redrawCanvas]);

  // Remote laser & spotlight listeners
  useEffect(() => {
    if (!socket) return;
    const onLaser = ({ x, y, active }: { x: number; y: number; active: boolean }) => {
      if (!active) {
        setLaserTrail([]);
        return;
      }
      const now = Date.now();
      setLaserTrail((prev) => [...prev.filter((p) => now - p.t < 420), { x, y, t: now }]);
    };
    const onSpotlight = ({ x, y, active }: { x: number; y: number; active: boolean }) => {
      setSpotlightState({ active, x, y });
    };
    socket.on('wb:laser', onLaser);
    socket.on('wb:spotlight', onSpotlight);
    return () => {
      socket.off('wb:laser', onLaser);
      socket.off('wb:spotlight', onSpotlight);
    };
  }, [socket]);

  // Fade laser trail smoothly
  useEffect(() => {
    if (laserTrail.length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setLaserTrail((prev) => prev.filter((p) => now - p.t < 420));
    }, 60);
    return () => clearInterval(timer);
  }, [laserTrail.length]);

  // Render PDF or DOCX when activeFile / page changes
  useEffect(() => {
    if (stage.mode !== 'file' || !activeFile) return;

    if (activeFile.ext === '.pdf') {
      (async () => {
        try {
          if (loadedPdfUrlRef.current !== activeFile.url) {
            pdfDocRef.current = await pdfjsLib.getDocument({ url: activeFile.url }).promise;
            loadedPdfUrlRef.current = activeFile.url;
            setPdfTotalPages(pdfDocRef.current.numPages);
          }
          const doc = pdfDocRef.current;
          if (!doc) return;
          const safePage = Math.max(1, Math.min(stage.filePage, doc.numPages));
          const page = await doc.getPage(safePage);
          const viewport = page.getViewport({ scale: 1.8 });
          const c = pdfCanvasRef.current;
          if (!c) return;
          c.width = viewport.width;
          c.height = viewport.height;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          await page.render({ canvas: c, canvasContext: ctx, viewport }).promise;
        } catch {
          notify('خطا در نمایش فایل PDF', 'error');
        }
      })();
    } else if (activeFile.ext === '.docx') {
      (async () => {
        try {
          const inner = docInnerRef.current;
          const container = docContainerRef.current;
          if (!inner || !container) return;
          if (loadedDocxUrlRef.current !== activeFile.url) {
            const res = await fetch(activeFile.url);
            const buf = await res.arrayBuffer();
            const result = await mammoth.convertToHtml({ arrayBuffer: buf });
            inner.innerHTML = result.value || '<p>فایل خالی است.</p>';
            loadedDocxUrlRef.current = activeFile.url;
          }
          const viewH = Math.max(300, container.clientHeight - 48);
          const total = Math.max(1, Math.ceil(inner.scrollHeight / viewH));
          setDocTotalPages(total);
          const safePage = Math.max(1, Math.min(stage.filePage, total));
          inner.style.transform = `translateY(-${(safePage - 1) * viewH}px)`;
        } catch {
          notify('خطا در نمایش فایل Word', 'error');
        }
      })();
    }
  }, [stage.mode, stage.fileId, stage.filePage, activeFile, notify]);

  // Keyboard shortcuts for teacher
  useEffect(() => {
    if (!isHost) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) socket?.emit('wb:redo', { contextKey });
        else socket?.emit('wb:undo', { contextKey });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        socket?.emit('wb:redo', { contextKey });
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedStrokeIdRef.current) {
        e.preventDefault();
        const delId = selectedStrokeIdRef.current;
        selectedStrokeIdRef.current = null;
        setSelectedStrokeId(null);
        socket?.emit('wb:delete-stroke', { contextKey, strokeId: delId });
        return;
      }
      if (e.key === '[') {
        commitPenSize(penSize - 2);
        return;
      }
      if (e.key === ']') {
        commitPenSize(penSize + 2);
        return;
      }

      const keyMap: Record<string, WbToolType> = {
        v: 'select',
        p: 'pen',
        h: 'highlighter',
        e: 'eraser',
        t: 'text',
        n: 'sticky',
        l: 'line',
        a: 'arrow',
        r: 'rect',
        c: 'circle',
        z: 'laser',
        f: 'spotlight',
      };
      const matched = keyMap[e.key.toLowerCase()];
      if (matched) setTool(matched);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHost, socket, contextKey, penSize, commitPenSize]);

  function getNormalizedCoords(e: ReactMouseEvent | ReactTouchEvent): NormalizedPoint {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  }

  function applySnap(x1: number, y1: number, x2: number, y2: number, activeTool: WbToolType, shiftHeld: boolean) {
    if (!snapEnabled && !shiftHeld) return { x2, y2 };
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (['line', 'dashed', 'arrow', 'double-arrow'].includes(activeTool)) {
      const angle = Math.atan2(dy * CANVAS_H, dx * CANVAS_W);
      const snappedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      const dist = Math.hypot(dx * CANVAS_W, dy * CANVAS_H);
      return {
        x2: x1 + (Math.cos(snappedAngle) * dist) / CANVAS_W,
        y2: y1 + (Math.sin(snappedAngle) * dist) / CANVAS_H,
      };
    }
    if (['rect', 'rounded-rect', 'circle', 'diamond', 'star'].includes(activeTool)) {
      const sidePx = Math.max(Math.abs(dx * CANVAS_W), Math.abs(dy * CANVAS_H));
      return {
        x2: x1 + (Math.sign(dx || 1) * sidePx) / CANVAS_W,
        y2: y1 + (Math.sign(dy || 1) * sidePx) / CANVAS_H,
      };
    }
    return { x2, y2 };
  }

  function handlePointerDown(e: ReactMouseEvent | ReactTouchEvent) {
    if (!isHost) return;
    const pos = getNormalizedCoords(e);

    if (tool === 'laser') {
      isDrawingRef.current = true;
      const now = Date.now();
      setLaserTrail((prev) => [...prev.filter((p) => now - p.t < 420), { x: pos.x, y: pos.y, t: now }]);
      socket?.emit('wb:laser', { x: pos.x, y: pos.y, active: true });
      return;
    }

    if (tool === 'spotlight') {
      isDrawingRef.current = true;
      setSpotlightState({ active: true, x: pos.x, y: pos.y });
      socket?.emit('wb:spotlight', { x: pos.x, y: pos.y, active: true });
      return;
    }

    if (tool === 'text' || tool === 'sticky') {
      setTextDraft({
        open: true,
        mode: tool,
        nx: pos.x,
        ny: pos.y,
        value: '',
        noteColor: textDraft.noteColor,
      });
      return;
    }

    if (tool === 'select') {
      const list = strokesMap[contextKey] || [];
      let hit: WbStroke | null = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const b = getStrokeBounds(list[i]);
        if (b && pos.x >= b.minX && pos.x <= b.maxX && pos.y >= b.minY && pos.y <= b.maxY) {
          hit = list[i];
          break;
        }
      }
      if (hit) {
        selectedStrokeIdRef.current = hit.id;
        setSelectedStrokeId(hit.id);
        dragMoveRef.current = { active: true, lastPos: pos, draft: hit };
      } else {
        selectedStrokeIdRef.current = null;
        setSelectedStrokeId(null);
      }
      return;
    }

    selectedStrokeIdRef.current = null;
    setSelectedStrokeId(null);
    isDrawingRef.current = true;

    const strokeId = crypto.randomUUID();
    if (['pen', 'calligraphy', 'highlighter', 'eraser'].includes(tool)) {
      currentStrokeRef.current = {
        id: strokeId,
        tool,
        color,
        size: penSize,
        opacity: opacity / 100,
        points: [pos],
      };
    } else {
      currentStrokeRef.current = {
        id: strokeId,
        tool,
        color,
        fillColor: color,
        filled: filledShape,
        size: penSize,
        opacity: opacity / 100,
        x1: pos.x,
        y1: pos.y,
        x2: pos.x,
        y2: pos.y,
      };
    }
    redrawCanvas();
  }

  function handlePointerMove(e: ReactMouseEvent | ReactTouchEvent) {
    if (!isHost) return;
    const pos = getNormalizedCoords(e);

    if (tool === 'select' && dragMoveRef.current.active && dragMoveRef.current.draft) {
      const dx = pos.x - dragMoveRef.current.lastPos.x;
      const dy = pos.y - dragMoveRef.current.lastPos.y;
      const moved = translateStroke(dragMoveRef.current.draft, dx, dy);
      dragMoveRef.current.draft = moved;
      dragMoveRef.current.lastPos = pos;
      redrawCanvas(moved);
      return;
    }

    if (!isDrawingRef.current) return;

    if (tool === 'laser') {
      const now = Date.now();
      setLaserTrail((prev) => [...prev.filter((p) => now - p.t < 420), { x: pos.x, y: pos.y, t: now }]);
      socket?.emit('wb:laser', { x: pos.x, y: pos.y, active: true });
      return;
    }

    if (tool === 'spotlight') {
      setSpotlightState({ active: true, x: pos.x, y: pos.y });
      socket?.emit('wb:spotlight', { x: pos.x, y: pos.y, active: true });
      return;
    }

    const curr = currentStrokeRef.current;
    if (!curr) return;

    if (['pen', 'calligraphy', 'highlighter', 'eraser'].includes(curr.tool)) {
      curr.points = [...(curr.points || []), pos];
      redrawCanvas();
    } else {
      const shiftHeld = 'shiftKey' in e ? e.shiftKey : false;
      const snapped = applySnap(curr.x1 ?? pos.x, curr.y1 ?? pos.y, pos.x, pos.y, curr.tool, shiftHeld);
      curr.x2 = snapped.x2;
      curr.y2 = snapped.y2;
      redrawCanvas();
    }
  }

  function handlePointerUp() {
    if (!isHost) return;

    if (tool === 'select' && dragMoveRef.current.active && dragMoveRef.current.draft) {
      const finalDraft = dragMoveRef.current.draft;
      dragMoveRef.current = { active: false, lastPos: { x: 0, y: 0 }, draft: null };
      onLocalStrokesUpdate(contextKey, (prev) =>
        prev.map((item) => (item.id === finalDraft.id ? finalDraft : item))
      );
      socket?.emit('wb:update-stroke', { contextKey, stroke: finalDraft });
      return;
    }

    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (tool === 'laser') {
      setLaserTrail([]);
      socket?.emit('wb:laser', { x: 0, y: 0, active: false });
      return;
    }

    if (tool === 'spotlight') {
      setSpotlightState({ active: false, x: 0.5, y: 0.5 });
      socket?.emit('wb:spotlight', { x: 0, y: 0, active: false });
      return;
    }

    const finished = currentStrokeRef.current;
    currentStrokeRef.current = null;
    if (finished) {
      onLocalStrokesUpdate(contextKey, (prev) => [...prev, finished]);
      socket?.emit('wb:stroke', { contextKey, stroke: finished });
    }
  }

  function submitTextOrSticky() {
    const val = textDraft.value.trim();
    if (!val) {
      setTextDraft((p) => ({ ...p, open: false }));
      return;
    }
    const stroke: WbStroke =
      textDraft.mode === 'sticky'
        ? {
            id: crypto.randomUUID(),
            tool: 'sticky',
            color: '#0f172a',
            noteColor: textDraft.noteColor,
            size: penSize,
            x: Math.min(0.78, textDraft.nx),
            y: Math.min(0.76, textDraft.ny),
            w: 0.19,
            h: 0.2,
            text: val,
          }
        : {
            id: crypto.randomUUID(),
            tool: 'text',
            color,
            size: penSize,
            opacity: opacity / 100,
            x: textDraft.nx,
            y: textDraft.ny,
            text: val,
          };

    onLocalStrokesUpdate(contextKey, (prev) => [...prev, stroke]);
    socket?.emit('wb:stroke', { contextKey, stroke });
    setTextDraft((p) => ({ ...p, open: false, value: '' }));
  }

  function duplicateSelected() {
    if (!selectedStrokeId) return;
    const item = (strokesMap[contextKey] || []).find((s) => s.id === selectedStrokeId);
    if (!item) return;
    const clone = translateStroke({ ...item, id: crypto.randomUUID() }, 0.03, 0.03);
    onLocalStrokesUpdate(contextKey, (prev) => [...prev, clone]);
    socket?.emit('wb:stroke', { contextKey, stroke: clone });
    selectedStrokeIdRef.current = clone.id;
    setSelectedStrokeId(clone.id);
  }

  function deleteSelected() {
    if (!selectedStrokeId) return;
    const delId = selectedStrokeId;
    selectedStrokeIdRef.current = null;
    setSelectedStrokeId(null);
    onLocalStrokesUpdate(contextKey, (prev) => prev.filter((s) => s.id !== delId));
    socket?.emit('wb:delete-stroke', { contextKey, strokeId: delId });
  }

  async function handleClearBoard() {
    const ok = await askConfirm('پاک کردن صفحه', 'تمام نوشته‌ها و اشکال این صفحه پاک شوند؟', true);
    if (!ok) return;
    selectedStrokeIdRef.current = null;
    setSelectedStrokeId(null);
    onLocalStrokesUpdate(contextKey, () => []);
    socket?.emit('wb:clear', { contextKey });
  }

  function handleBackgroundChange(bg: WbBgType) {
    if (!isHost) return;
    if (bg === 'chalkboard' && color === '#0f172a') {
      setColor('#f8fafc');
    } else if (bg !== 'chalkboard' && color === '#f8fafc') {
      setColor('#0f172a');
    }
    socket?.emit('wb:bg', { contextKey: `wb-${stage.wbPage}`, bgType: bg });
  }

  function exportPng() {
    const out = document.createElement('canvas');
    out.width = CANVAS_W;
    out.height = CANVAS_H;
    const octx = out.getContext('2d');
    if (!octx) return;

    // Background fill
    octx.fillStyle = currentBg === 'chalkboard' ? '#143326' : '#ffffff';
    octx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Draw PDF or Image under annotations if in file mode
    if (stage.mode === 'file' && activeFile) {
      if (activeFile.ext === '.pdf' && pdfCanvasRef.current) {
        const pc = pdfCanvasRef.current;
        const scale = Math.min(CANVAS_W / pc.width, CANVAS_H / pc.height);
        const dw = pc.width * scale;
        const dh = pc.height * scale;
        octx.drawImage(pc, (CANVAS_W - dw) / 2, (CANVAS_H - dh) / 2, dw, dh);
      } else if (imgRef.current && imgRef.current.complete) {
        const im = imgRef.current;
        const scale = Math.min(CANVAS_W / im.naturalWidth, CANVAS_H / im.naturalHeight);
        const dw = im.naturalWidth * scale;
        const dh = im.naturalHeight * scale;
        octx.drawImage(im, (CANVAS_W - dw) / 2, (CANVAS_H - dh) / 2, dw, dh);
      }
    }

    if (canvasRef.current) {
      octx.drawImage(canvasRef.current, 0, 0);
    }

    const link = document.createElement('a');
    link.download = `whiteboard-${stage.mode === 'whiteboard' ? `page-${stage.wbPage}` : 'file'}-${Date.now()}.png`;
    link.href = out.toDataURL('image/png');
    link.click();
    notify('تصویر تخته با کیفیت بالا ذخیره شد.', 'success');
  }

  const maxFilePages = activeFile?.ext === '.pdf' ? pdfTotalPages : docTotalPages;
  const activeShapeLabel = SHAPE_TOOLS.find((s) => s.id === tool)?.label;

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-2">
      {/* Teacher Advanced Whiteboard Toolbar */}
      {isHost && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 shadow-lg">
          {/* Primary Tool Strip */}
          <div className="flex items-center gap-1 flex-wrap">
            <ToolButton
              active={tool === 'select'}
              onClick={() => setTool('select')}
              title="انتخاب و جابه‌جایی (V)"
            >
              <MousePointer2 className="w-4 h-4" />
            </ToolButton>
            <ToolButton active={tool === 'pen'} onClick={() => setTool('pen')} title="قلم روان (P)">
              <Pen className="w-4 h-4" />
            </ToolButton>
            <ToolButton
              active={tool === 'calligraphy'}
              onClick={() => setTool('calligraphy')}
              title="قلم خوشنویسی"
            >
              <Feather className="w-4 h-4" />
            </ToolButton>
            <ToolButton
              active={tool === 'highlighter'}
              onClick={() => setTool('highlighter')}
              title="هایلایتر (H)"
            >
              <Highlighter className="w-4 h-4" />
            </ToolButton>
            <ToolButton active={tool === 'eraser'} onClick={() => setTool('eraser')} title="پاک‌کن (E)">
              <Eraser className="w-4 h-4" />
            </ToolButton>
            <ToolButton active={tool === 'text'} onClick={() => setTool('text')} title="نوشتن متن (T)">
              <Type className="w-4 h-4" />
            </ToolButton>
            <ToolButton
              active={tool === 'sticky'}
              onClick={() => setTool('sticky')}
              title="یادداشت چسبان (N)"
            >
              <StickyNote className="w-4 h-4" />
            </ToolButton>

            {/* Shapes Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShapesMenuOpen((o) => !o)}
                className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeShapeLabel
                    ? 'bg-teal-600 border-teal-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-200 hover:bg-slate-800'
                }`}
                title="اشکال هندسی و نمودار"
              >
                <Shapes className="w-4 h-4" />
                <span>{activeShapeLabel || 'اشکال'}</span>
              </button>

              {shapesMenuOpen && (
                <div className="absolute right-0 top-10 z-40 w-60 bg-slate-900 border border-slate-700 rounded-xl p-2 shadow-2xl grid grid-cols-2 gap-1">
                  {SHAPE_TOOLS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setTool(st.id);
                        setShapesMenuOpen(false);
                      }}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-right transition-colors ${
                        tool === st.id
                          ? 'bg-teal-600 text-white'
                          : 'text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      <ShapeIcon id={st.id} />
                      <span className="truncate">{st.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="w-px h-6 bg-slate-800 mx-0.5" />

            <ToolButton active={tool === 'laser'} onClick={() => setTool('laser')} title="لیزر پوینتر (Z)">
              <Crosshair className="w-4 h-4 text-rose-400" />
            </ToolButton>
            <ToolButton
              active={tool === 'spotlight'}
              onClick={() => setTool('spotlight')}
              title="نورافکن تمرکز (F)"
            >
              <Flashlight className="w-4 h-4 text-amber-400" />
            </ToolButton>
            <ToolButton
              active={showRuler}
              onClick={() => setShowRuler((r) => !r)}
              title="خط‌کش و نقاله مجازی"
            >
              <Ruler className="w-4 h-4" />
            </ToolButton>
          </div>

          {/* Numeric Pen Size + Opacity + Fill + Snap */}
          <div className="flex items-center gap-2 flex-wrap bg-slate-950/70 border border-slate-800 rounded-xl px-2.5 py-1">
            {/* Live brush preview dot */}
            <div
              className="w-8 h-8 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden"
              title={`پیش‌نمایش اندازه قلم: ${penSize}px`}
            >
              <span
                className="rounded-full block transition-all"
                style={{
                  width: `${Math.max(3, Math.min(26, penSize))}px`,
                  height: `${Math.max(3, Math.min(26, penSize))}px`,
                  backgroundColor: tool === 'eraser' ? '#94a3b8' : color,
                  opacity: opacity / 100,
                }}
              />
            </div>

            {/* Numeric Pen Size Stepper + Direct Input */}
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-400 whitespace-nowrap">ضخامت:</span>
              <button
                type="button"
                onClick={() => commitPenSize(penSize - 1)}
                className="w-6 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
                title="کاهش ضخامت ([)"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="number"
                min={1}
                max={120}
                dir="ltr"
                value={penSizeInput}
                onChange={(e) => {
                  setPenSizeInput(e.target.value);
                  const n = Number(e.target.value);
                  if (!Number.isNaN(n) && n >= 1 && n <= 120) {
                    setPenSize(Math.round(n));
                  }
                }}
                onBlur={() => commitPenSize(Number(penSizeInput) || penSize)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitPenSize(Number(penSizeInput) || penSize);
                }}
                aria-label="اندازه قلم بر حسب پیکسل"
                className="w-12 h-7 px-1 text-center font-mono-num text-xs font-bold bg-slate-900 border border-slate-700 rounded-md text-teal-300 focus:outline-none focus:border-teal-500"
              />
              <span className="text-[10px] font-mono-num text-slate-500">px</span>
              <button
                type="button"
                onClick={() => commitPenSize(penSize + 1)}
                className="w-6 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
                title="افزایش ضخامت (])"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>

            <input
              type="range"
              min={1}
              max={120}
              value={penSize}
              onChange={(e) => commitPenSize(Number(e.target.value))}
              className="w-20 accent-teal-500 cursor-pointer"
              title="اسلایدر اندازه قلم"
            />

            {/* Quick preset dots */}
            <div className="hidden xl:flex items-center gap-1">
              {[2, 6, 14, 28].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => commitPenSize(preset)}
                  className={`px-1.5 h-6 rounded text-[11px] font-mono-num transition-colors ${
                    penSize === preset
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-800/80 text-slate-400 hover:text-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="w-px h-5 bg-slate-800" />

            {/* Opacity numeric control */}
            <div className="flex items-center gap-1.5" title="شفافیت قلم">
              <span className="text-[11px] text-slate-400">شفافیت:</span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="w-14 accent-sky-500 cursor-pointer"
              />
              <span className="font-mono-num text-[11px] text-slate-300 w-8 text-left">{opacity}%</span>
            </div>

            <div className="w-px h-5 bg-slate-800" />

            {/* Fill & Snap */}
            <button
              type="button"
              onClick={() => setFilledShape((f) => !f)}
              className={`h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                filledShape
                  ? 'bg-teal-600/30 border border-teal-500/50 text-teal-200'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="توپُر یا توخالی بودن اشکال"
            >
              <PaintBucket className="w-3.5 h-3.5" />
              <span>{filledShape ? 'توپُر' : 'توخالی'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSnapEnabled((s) => !s)}
              className={`h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                snapEnabled
                  ? 'bg-sky-600/30 border border-sky-500/50 text-sky-200'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="تراز زاویه و شکل منظم (یا نگه داشتن Shift)"
            >
              <Magnet className="w-3.5 h-3.5" />
              <span>تراز</span>
            </button>
          </div>

          {/* Colors + Background + History + Export */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex items-center gap-1 bg-slate-950/70 border border-slate-800 rounded-xl px-2 py-1">
              {COLOR_SWATCHES.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  onClick={() => setColor(sw.hex)}
                  title={sw.label}
                  className={`w-5 h-5 rounded-full border transition-transform ${
                    color === sw.hex
                      ? 'scale-110 ring-2 ring-teal-400 border-white'
                      : 'border-slate-600 hover:scale-105'
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              ))}
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                title="انتخاب رنگ دلخواه"
                className="w-6 h-6 rounded cursor-pointer bg-transparent border-0 p-0"
              />
            </div>

            {stage.mode === 'whiteboard' && (
              <select
                value={currentBg}
                onChange={(e) => handleBackgroundChange(e.target.value as WbBgType)}
                className="h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-teal-500"
                title="نوع پس‌زمینه تخته"
              >
                {BG_OPTIONS.map((bg) => (
                  <option key={bg.id} value={bg.id}>
                    {bg.label}
                  </option>
                ))}
              </select>
            )}

            <ToolButton
              onClick={() => socket?.emit('wb:undo', { contextKey })}
              title="بازگشت (Ctrl+Z)"
            >
              <Undo2 className="w-4 h-4" />
            </ToolButton>
            <ToolButton
              onClick={() => socket?.emit('wb:redo', { contextKey })}
              title="انجام مجدد (Ctrl+Y)"
            >
              <Redo2 className="w-4 h-4" />
            </ToolButton>
            <ToolButton onClick={exportPng} title="ذخیره تخته به عنوان تصویر PNG">
              <Download className="w-4 h-4 text-emerald-400" />
            </ToolButton>
            <ToolButton onClick={handleClearBoard} title="پاک کردن کل صفحه">
              <Trash2 className="w-4 h-4 text-rose-400" />
            </ToolButton>
            <ToolButton
              active={shortcutsOpen}
              onClick={() => setShortcutsOpen((s) => !s)}
              title="راهنمای کلیدهای میانبر"
            >
              <Keyboard className="w-4 h-4" />
            </ToolButton>
          </div>
        </div>
      )}

      {/* Selected Object Floating Bar */}
      {isHost && selectedStrokeId && (
        <div className="flex items-center justify-between bg-teal-950/70 border border-teal-700/50 rounded-xl px-3 py-1.5 text-xs">
          <span className="text-teal-200">یک مورد انتخاب شده است — برای جابه‌جایی آن را بکشید</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={duplicateSelected}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>تکثیر</span>
            </button>
            <button
              type="button"
              onClick={deleteSelected}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف مورد</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Presentation / Whiteboard Canvas Box */}
      <div className="relative flex-1 min-h-0 rounded-2xl border border-slate-800 bg-slate-950 overflow-hidden flex items-center justify-center">
        {/* Scrollable Zoom Container */}
        <div className="w-full h-full overflow-auto flex items-center justify-center p-2">
          <div
            className={`relative aspect-video w-full max-w-full max-h-full rounded-xl overflow-hidden shadow-2xl border border-slate-300/20 wb-surface-${currentBg}`}
            style={{
              transform: `scale(${zoom / 100})`,
              transformOrigin: 'center center',
              transition: 'transform 150ms ease',
            }}
          >
            {/* Coordinate Plane Center Axes Overlay when coordinate bg is chosen */}
            {stage.mode === 'whiteboard' && currentBg === 'coordinate' && (
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none z-0"
                viewBox="0 0 1920 1080"
                preserveAspectRatio="none"
              >
                <line x1="0" y1="540" x2="1920" y2="540" stroke="#475569" strokeWidth="2.5" />
                <line x1="960" y1="0" x2="960" y2="1080" stroke="#475569" strokeWidth="2.5" />
                <polygon points="1912,540 1894,531 1894,549" fill="#475569" />
                <polygon points="960,8 951,26 969,26" fill="#475569" />
              </svg>
            )}

            {/* Uploaded File Viewer Layer */}
            {stage.mode === 'file' && activeFile && (
              <div className="absolute inset-0 z-[1] flex items-center justify-center bg-slate-50 text-slate-900">
                {activeFile.ext === '.pdf' && (
                  <canvas ref={pdfCanvasRef} className="max-w-full max-h-full object-contain" />
                )}
                {['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(activeFile.ext) && (
                  <img
                    ref={imgRef}
                    src={activeFile.url}
                    alt={activeFile.name}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-full object-contain"
                  />
                )}
                {activeFile.ext === '.docx' && (
                  <div ref={docContainerRef} className="w-full h-full overflow-hidden p-8 bg-white text-slate-900">
                    <div ref={docInnerRef} className="transition-transform duration-200 leading-relaxed text-base" />
                  </div>
                )}
                {!['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.docx'].includes(activeFile.ext) && (
                  <div className="p-6 max-w-2xl max-h-[85%] overflow-auto bg-white border border-slate-200 rounded-xl shadow">
                    <h4 className="font-bold text-base mb-2">{activeFile.name}</h4>
                    <pre className="whitespace-pre-wrap text-sm text-slate-700 font-sans mb-4">
                      {activeFile.previewText || 'پیش‌نمایش متنی در دسترس نیست.'}
                    </pre>
                    <a
                      href={activeFile.url}
                      download={activeFile.name}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>دانلود فایل اصلی</span>
                    </a>
                  </div>
                )}
              </div>
            )}

            {/* Annotation Canvas Layer */}
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              onMouseDown={handlePointerDown}
              onMouseMove={handlePointerMove}
              onMouseUp={handlePointerUp}
              onMouseLeave={handlePointerUp}
              onTouchStart={(e) => {
                e.preventDefault();
                handlePointerDown(e);
              }}
              onTouchMove={(e) => {
                e.preventDefault();
                handlePointerMove(e);
              }}
              onTouchEnd={handlePointerUp}
              className={`relative z-[2] w-full h-full touch-none ${
                !isHost
                  ? 'cursor-default'
                  : tool === 'select'
                  ? 'cursor-grab'
                  : tool === 'text'
                  ? 'cursor-text'
                  : 'cursor-crosshair'
              }`}
            />

            {/* Spotlight Vignette Overlay */}
            {spotlightState.active && (
              <div
                className="absolute inset-0 z-[4] pointer-events-none"
                style={{
                  background: `radial-gradient(circle 140px at ${spotlightState.x * 100}% ${
                    spotlightState.y * 100
                  }%, transparent 0%, rgba(2, 6, 23, 0.78) 100%)`,
                }}
              />
            )}

            {/* Laser Comet Trail Overlay */}
            {laserTrail.length > 0 && (
              <div className="absolute inset-0 z-[5] pointer-events-none">
                {laserTrail.map((pt, idx) => {
                  const ratio = (idx + 1) / laserTrail.length;
                  return (
                    <div
                      key={`${pt.t}-${idx}`}
                      className="absolute rounded-full -translate-x-1/2 -translate-y-1/2"
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                        width: `${6 + ratio * 12}px`,
                        height: `${6 + ratio * 12}px`,
                        opacity: ratio,
                        background:
                          idx === laserTrail.length - 1
                            ? 'radial-gradient(circle, #ffffff 10%, #ef4444 45%, rgba(239,68,68,0) 75%)'
                            : 'rgba(239, 68, 68, 0.55)',
                        boxShadow:
                          idx === laserTrail.length - 1 ? '0 0 18px 6px rgba(239, 68, 68, 0.85)' : 'none',
                      }}
                    />
                  );
                })}
              </div>
            )}

            {/* Virtual Teacher Ruler Overlay */}
            {isHost && showRuler && (
              <div
                onMouseDown={(e) => {
                  e.stopPropagation();
                  rulerDragRef.current = {
                    active: true,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: rulerPos.x,
                    origY: rulerPos.y,
                  };
                  const onMove = (me: MouseEvent) => {
                    if (!rulerDragRef.current.active) return;
                    const box = canvasRef.current?.getBoundingClientRect();
                    if (!box) return;
                    const dxPct = ((me.clientX - rulerDragRef.current.startX) / box.width) * 100;
                    const dyPct = ((me.clientY - rulerDragRef.current.startY) / box.height) * 100;
                    setRulerPos((p) => ({
                      ...p,
                      x: Math.max(0, Math.min(85, rulerDragRef.current.origX + dxPct)),
                      y: Math.max(0, Math.min(88, rulerDragRef.current.origY + dyPct)),
                    }));
                  };
                  const onUp = () => {
                    rulerDragRef.current.active = false;
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                  };
                  window.addEventListener('mousemove', onMove);
                  window.addEventListener('mouseup', onUp);
                }}
                style={{
                  left: `${rulerPos.x}%`,
                  top: `${rulerPos.y}%`,
                  transform: `rotate(${rulerPos.angle}deg)`,
                }}
                className="absolute z-[6] w-80 h-14 bg-amber-200/80 border border-amber-700/50 rounded-lg shadow-lg cursor-move select-none flex flex-col justify-between px-2 py-1 text-slate-900 backdrop-blur-[2px]"
              >
                <div className="flex items-center justify-between text-[10px] font-mono-num font-bold">
                  <span>RULER · {rulerPos.angle}°</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRulerPos((p) => ({ ...p, angle: (p.angle - 15) % 360 }));
                      }}
                      className="px-1.5 py-0.5 rounded bg-amber-900/15 hover:bg-amber-900/25"
                    >
                      -15°
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRulerPos((p) => ({ ...p, angle: (p.angle + 15) % 360 }));
                      }}
                      className="px-1.5 py-0.5 rounded bg-amber-900/15 hover:bg-amber-900/25"
                    >
                      +15°
                    </button>
                  </div>
                </div>
                <div className="w-full flex justify-between items-end border-t border-amber-900/30 pt-0.5">
                  {Array.from({ length: 17 }).map((_, i) => (
                    <span
                      key={i}
                      className={`w-px bg-slate-900/70 ${i % 4 === 0 ? 'h-3' : 'h-1.5'}`}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Floating Text / Sticky Note Editor */}
            {isHost && textDraft.open && (
              <div
                style={{
                  left: `${Math.min(62, Math.max(4, textDraft.nx * 100))}%`,
                  top: `${Math.min(62, Math.max(4, textDraft.ny * 100))}%`,
                }}
                className="absolute z-[7] w-72 bg-slate-900 border border-slate-700 rounded-xl p-2.5 shadow-2xl"
              >
                <div className="flex items-center justify-between mb-1.5 text-[11px] text-slate-300">
                  <span>{textDraft.mode === 'sticky' ? 'یادداشت چسبان' : 'افزودن متن روی تخته'}</span>
                  {textDraft.mode === 'sticky' && (
                    <div className="flex items-center gap-1">
                      {STICKY_COLORS.map((sc) => (
                        <button
                          key={sc.hex}
                          type="button"
                          onClick={() => setTextDraft((d) => ({ ...d, noteColor: sc.hex }))}
                          className={`w-4 h-4 rounded-full border ${
                            textDraft.noteColor === sc.hex ? 'border-white scale-110' : 'border-slate-600'
                          }`}
                          style={{ backgroundColor: sc.hex }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <textarea
                  rows={2}
                  autoFocus
                  value={textDraft.value}
                  onChange={(e) => setTextDraft((d) => ({ ...d, value: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      submitTextOrSticky();
                    } else if (e.key === 'Escape') {
                      setTextDraft((d) => ({ ...d, open: false }));
                    }
                  }}
                  placeholder="متن خود را بنویسید (Enter ثبت / Shift+Enter خط بعد)..."
                  className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-teal-500 resize-none"
                />

                {/* Quick Math & Science Symbols */}
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {MATH_SYMBOLS.map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setTextDraft((d) => ({ ...d, value: d.value + sym }))}
                      className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-mono-num flex items-center justify-center"
                    >
                      {sym}
                    </button>
                  ))}
                </div>

                <div className="flex items-center justify-end gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => setTextDraft((d) => ({ ...d, open: false }))}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 text-xs"
                  >
                    لغو
                  </button>
                  <button
                    type="button"
                    onClick={submitTextOrSticky}
                    className="px-3 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold"
                  >
                    ثبت روی تخته
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Floating Reactions Overlay */}
        <div className="pointer-events-none absolute bottom-4 left-4 z-10 flex flex-col gap-1.5 items-start">
          {reactions.map((r) => (
            <div
              key={r.id}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/70 text-xs text-slate-100 shadow-lg backdrop-blur-sm animate-bounce"
            >
              <span className="text-base">{r.emoji}</span>
              <span>{r.senderName}</span>
            </div>
          ))}
        </div>

        {/* Keyboard Shortcuts Cheat Sheet Popover */}
        {isHost && shortcutsOpen && (
          <div className="absolute top-3 left-3 z-30 w-64 bg-slate-900/95 border border-slate-700 rounded-xl p-3.5 shadow-2xl text-xs">
            <div className="font-bold text-white mb-2">کلیدهای میانبر معلم</div>
            <div className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-slate-300 font-mono-num">
              <span>P : قلم روان</span>
              <span>V : انتخاب/جابه‌جایی</span>
              <span>H : هایلایتر</span>
              <span>E : پاک‌کن</span>
              <span>T : متن</span>
              <span>N : یادداشت</span>
              <span>L / A : خط / فلش</span>
              <span>R / C : مستطیل / دایره</span>
              <span>Z : لیزر</span>
              <span>F : نورافکن</span>
              <span>[ / ] : اندازه قلم</span>
              <span>Ctrl+Z / Y : بازگشت</span>
            </div>
          </div>
        )}
      </div>

      {/* Stage Footer: Page Controls + Zoom + Quick Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-400">
        <div className="flex items-center gap-3">
          <span className="font-medium text-slate-200">
            {stage.mode === 'whiteboard'
              ? `تخته سفید · صفحه ${stage.wbPage} از ${stage.wbTotalPages}`
              : `فایل: ${activeFile?.name || '---'} (صفحه ${stage.filePage})`}
          </span>
          {stage.mode === 'file' && isHost && (
            <button
              type="button"
              onClick={onSwitchToWhiteboard}
              className="text-teal-400 hover:underline whitespace-nowrap"
            >
              بازگشت به تخته سفید
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Zoom Controls */}
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(75, z - 25))}
              className="p-1 text-slate-300 hover:text-white"
              title="کوچک‌نمایی"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono-num w-10 text-center text-slate-200">{zoom}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(175, z + 25))}
              className="p-1 text-slate-300 hover:text-white"
              title="بزرگ‌نمایی"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {zoom !== 100 && (
              <button
                type="button"
                onClick={() => setZoom(100)}
                className="p-1 text-slate-400 hover:text-white"
                title="بازنشانی بزرگ‌نمایی"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Page Navigation (Teacher) */}
          {isHost && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={stage.mode === 'whiteboard' ? stage.wbPage <= 1 : stage.filePage <= 1}
                onClick={() => {
                  if (stage.mode === 'whiteboard' && stage.wbPage > 1) {
                    socket?.emit('room:stage-change', { wbPage: stage.wbPage - 1 });
                  } else if (stage.mode === 'file' && stage.filePage > 1) {
                    socket?.emit('room:stage-change', { filePage: stage.filePage - 1 });
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:bg-slate-800 disabled:opacity-40 text-slate-200"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>قبل</span>
              </button>

              <span className="font-mono-num text-slate-200 px-1">
                {stage.mode === 'whiteboard'
                  ? `${stage.wbPage} / ${stage.wbTotalPages}`
                  : `${stage.filePage} / ${maxFilePages}`}
              </span>

              <button
                type="button"
                disabled={stage.mode === 'file' && stage.filePage >= maxFilePages}
                onClick={() => {
                  if (stage.mode === 'whiteboard') {
                    const nextPage = stage.wbPage + 1;
                    socket?.emit('room:stage-change', {
                      wbPage: nextPage,
                      wbTotalPages: Math.max(stage.wbTotalPages, nextPage),
                    });
                  } else if (stage.mode === 'file' && stage.filePage < maxFilePages) {
                    socket?.emit('room:stage-change', { filePage: stage.filePage + 1 });
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:bg-slate-800 disabled:opacity-40 text-slate-200"
              >
                <span>{stage.mode === 'whiteboard' && stage.wbPage >= stage.wbTotalPages ? 'صفحه جدید' : 'بعد'}</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              {stage.mode === 'whiteboard' && (
                <button
                  type="button"
                  onClick={onOpenFilesModal}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-200"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>فایل‌ها ({files.length})</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ToolButton({
  active,
  onClick,
  title,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
        active
          ? 'bg-teal-600 border-teal-500 text-white shadow'
          : 'bg-slate-950 border-slate-800 text-slate-200 hover:bg-slate-800'
      }`}
    >
      {children}
    </button>
  );
}

function ShapeIcon({ id }: { id: WbToolType }) {
  switch (id) {
    case 'line':
    case 'dashed':
      return <Minus className="w-3.5 h-3.5" />;
    case 'arrow':
      return <MoveUpRight className="w-3.5 h-3.5" />;
    case 'double-arrow':
      return <ArrowLeftRight className="w-3.5 h-3.5" />;
    case 'rect':
    case 'rounded-rect':
      return <Square className="w-3.5 h-3.5" />;
    case 'circle':
      return <Circle className="w-3.5 h-3.5" />;
    case 'triangle':
      return <Triangle className="w-3.5 h-3.5" />;
    case 'diamond':
      return <Diamond className="w-3.5 h-3.5" />;
    case 'star':
      return <Star className="w-3.5 h-3.5" />;
    case 'axis':
      return <Axis3d className="w-3.5 h-3.5" />;
    default:
      return <Shapes className="w-3.5 h-3.5" />;
  }
}
