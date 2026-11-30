import { test, expect, type Page } from "@playwright/test";

async function loginAs(page: Page, nickname: string, pin: string) {
  await page.goto("/login");
  // Wait for accounts to load (radio buttons appear)
  await page.getByRole("radio", { name: nickname }).waitFor({ state: "visible" });
  await page.getByRole("radio", { name: nickname }).click();

  // Wait for PIN inputs to appear
  await page.getByLabel("Digit PIN ke-1").waitFor({ state: "visible" });

  for (let i = 0; i < 6; i++) {
    await page.getByLabel(`Digit PIN ke-${i + 1}`).fill(pin[i]);
  }

  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL("**/lobby");
  await expect(page.getByRole("heading", { name: new RegExp(nickname) })).toBeVisible();
}

test.describe("Two-player live game & privacy E2E", () => {
  test("two browser contexts play Seberapa Kenal live, enforce reveal privacy, survive reload and offline disconnect", async ({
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

      // Keduanya masuk mode Seberapa Kenal
      await pageA.getByRole("button", { name: /Seberapa Kenal/i }).click();
      await pageA.waitForURL("**/play/**");

      await pageB.getByRole("button", { name: /Seberapa Kenal/i }).click();
      await pageB.waitForURL("**/play/**");

      expect(pageB.url()).toBe(pageA.url());
      const sessionId = pageA.url().split("/play/")[1];

      // Keduanya klik Siap main!
      await pageA.getByRole("button", { name: "Siap main!" }).click();
      await pageB.getByRole("button", { name: "Siap main!" }).click();

      // Keduanya melihat Soal 1 dari 10 dengan teks yang sama
      await expect(pageA.getByText("Soal 1 dari 10")).toBeVisible();
      await expect(pageB.getByText("Soal 1 dari 10")).toBeVisible();

      const qTextA = await pageA.locator("section p.font-semibold").first().innerText();
      const qTextB = await pageB.locator("section p.font-semibold").first().innerText();
      expect(qTextB).toBe(qTextA);

      // Pemain A pilih jawaban 1 & tebakan 2, lalu kirim
      const step1ButtonsA = pageA
        .locator("div:has(> h3:has-text('1. Jawabanku sendiri')) button");
      const step2ButtonsA = pageA
        .locator("div:has(> h3:has-text('2. Tebakanku')) button");

      await step1ButtonsA.nth(0).click();
      await step2ButtonsA.nth(1).click();
      await pageA.getByRole("button", { name: "Kirim jawaban" }).click();

      await expect(pageA.getByText(/Menunggu jawaban PemainPink/)).toBeVisible();

      // Cek via inspect/API di contextB bahwa jawaban A TIDAK bocor sebelum B menjawab!
      const rawSessionApiB = await pageB.evaluate(async (sid) => {
        const res = await fetch(`/api/sessions/${sid}`, { cache: "no-store" });
        return res.json();
      }, sessionId);
      expect(rawSessionApiB.currentQuestion.phase).toBe("answering");
      expect(rawSessionApiB.currentQuestion.partnerAnswer).toBeNull();
      expect(rawSessionApiB.currentQuestion.partnerGuess).toBeNull();

      // Pemain B kirim jawaban 1 (cocok dengan tebakan A) & tebakan 0 (cocok dengan jawaban A)
      const step1ButtonsB = pageB
        .locator("div:has(> h3:has-text('1. Jawabanku sendiri')) button");
      const step2ButtonsB = pageB
        .locator("div:has(> h3:has-text('2. Tebakanku')) button");

      await step1ButtonsB.nth(1).click();
      await step2ButtonsB.nth(0).click();
      await pageB.getByRole("button", { name: "Kirim jawaban" }).click();

      // Keduanya terbuka barengan dengan +1 poin!
      await expect(pageA.getByText("Tebakan benar +1").first()).toBeVisible();
      await expect(pageB.getByText("Tebakan benar +1").first()).toBeVisible();

      // Reload halaman di Pemain A -> tetap kembali ke soal 1 revealed!
      await pageA.reload();
      await expect(pageA.getByText("Soal 1 dari 10")).toBeVisible();
      await expect(pageA.getByRole("button", { name: "Lanjut" })).toBeVisible();

      // Simulasikan koneksi putus sementara di Pemain A lalu sambung lagi
      await contextA.setOffline(true);
      await pageA.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect(pageA.getByText(/offline|terganggu/i)).toBeVisible();
      await contextA.setOffline(false);
      await pageA.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(pageA.getByText(/offline|terganggu/i)).toBeHidden();

      // Keduanya klik Lanjut -> pindah ke Soal 2 dari 10
      await pageA.getByRole("button", { name: "Lanjut" }).click();
      await pageB.getByRole("button", { name: "Lanjut" }).click();

      await expect(pageA.getByText("Soal 2 dari 10")).toBeVisible();
      await expect(pageB.getByText("Soal 2 dari 10")).toBeVisible();

      // Keluar dari sesi agar bersih
      await pageA.getByRole("button", { name: "Keluar" }).click();
      await pageA.waitForURL("**/lobby");
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test("Kotak Jujur skip protects secret partial answer and Curhat shows unavailable when no OpenRouter key", async ({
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

      await pageA.getByRole("button", { name: /Kotak Jujur/i }).click();
      await pageA.waitForURL("**/play/**");

      await pageB.getByRole("button", { name: /Kotak Jujur/i }).click();
      await pageB.waitForURL("**/play/**");

      await pageA.getByRole("button", { name: "Siap main!" }).click();
      await pageB.getByRole("button", { name: "Siap main!" }).click();

      await expect(pageA.getByText("Level 1 · Ringan")).toBeVisible();
      await expect(pageB.getByText("Level 1 · Ringan")).toBeVisible();

      // Pemain A tulis jawaban rahasia
      const secretText = "RAHASIA_E2E_JANGAN_DIBUKA";
      await pageA.getByLabel("Tulis jawaban jujurmu").fill(secretText);
      await pageA.getByRole("button", { name: "Kirim jawaban" }).click();
      await expect(pageA.getByText(/Menunggu PemainPink/)).toBeVisible();

      // Pemain B klik Belum siap jawab -> lewati tanpa membuka jawaban A
      await pageB.getByRole("button", { name: "Belum siap jawab" }).click();

      await expect(pageB.getByText("Soal 2 dari 5")).toBeVisible();
      await expect(pageA.getByText("Soal 2 dari 5")).toBeVisible();
      await expect(
        pageA.getByText(/Soal sebelumnya dilewati bersama/)
      ).toBeVisible();
      expect(await pageB.content()).not.toContain(secretText);

      // Cek halaman Curhat saat OpenRouter key tidak diset -> "Curhat sedang tidak tersedia"
      await pageB.getByRole("button", { name: "Keluar" }).click();
      await pageB.waitForURL("**/lobby");
      await pageB.getByRole("button", { name: /Curhat AI/i }).click();
      await pageB.waitForURL("**/curhat");

      await expect(pageB.getByText("Curhat sedang tidak tersedia")).toBeVisible();
      const localStorageLen = await pageB.evaluate(() => localStorage.length);
      expect(localStorageLen).toBe(0);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
