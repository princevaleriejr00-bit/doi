import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAuthFromCookies } from "@/lib/auth";

async function AuthRedirect(): Promise<React.ReactNode> {
  const user = await getAuthFromCookies();
  if (user) {
    redirect("/lobby");
  }
  redirect("/login");
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <main className="flex-1 flex items-center justify-center">
          <div className="text-slate-400 animate-pulse">Memuat...</div>
        </main>
      }
    >
      <AuthRedirect />
    </Suspense>
  );
}
