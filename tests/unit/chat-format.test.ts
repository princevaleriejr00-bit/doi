import { describe, it, expect } from "vitest";
import {
  countChars,
  formatLocalDateSeparator,
  parseMessageSegments,
} from "@/lib/chat/format";

describe("chat formatting and XSS-safe link parsing", () => {
  it("parses safe http/https URLs and ignores unsafe schemes or raw HTML", () => {
    const htmlAttack =
      "<script>alert(1)</script> Cek https://example.com/a?x=1, bukan javascript:alert(2)";
    const segs = parseMessageSegments(htmlAttack);

    expect(segs).toEqual([
      { type: "text", value: "<script>alert(1)</script> Cek " },
      {
        type: "link",
        value: "https://example.com/a?x=1",
        href: "https://example.com/a?x=1",
      },
      { type: "text", value: ", bukan javascript:alert(2)" },
    ]);
  });

  it("counts Unicode emojis accurately for 1000-char limit", () => {
    expect(countChars("Halo 💙💗!")).toBe(8);
  });

  it("formats local date separators for Hari ini and Kemarin", () => {
    const now = new Date();
    expect(formatLocalDateSeparator(now.toISOString(), now)).toBe("Hari ini");

    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    expect(formatLocalDateSeparator(yesterday.toISOString(), now)).toBe(
      "Kemarin"
    );
  });
});
