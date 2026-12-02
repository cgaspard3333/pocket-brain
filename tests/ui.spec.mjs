// Tests de l'interface de Pocket Brain avec le moteur factice (?fake=1).
// Le moteur factice répond en reprenant le dernier message, suivi d'un tableau, d'un bloc de code et de formules.
import { test, expect } from "@playwright/test";

// Synthèse vocale simulée : on enregistre ce qui serait lu (la vraie voix n'est pas disponible en headless).
async function stubSpeech(page) {
  await page.addInitScript(() => {
    window.__spoken = []; window.__cancels = 0;
    const fake = {
      speak: (u) => { window.__spoken.push(u.text); setTimeout(() => u.onend?.(), window.__speakMs || 50); },
      cancel: () => { window.__cancels++; }, getVoices: () => [], addEventListener: () => {},
    };
    Object.defineProperty(window, "speechSynthesis", { value: fake, configurable: true });
  });
}

async function start(page, { lang = "fr", seed } = {}) {
  await stubSpeech(page);
  await page.addInitScript(([lang, seed]) => {
    if (sessionStorage.getItem("__init")) return; // une seule fois : les rechargements gardent l'état
    sessionStorage.setItem("__init", "1");
    localStorage.setItem("pocketbrain-lang", lang);
    if (seed) localStorage.setItem("gemma4-conversations-v1", JSON.stringify(seed));
  }, [lang, seed || null]);
  await page.goto("/?fake=1");
  await page.waitForFunction(() => window.pocketBrainReady);
}

async function load(page) {
  await page.locator("#start").click();
  await expect(page.locator("#input")).toBeEnabled();
}

async function ask(page, text) {
  const n = await page.locator(".msg.bot .actions").count();
  await page.locator("#input").fill(text);
  await page.locator("#send").click();
  await expect(page.locator(".msg.bot .actions")).toHaveCount(n + 1);
}

test("réponse en Markdown : tableau, code coloré avec copie, formules", async ({ page }) => {
  await start(page);
  await load(page);
  await ask(page, "Bonjour **gras**");
  const bot = page.locator(".msg.bot").last();
  await expect(bot.locator("strong")).toHaveText("gras");
  await expect(bot.locator("table th")).toHaveText(["Nom", "Valeur"]);
  await expect(bot.locator("table td").nth(1)).toHaveCSS("text-align", "right");
  await expect(bot.locator(".codehead span").first()).toHaveText("js");
  await expect(bot.locator("code .hljs-keyword")).toHaveText("const"); // highlight.js (jsDelivr)
  await expect(bot.locator(".math .katex")).toHaveCount(2); // KaTeX : en ligne et en bloc
  await bot.locator(".copycode").click();
  await expect(bot.locator(".copycode")).toContainText("Copié");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("const x = 42;");
});

test("actions sous la réponse : copier, lire à voix haute, régénérer", async ({ page }) => {
  await start(page);
  await load(page);
  await ask(page, "Première question");
  const bot = page.locator(".msg.bot").last();
  await bot.locator('[data-act="copy"]').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Première question");
  await bot.locator('[data-act="speak"]').click();
  await expect.poll(() => page.evaluate(() => window.__spoken.join(" "))).toContain("Première question");
  // Régénérer remplace la dernière réponse au lieu d'en ajouter une.
  await page.locator('[data-act="regen"]').click();
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Réponse 2");
  await expect(page.locator(".msg.bot")).toHaveCount(1);
  // Seule la dernière réponse peut être régénérée.
  await ask(page, "Deuxième question");
  await expect(page.locator('[data-act="regen"]')).toHaveCount(1);
});

test("lecture à voix haute : phrases longues lues en entier, nombres décimaux intacts", async ({ page }) => {
  await start(page);
  await load(page);
  const long = "Pour préparer cette recette il faut d'abord faire chauffer une grande casserole d'eau salée, puis pendant que l'eau chauffe éplucher et émincer finement deux gousses d'ail, ensuite faire revenir l'ail dans l'huile d'olive à feu doux sans le laisser brunir, et enfin mélanger le tout avec les pâtes égouttées";
  await ask(page, long + ". Le prix est de 3.5 euros.");
  await page.locator(".msg.bot").last().locator('[data-act="speak"]').click();
  await expect.poll(() => page.evaluate(() => window.__spoken.join(" "))).toContain("3.5 euros");
  const spoken = await page.evaluate(() => window.__spoken.join(" "));
  expect(spoken).toContain("Pour préparer cette recette");
  expect(spoken).toContain("les pâtes égouttées");
  expect(await page.evaluate(() => Math.max(...window.__spoken.map((x) => x.length)))).toBeLessThanOrEqual(280);
});

