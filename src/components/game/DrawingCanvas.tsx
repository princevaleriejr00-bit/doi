"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DrawingPoint, DrawingStroke, DrawingTool } from "@/lib/game/types";
import {
  GAMBAR_MAX_STROKE_POINTS,
  GAMBAR_MAX_STROKES,
} from "@/lib/constants";

const PALETTE_COLORS = [
  { hex: "#0f172a", label: "Hitam" },
  { hex: "#3b82f6", label: "Biru" },
  { hex: "#ec4899", label: "Pink" },
  { hex: "#ef4444", label: "Merah" },
  { hex: "#f59e0b", label: "Oranye" },
  { hex: "#22c55e", label: "Hijau" },
  { hex: "#92400e", label: "Coklat" },
] as const;

const BRUSH_SIZES = [
  { size: 3, dotClass: "w-2 h-2", label: "Tipis" },
  { size: 6, dotClass: "w-3 h-3", label: "Sedang" },
  { size: 12, dotClass: "w-4 h-4", label: "Tebal" },
] as const;

const TOOL_OPTIONS: Array<{
  id: DrawingTool;
  label: string;
}> = [
  { id: "pen", label: "Kuas" },
  { id: "rect", label: "Kotak" },
  { id: "circle", label: "Bulat" },
  { id: "triangle", label: "Segitiga" },
  { id: "eraser", label: "Hapus" },
];

function roundCoord(n: number): number {
  const clamped = Math.max(0, Math.min(1, n));
  return Math.round(clamped * 10000) / 10000;
}

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: DrawingStroke,
  w: number,
  h: number
) {
  if (stroke.points.length === 0) return;

  const isEraser = stroke.tool === "eraser";
  const scaleFactor = Math.max(0.45, w / 340);
  const lineWidth = stroke.size * scaleFactor * (isEraser ? 2.2 : 1);

  ctx.save();
  ctx.strokeStyle = isEraser ? "#ffffff" : stroke.color;
  ctx.fillStyle = isEraser ? "#ffffff" : stroke.color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const pts = stroke.points;

  if (stroke.tool === "pen" || stroke.tool === "eraser") {
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x * w, pts[0].y * h, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = ((pts[i].x + pts[i + 1].x) / 2) * w;
      const midY = ((pts[i].y + pts[i + 1].y) / 2) * h;
      ctx.quadraticCurveTo(pts[i].x * w, pts[i].y * h, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * w, last.y * h);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const p0 = pts[0];
  const p1 = pts[pts.length - 1];
  const minX = Math.min(p0.x, p1.x) * w;
  const maxX = Math.max(p0.x, p1.x) * w;
  const minY = Math.min(p0.y, p1.y) * h;
  const maxY = Math.max(p0.y, p1.y) * h;
  const boxW = Math.max(1, maxX - minX);
  const boxH = Math.max(1, maxY - minY);

  if (stroke.tool === "rect") {
    ctx.beginPath();
    ctx.strokeRect(minX, minY, boxW, boxH);
  } else if (stroke.tool === "circle") {
    const cx = minX + boxW / 2;
    const cy = minY + boxH / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, boxW / 2), Math.max(1, boxH / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (stroke.tool === "triangle") {
    const apexX = (minX + maxX) / 2;
    ctx.beginPath();
    ctx.moveTo(apexX, minY);
    ctx.lineTo(maxX, maxY);
    ctx.lineTo(minX, maxY);
    ctx.closePath();
    ctx.stroke();
  }

  ctx.restore();
}

function ToolIcon({ tool }: { tool: DrawingTool }) {
  switch (tool) {
    case "pen":
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      );
    case "rect":
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="5" width="16" height="14" rx="1.5" />
        </svg>
      );
    case "circle":
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
    case "triangle":
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 4L20 19H4Z" />
        </svg>
      );
    case "eraser":
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
          <path d="M22 21H7" />
          <path d="m5 11 9 9" />
        </svg>
      );
  }
}

interface DrawingCanvasProps {
  strokes: DrawingStroke[];
  editable?: boolean;
  onStrokesChange?: (next: DrawingStroke[]) => void;
  statusNote?: string | null;
  className?: string;
}

