"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useChatContext } from "./ChatProvider";

const BUBBLE_POS_STORAGE_KEY = "berdua:chat-bubble-pos";
const BUBBLE_SIZE = 52;
const EDGE_MARGIN = 12;

interface BubblePosition {
  side: "left" | "right";
  topPx: number;
}

function clampTopPx(rawTop: number, viewportHeight: number): number {
  const minTop = 56;
  const maxTop = Math.max(minTop, viewportHeight - BUBBLE_SIZE - 16);
  return Math.min(Math.max(rawTop, minTop), maxTop);
}

export function ChatBubble() {
  const { user, unreadCount, panelOpen, setPanelOpen, toast, dismissToast } =
    useChatContext();

  const [pos, setPos] = useState<BubblePosition>({ side: "right", topPx: 500 });
  const [draggingXY, setDraggingXY] = useState<{ x: number; y: number } | null>(
    null
  );
  const [hydrated, setHydrated] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const computeOriginCoords = useCallback((p: BubblePosition) => {
    const w = typeof window !== "undefined" ? window.innerWidth : 390;
    const h = typeof window !== "undefined" ? window.innerHeight : 844;
    const clampedY = clampTopPx(p.topPx, h);
    const x =
      p.side === "left" ? EDGE_MARGIN : Math.max(EDGE_MARGIN, w - BUBBLE_SIZE - EDGE_MARGIN);
    return { x, y: clampedY };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const h = window.innerHeight;
    let initial: BubblePosition = {
      side: "right",
      topPx: clampTopPx(h - BUBBLE_SIZE - 20, h),
    };

    try {
      const saved = window.localStorage.getItem(BUBBLE_POS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<BubblePosition>;
        if (
          (parsed.side === "left" || parsed.side === "right") &&
          typeof parsed.topPx === "number" &&
          Number.isFinite(parsed.topPx)
        ) {
          initial = {
            side: parsed.side,
            topPx: clampTopPx(parsed.topPx, h),
          };
        }
      }
    } catch {
      // Gunakan posisi default jika storage tidak tersedia
    }

    const timer = setTimeout(() => {
      setPos(initial);
      setHydrated(true);
    }, 0);

    const onResize = () => {
      setPos((prev) => ({
        ...prev,
        topPx: clampTopPx(prev.topPx, window.innerHeight),
      }));
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const coords = computeOriginCoords(pos);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: coords.x,
      originY: coords.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragStateRef.current;
    if (!d || d.pointerId !== e.pointerId) return;

    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 6) {
      return;
    }

    d.moved = true;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const nextX = Math.min(Math.max(d.originX + dx, EDGE_MARGIN), w - BUBBLE_SIZE - EDGE_MARGIN);
    const nextY = clampTopPx(d.originY + dy, h);
    setDraggingXY({ x: nextX, y: nextY });
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragStateRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragStateRef.current = null;

    if (!d.moved) {
      setDraggingXY(null);
      setPanelOpen(!panelOpen);
      return;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    const finalX = draggingXY?.x ?? d.originX;
    const finalY = draggingXY?.y ?? d.originY;

    // Snap ke tepi layar terdekat (kiri atau kanan)
    const centerX = finalX + BUBBLE_SIZE / 2;
    const snappedSide: "left" | "right" = centerX < w / 2 ? "left" : "right";
    const snappedPos: BubblePosition = {
      side: snappedSide,
      topPx: clampTopPx(finalY, h),
    };

    setPos(snappedPos);
    setDraggingXY(null);

    try {
      window.localStorage.setItem(
        BUBBLE_POS_STORAGE_KEY,
        JSON.stringify(snappedPos)
      );
    } catch {
      // ignore storage errors
    }
  };

  if (!user || !hydrated || panelOpen) return null;

  const isBlue = user.theme === "blue";
  const coords = draggingXY ?? computeOriginCoords(pos);

  return (
    <>
      {/* Toast notifikasi dalam website saat panel tertutup */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            top: Math.max(12, coords.y - 68),
            right: pos.side === "right" ? EDGE_MARGIN : undefined,
            left: pos.side === "left" ? EDGE_MARGIN : undefined,
          }}
          className="fixed z-40 max-w-[260px] animate-fade-in"
        >
          <div className="flex items-start gap-2 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur px-3.5 py-2.5 shadow-lg">
            <button
              type="button"
              onClick={() => {
                dismissToast();
                setPanelOpen(true);
              }}
              className="text-left flex-1 min-w-0"
            >
              <p className="text-xs font-semibold text-slate-900 truncate">
                {toast.senderNickname}
              </p>
              <p className="text-xs text-slate-600 truncate mt-0.5">
                {toast.preview}
              </p>
            </button>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Tutup notifikasi chat"
              className="text-slate-400 hover:text-slate-600 text-xs px-1"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Floating draggable bubble */}
      <button
        type="button"
        aria-label={
          unreadCount > 0
            ? `Buka chat, ${unreadCount} pesan belum dibaca`
            : "Buka chat"
        }
        data-testid="chat-bubble"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={{
          left: coords.x,
          top: coords.y,
          width: BUBBLE_SIZE,
          height: BUBBLE_SIZE,
          touchAction: "none",
        }}
        className={`fixed z-40 rounded-full shadow-lg flex items-center justify-center text-white select-none cursor-grab active:cursor-grabbing ${
          draggingXY ? "" : "transition-all duration-150"
        } ${
          isBlue
            ? "bg-blue-500 hover:bg-blue-600 ring-4 ring-blue-100"
            : "bg-pink-500 hover:bg-pink-600 ring-4 ring-pink-100"
        }`}
      >
        <span className="text-xl" aria-hidden="true">
          💬
        </span>

        {unreadCount > 0 && (
          <span
            data-testid="chat-unread-badge"
            className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center shadow ring-2 ring-white"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
    </>
  );
}