test("lecture automatique pendant la génération : tout est lu, une seule fois", async ({ page }) => {
  await start(page);
  await page.evaluate(() => { const c = document.getElementById("o-tts"); c.checked = true; c.dispatchEvent(new Event("change")); });
  await load(page);
  await ask(page, "Première phrase de la question. Deuxième phrase, un peu plus longue que la première, pour la file.");
  await expect.poll(() => page.evaluate(() => window.__spoken.join(" ")), { timeout: 5000 }).toContain("Formule");
  const spoken = await page.evaluate(() => window.__spoken.join(" "));
  expect(spoken.match(/Réponse 1/g)).toHaveLength(1);
  expect(spoken.match(/Deuxième phrase/g)).toHaveLength(1);
  expect(spoken).toContain("Formule E = mc 2");
  expect(spoken).not.toContain("$"); // formule en bloc pas lue pendant qu'elle s'écrit
});

test("régénérer une réponse à une image : l'image est renvoyée", async ({ page }) => {
  await start(page);
  await load(page);
  // PNG 1×1
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.locator("#imgfile").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  await page.locator("#send").click();
  await expect(page.locator(".msg.bot .body p").first()).toContainText("[image]");
  await expect.poll(() => page.evaluate(() => !!document.querySelector(".msg.user img")?.src)).toBe(true);
  await page.waitForTimeout(300); // miniature enregistrée
  await page.locator('[data-act="regen"]').click();
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Réponse 2 — [image]");
});

test("modifier un message et le renvoyer", async ({ page }) => {
  await start(page);
  await load(page);
  await ask(page, "Texte initial");
  await page.locator(".msg.user .editbtn").click({ force: true });
  await page.locator(".msg.user textarea").fill("Texte corrigé");
  await page.locator(".msg.user .editbar .primary").click();
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Texte corrigé");
  await expect(page.locator(".msg.user")).toHaveCount(1);
});

test("document joint : texte envoyé au modèle, gardé à la régénération", async ({ page }) => {
  await start(page);
  await load(page);
  await page.locator("#imgfile").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Le chat dort sur le tapis.") });
  await expect(page.locator("#docchip")).toContainText("notes.txt");
  await expect(page.locator("#docchip")).toContainText("caractères");
  await page.locator("#send").click(); // sans question : « Résume ce document. »
  await expect(page.locator(".msg.user .docpill")).toContainText("notes.txt");
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Le chat dort sur le tapis.");
  await expect(page.locator("#docchip")).toBeHidden();
  await page.locator('[data-act="regen"]').click();
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Réponse 2");
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Le chat dort sur le tapis.");
});

test("conversations : migration vers IndexedDB, recherche, renommage, rechargement", async ({ page }) => {
  const seed = [
    { id: "a1", title: "Recette de crêpes", updated: Date.now() - 1000, msgs: [{ role: "user", text: "Comment faire des crêpes ?" }, { role: "assistant", text: "Avec de la farine." }], hist: [] },
    { id: "b2", title: "Voyage", updated: Date.now() - 2000, msgs: [{ role: "user", text: "Que voir à Lyon ?" }, { role: "assistant", text: "La basilique de Fourvière." }], hist: [] },
  ];
  await start(page, { seed });
  expect(await page.evaluate(() => localStorage.getItem("gemma4-conversations-v1"))).toBeNull();
  await page.locator("#menu-btn").click();
  await expect(page.locator(".conv")).toHaveCount(2);
  // Recherche dans le texte des messages, sans accents.
  await page.locator("#convsearch").fill("fourviere");
  await expect(page.locator(".conv")).toHaveCount(1);
  await expect(page.locator(".conv .snip")).toContainText("Fourvière");
  await page.locator("#convsearch").fill("introuvable");
  await expect(page.locator("#convlist")).toContainText("Aucun résultat.");
  await page.locator("#convsearch").fill("");
  // Renommer.
  await page.locator(".conv").first().getByRole("button", { name: "Renommer la conversation" }).click();
  await page.locator(".conv .t input").fill("Crêpes du dimanche");
  await page.locator(".conv .t input").press("Enter");
  await expect(page.locator(".conv").first()).toContainText("Crêpes du dimanche");
  // Tout est retrouvé après rechargement (IndexedDB), une fois l'écriture terminée.
  await expect.poll(() => page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open("pocket-brain");
    r.onsuccess = () => { const q = r.result.transaction("conversations").objectStore("conversations").get("a1"); q.onsuccess = () => { res(q.result?.title); r.result.close(); }; };
  }))).toBe("Crêpes du dimanche");
  await page.reload();
  await page.waitForFunction(() => window.pocketBrainReady);
  await page.locator("#menu-btn").click();
  await expect(page.locator(".conv")).toHaveCount(2);
  await expect(page.locator("#convlist")).toContainText("Crêpes du dimanche");
  await page.locator(".conv", { hasText: "Crêpes du dimanche" }).click();
  await expect(page.locator(".msg.bot .body")).toContainText("Avec de la farine.");
});

