// Service worker de Pocket Brain (appli installable, hors ligne).
//
// 1. En-têtes COOP/COEP ajoutés aux réponses du site : un hébergement statique (GitHub Pages…) ne permet pas
//    de les envoyer, et sans eux pas d'isolation cross-origin, donc pas de multithread WASM en mode CPU.
//    Les ressources externes (jsDelivr, Hugging Face, Google Fonts) envoient déjà des en-têtes CORS/CORP
//    compatibles avec « require-corp ».
// 2. Hors ligne : la page et ses fichiers sont gardés en cache (réseau d'abord, pour recevoir les mises à jour,
//    cache si le réseau manque) ; les bibliothèques des CDN, à versions figées, sont servies depuis le cache.
//    Les modèles (Hugging Face) ne passent pas par ici : la page les garde déjà dans son propre cache.
// 3. « Partager vers Pocket Brain » (share_target du manifeste) : le contenu partagé est rangé dans un cache,
//    puis la page l'ouvre (?share=1) dans la zone de saisie.
const SHELL = "pb-shell-v1", LIBS = "pb-libs-v1", SHARE = "pb-share";
const SHELL_FILES = ["./", "index.html", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
  "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"];
const LIB_HOSTS = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(SHELL_FILES.map((f) => c.add(f).catch(() => {})))));
});
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("pb-shell-") && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));

const isolated = (res) => {
  if (!res || res.status === 0) return res;
  const h = new Headers(res.headers);
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Embedder-Policy", "require-corp");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
};
const scopePath = () => new URL(self.registration.scope).pathname;
const shellKey = (url) => { const p = url.pathname.slice(scopePath().length); return SHELL_FILES.includes(p || "./") ? (p || "./") : null; };

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.method === "POST" && url.pathname.endsWith("/share-target")) return e.respondWith(receiveShare(req));
    if (req.method !== "GET") return;
    if (req.cache === "only-if-cached" && req.mode !== "same-origin") return;
    const key = shellKey(url); // seuls l'accueil et ses fichiers sont gardés (pas repro.html, tts_test.html…)
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (key && res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(key, copy)).catch(() => {}); }
        return isolated(res);
      } catch (err) {
        const hit = key && ((await caches.match(key, { cacheName: SHELL })) || (key === "index.html" && (await caches.match("./", { cacheName: SHELL }))) || (key === "./" && (await caches.match("index.html", { cacheName: SHELL }))));
        if (hit) return isolated(hit);
        throw err;
      }
    })());
    return;
  }
  // Bibliothèques (versions figées dans les URL) et polices : cache d'abord, réseau sinon.
  if (req.method === "GET" && LIB_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const c = await caches.open(LIBS), hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && (res.type === "cors" || res.type === "basic")) c.put(req, res.clone()).catch(() => {});
      return res;
    })());
  }
});

async function receiveShare(req) {
  try {
    const fd = await req.formData(), c = await caches.open(SHARE);
    for (const k of await c.keys()) await c.delete(k);
    const files = fd.getAll("files").filter((f) => f && typeof f !== "string" && f.size);
    const meta = { title: fd.get("title") || "", text: fd.get("text") || "", url: fd.get("url") || "", files: files.map((f, i) => ({ name: f.name, type: f.type, key: `share/file/${i}` })) };
    await Promise.all(files.map((f, i) => c.put(`share/file/${i}`, new Response(f, { headers: { "content-type": f.type || "application/octet-stream" } }))));
    await c.put("share/meta", new Response(JSON.stringify(meta), { headers: { "content-type": "application/json" } }));
  } catch {}
  return Response.redirect(new URL("./?share=1", self.registration.scope).href, 303);
}
