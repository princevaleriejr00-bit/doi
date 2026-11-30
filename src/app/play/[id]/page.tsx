import { Suspense } from "react";
import { PlaySessionClient } from "@/components/game/PlaySessionClient";

export default function PlaySessionPage() {
  return (
    <Suspense
      fallback={
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="text-slate-400 animate-pulse">Memuat ruang main...</div>
        </main>
      }
    >
      <PlaySessionClient />
    </Suspense>
  );
}