export function DrawingCanvas({
  strokes,
  editable = false,
  onStrokesChange,
  statusNote,
  className = "",
}: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<DrawingStroke[]>(strokes);
  const activeStrokeRef = useRef<DrawingStroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const [tool, setTool] = useState<DrawingTool>("pen");
  const [color, setColor] = useState<string>("#0f172a");
  const [brushSize, setBrushSize] = useState<number>(6);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const cssWidth = canvas.clientWidth;
    const cssHeight = canvas.clientHeight;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(cssHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    for (const s of strokesRef.current) {
      drawStrokeOnContext(ctx, s, cssWidth, cssHeight);
    }
    if (activeStrokeRef.current) {
      drawStrokeOnContext(ctx, activeStrokeRef.current, cssWidth, cssHeight);
    }
  }, []);

  useEffect(() => {
    strokesRef.current = strokes;
    redraw();
  }, [strokes, redraw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => redraw());
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [redraw]);

  const toNormalizedPoint = (
    e: React.PointerEvent<HTMLCanvasElement>
  ): DrawingPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(1, rect.width);
    const y = (e.clientY - rect.top) / Math.max(1, rect.height);
    return { x: roundCoord(x), y: roundCoord(y) };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editable || !onStrokesChange) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (strokesRef.current.length >= GAMBAR_MAX_STROKES) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    const pt = toNormalizedPoint(e);
    activeStrokeRef.current = {
      id: `s-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tool,
      color: tool === "eraser" ? "#ffffff" : color,
      size: brushSize,
      points: tool === "pen" || tool === "eraser" ? [pt] : [pt, pt],
    };
    redraw();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editable || activePointerIdRef.current !== e.pointerId) return;
    const active = activeStrokeRef.current;
    if (!active) return;

    e.preventDefault();
    const pt = toNormalizedPoint(e);

    if (active.tool === "pen" || active.tool === "eraser") {
      const prev = active.points[active.points.length - 1];
      const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      if (dist < 0.004) return;
      if (active.points.length < GAMBAR_MAX_STROKE_POINTS) {
        active.points = [...active.points, pt];
      }
    } else {
      active.points = [active.points[0], pt];
    }

    redraw();
  };

  const commitActiveStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (!finished || !onStrokesChange) {
      redraw();
      return;
    }

    const next = [...strokesRef.current, finished].slice(0, GAMBAR_MAX_STROKES);
    strokesRef.current = next;
    redraw();
    onStrokesChange(next);
  };

  const handleUndo = () => {
    if (!editable || !onStrokesChange || strokes.length === 0) return;
    const next = strokes.slice(0, -1);
    onStrokesChange(next);
  };

  const handleClear = () => {
    if (!editable || !onStrokesChange || strokes.length === 0) return;
    onStrokesChange([]);
  };

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      {/* Papan tulis */}
      <div className="relative rounded-2xl border-2 border-slate-200 bg-white shadow-sm overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={commitActiveStroke}
          onPointerCancel={commitActiveStroke}
          aria-label={editable ? "Papan tulis untuk menggambar" : "Gambar papan tulis"}
          className={`block w-full aspect-[4/3] bg-white select-none ${
            editable ? "touch-none cursor-crosshair" : ""
          }`}
        />
        {statusNote && (
          <span className="pointer-events-none absolute top-2 right-2 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100/90 text-slate-600 border border-slate-200">
            {statusNote}
          </span>
        )}
      </div>

      {/* Toolbar pelukis */}
      {editable && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3 flex flex-col gap-2.5">
          {/* Baris 1: Alat & Bentuk (Kuas, Kotak, Bulat, Segitiga, Hapus) */}
          <div className="grid grid-cols-5 gap-1.5">
            {TOOL_OPTIONS.map((opt) => {
              const active = tool === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTool(opt.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-xl border text-[11px] font-medium transition-colors ${
                    active
                      ? "border-blue-500 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <ToolIcon tool={opt.id} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Baris 2: Warna & Ukuran Kuas */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5" role="group" aria-label="Warna spidol">
              {PALETTE_COLORS.map((c) => {
                const selected = tool !== "eraser" && color === c.hex;
                return (
                  <button
                    key={c.hex}
                    type="button"
                    aria-label={`Warna ${c.label}`}
                    onClick={() => {
                      setColor(c.hex);
                      if (tool === "eraser") setTool("pen");
                    }}
                    className={`w-6 h-6 rounded-full border-2 transition-transform ${
                      selected
                        ? "border-slate-900 scale-110 ring-2 ring-blue-300"
                        : "border-slate-200 hover:scale-105"
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-1.5" role="group" aria-label="Ukuran kuas">
              {BRUSH_SIZES.map((b) => {
                const selected = brushSize === b.size;
                return (
                  <button
                    key={b.size}
                    type="button"
                    aria-label={`Ukuran ${b.label}`}
                    onClick={() => setBrushSize(b.size)}
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors ${
                      selected
                        ? "border-blue-500 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                    }`}
                  >
                    <span className={`rounded-full bg-current ${b.dotClass}`} />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Baris 3: Undo & Bersihkan */}
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <span className="text-[11px] text-slate-400">
              {strokes.length}/{GAMBAR_MAX_STROKES} goresan
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={handleUndo}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-40"
              >
                Undo
              </button>
              <button
                type="button"
                disabled={strokes.length === 0}
                onClick={handleClear}
                className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium disabled:opacity-40"
              >
                Bersihkan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
