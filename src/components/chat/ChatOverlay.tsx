"use client";

import { usePathname } from "next/navigation";
import { ChatBubble } from "./ChatBubble";
import { ChatPanel } from "./ChatPanel";

export function ChatOverlay() {
  const pathname = usePathname();
  if (pathname === "/login") return null;

  return (
    <>
      <ChatBubble />
      <ChatPanel />
    </>
  );
}