test("assistants prédéfinis : remplissent le prompt système", async ({ page }) => {
  await start(page);
  await page.locator("#settings-btn").click();
  await page.locator("#o-preset").selectOption("code");
  await expect(page.locator("#o-sys")).toHaveValue(/développeur expérimenté/);
  await page.locator("#o-sys").fill("Mon prompt à moi");
  await page.locator("#o-sys").blur();
  await expect(page.locator("#o-preset")).toHaveValue("custom");
  await page.reload();
  await page.waitForFunction(() => window.pocketBrainReady);
  await expect(page.locator("#o-sys")).toHaveValue("Mon prompt à moi");
  await expect(page.locator("#o-preset")).toHaveValue("custom");
});

test("interface en anglais (contenu des messages non traduit)", async ({ page }) => {
  await start(page, { lang: "en" });
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#start")).toContainText("Start");
  await expect(page.locator("#convtitle")).toHaveText("New conversation");
  await page.locator("#settings-btn").click();
  await expect(page.locator("#settings .sheethead")).toContainText("Settings");
  await expect(page.locator("#load")).toContainText("Load model");
  await expect(page.locator("#o-preset option").nth(1)).toHaveText("General");
  await page.keyboard.press("Escape");
  await load(page);
  await ask(page, "Réglages Bonjour");
  // « Réglages » est une étiquette traduite ailleurs, mais reste tel quel dans un message.
  await expect(page.locator(".msg.user .utext")).toHaveText("Réglages Bonjour");
  await expect(page.locator(".msg.bot .body p").first()).toContainText("Réglages Bonjour");
  await expect(page.locator(".copycode").first()).toContainText("Copy");
  await expect(page.locator('[data-act="regen"]')).toHaveAttribute("title", "Regenerate");
  // Retour au français (le modèle est chargé : la page propose de recharger).
  await page.locator("#settings-btn").click();
  await page.locator("#o-lang").selectOption("fr");
  await page.locator("#snack button").click();
  await page.waitForFunction(() => window.pocketBrainReady);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.locator("#settings .sheethead")).toContainText("Réglages");
});

test("appli installable : manifeste, icônes et service worker", async ({ page, request }) => {
  const man = await (await request.get("/manifest.webmanifest")).json();
  expect(man.display).toBe("standalone");
  for (const i of man.icons) expect((await request.get(i.src)).ok()).toBe(true);
  await start(page);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 }).catch(() => page.reload());
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 });
  const shell = await page.evaluate(async () => (await (await caches.open("pb-shell-v1")).keys()).map((r) => new URL(r.url).pathname));
  expect(shell).toContain("/index.html");
});

test("partager vers Pocket Brain : texte et fichier dans la zone de saisie", async ({ page }) => {
  await start(page);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 }).catch(() => page.reload());
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 });
  await page.evaluate(async () => {
    const fd = new FormData(); fd.append("text", "Résume ce texte.");
    fd.append("files", new File(["Le chat dort sur le tapis."], "notes.txt", { type: "text/plain" }));
    await fetch("share-target", { method: "POST", body: fd });
  });
  await page.goto("/?share=1");
  await expect(page.locator("#input")).toHaveValue("Résume ce texte.");
  await expect(page.locator("#docchip")).toContainText("notes.txt");
  await expect(page).toHaveURL(/\/$/);
});

test("taper un nouveau message coupe la lecture en cours", async ({ page }) => {
  await start(page);
  await page.evaluate(() => { window.__speakMs = 5000; const c = document.getElementById("o-tts"); c.checked = true; c.dispatchEvent(new Event("change")); });
  await load(page);
  await ask(page, "Une question assez longue pour être lue un moment.");
  await expect.poll(() => page.evaluate(() => window.__spoken.length)).toBeGreaterThan(0);
  const before = await page.evaluate(() => window.__cancels);
  await page.locator("#input").pressSequentially("Et");
  await expect.poll(() => page.evaluate(() => window.__cancels)).toBeGreaterThan(before);
  await expect(page.locator('.msg.bot [data-act="speak"]').last()).toHaveAttribute("title", "Lire à voix haute");
});
