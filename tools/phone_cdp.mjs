// Pilote UN onglet du Chrome d'un téléphone Android par le protocole DevTools (adb forward).
// Les clics du script comptent comme des gestes de l'utilisateur (audio, synthèse vocale).
// Un plantage de l'onglet (manque de mémoire) est signalé tout de suite : code de sortie 3.
//
// Usage : node tools/phone_cdp.mjs <préfixe d'URL de l'onglet> <script.js | -> [délai_s] [capture.png] [URL à ouvrir d'abord]
// PRELUDE (variable d'environnement) : code ajouté avant le script, par ex. 'window.__testvoice = "pocket";'.
// Prérequis : adb forward tcp:9555 localabstract:chrome_devtools_remote (fait par phone_voice_test.sh).
import fs from "fs";

const [prefix, exprFile, timeout = "120", shot, nav] = process.argv.slice(2);
const port = process.env.CDP_PORT || "9555";
const tabs = await (await fetch(`http://localhost:${port}/json/list`)).json();
const tab = tabs.find((t) => t.type === "page" && t.url.startsWith(prefix));
if (!tab) { console.log(`onglet introuvable (${prefix})`); process.exit(1); }

const ws = new WebSocket(tab.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const now = () => new Date().toTimeString().slice(0, 8);
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method === "Inspector.targetCrashed") { console.log(`PLANTAGE : l'onglet a planté (${now()})`); process.exit(3); }
  else if (m.method === "Inspector.detached") { console.log(`PLANTAGE : onglet détaché, ${m.params.reason} (${now()})`); process.exit(3); }
  else if (m.method === "Runtime.exceptionThrown") console.log("[exception]", m.params.exceptionDetails.exception?.description?.slice(0, 400));
};
await new Promise((r) => (ws.onopen = r));
ws.onclose = () => { console.log(`PLANTAGE : connexion à l'onglet perdue (${now()})`); process.exit(3); };
await send("Runtime.enable"); await send("Page.enable"); await send("Inspector.enable");
await send("Page.bringToFront");
if (nav) { await send("Page.navigate", { url: nav }); await new Promise((r) => setTimeout(r, 5000)); }
if (exprFile !== "-") {
  const r = await send("Runtime.evaluate", { expression: (process.env.PRELUDE || "") + fs.readFileSync(exprFile, "utf8"), awaitPromise: true, returnByValue: true, userGesture: true, timeout: +timeout * 1000 });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result, null, 1));
}
if (shot) { const s = await send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(shot, Buffer.from(s.result.data, "base64")); console.log("capture :", shot); }
ws.onclose = null; ws.close(); process.exit(0);
