import { Suspense } from "react";
import { CurhatClient } from "@/components/curhat/CurhatClient";

export default function CurhatPage() {
  return (
    <Suspense
      fallback={
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="text-slate-400 animate-pulse">Memuat Curhat AI...</div>
        </main>
      }
    >
      <CurhatClient />
    </Suspense>
  );
}
