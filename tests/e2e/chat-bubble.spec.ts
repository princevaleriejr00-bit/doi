import { test, expect, type Page } from "@playwright/test";

async function loginAs(page: Page, nickname: string, pin: string) {
  await page.goto("/login");
  await expect(page.getByTestId("chat-bubble")).toHaveCount(0);

  await page.getByRole("radio", { name: nickname }).waitFor({ state: "visible" });
  await page.getByRole("radio", { name: nickname }).click();
  await page.getByLabel("Digit PIN ke-1").waitFor({ state: "visible" });

  for (let i = 0; i < 6; i++) {
    await page.getByLabel(`Digit PIN ke-${i + 1}`).fill(pin[i]);
  }

  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL("**/lobby");
  await expect(page.getByTestId("chat-bubble")).toBeVisible();
}

test.describe("Floating chat bubble while playing & consent UI E2E", () => {
  test("bubble stays non-destructive during gameplay, syncs unread/read receipts, remember/delete, and curhat chat consent defaults off", async ({
    browser,
  }) => {
    const contextA = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const contextB = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });

    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    try {
      await Promise.all([
        loginAs(pageA, "PemainBiru", "112233"),
        loginAs(pageB, "PemainPink", "445566"),
      ]);

      // Masuk Kotak Jujur & siap main
      await pageA.getByRole("button", { name: /Kotak Jujur/i }).click();
      await pageA.waitForURL("**/play/**");
      await pageB.getByRole("button", { name: /Kotak Jujur/i }).click();
      await pageB.waitForURL("**/play/**");

      await pageA.getByRole("button", { name: "Siap main!" }).click();
      await pageB.getByRole("button", { name: "Siap main!" }).click();
      await expect(pageA.getByLabel("Tulis jawaban jujurmu")).toBeVisible();

      // Tulis draf jawaban game (belum dikirim)
      const inProgressDraft = "JAWABAN_GAME_YANG_BELUM_DIKIRIM";
      await pageA.getByLabel("Tulis jawaban jujurmu").fill(inProgressDraft);

      // Buka panel chat sambil bermain -> game textarea harus tetap utuh setelah tutup
      await pageA.getByTestId("chat-bubble").click();
      await expect(pageA.getByTestId("chat-panel")).toBeVisible();

      // Kirim pesan chat dari Pemain A
      const chatText = "Semangat mainnya ya 💙";
      await pageA.getByLabel("Ketik pesan chat").fill(chatText);
      await pageA.getByRole("button", { name: "Kirim", exact: true }).click();
      await expect(pageA.getByTestId("chat-panel").getByText(chatText)).toBeVisible();

      // Tutup panel chat di Pemain A -> jawaban game masih ada!
      await pageA.getByRole("button", { name: "Tutup panel chat" }).click();
      await expect(pageA.getByTestId("chat-panel")).toHaveCount(0);
      await expect(pageA.getByLabel("Tulis jawaban jujurmu")).toHaveValue(inProgressDraft);

      // Pemain B melihat badge belum dibaca = 1 di bubble
      await expect(pageB.getByTestId("chat-unread-badge")).toHaveText("1");

      // Pemain B buka chat -> pesan terbaca, badge hilang, Pemain A lihat Dibaca
      await pageB.getByTestId("chat-bubble").click();
      await expect(pageB.getByTestId("chat-panel").getByText(chatText)).toBeVisible();

      await pageA.getByTestId("chat-bubble").click();
      await expect(pageA.getByTestId("chat-panel").getByText("Dibaca ✓✓")).toBeVisible();

      // Pemain A tandai "Ingat ini" lalu hapus pesan
      await pageA.getByRole("button", { name: "Ingat ini" }).click();
      await expect(pageA.getByTestId("chat-panel").getByText("⭐ Diingat")).toBeVisible();

      await pageA.getByRole("button", { name: "Hapus", exact: true }).click();
      await pageA.getByRole("button", { name: "Yakin hapus?" }).click();
      await expect(pageA.getByTestId("chat-panel").getByText("Pesan dihapus")).toBeVisible();
      await expect(pageB.getByTestId("chat-panel").getByText("Pesan dihapus")).toBeVisible();

      // Keluar dari game dan pastikan Curhat AI sementara tersembunyi di Lobby,
      // namun rute /curhat masih tetap dapat dibuka langsung untuk pengembangan
      await pageA.getByRole("button", { name: "Tutup panel chat" }).click();
      await pageA.getByRole("button", { name: "Keluar" }).click();
      await pageA.waitForURL("**/lobby");
      await expect(pageA.getByRole("button", { name: /Curhat AI/i })).toHaveCount(0);
      await pageA.goto("/curhat");
      await pageA.waitForURL("**/curhat");

      await expect(pageA.getByRole("heading", { name: /Curhat AI/i })).toBeVisible();
      await expect(pageA.getByText("AI boleh membaca jawabanku di game")).toHaveCount(0);
      await expect(pageA.getByText("AI boleh membaca chat kita")).toHaveCount(0);
      await expect(pageA.getByText("Sebelum kamu mulai curhat")).toHaveCount(0);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
