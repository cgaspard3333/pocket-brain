// Scénario évalué dans index.html (par tools/phone_cdp.mjs) : Gemma 4 E2B + voix en lecture automatique.
// Paramètres : window.__testvoice = <system|pocket|supertonic|kokoro> (défaut pocket) et window.__testq
// (question), posés par phone_voice_test.sh via PRELUDE. Le son n'est PAS joué : chaque morceau est mesuré (début, durée, blanc avant lui).
// Si le modèle est déjà chargé, il est réutilisé (pas de nouvelle compilation des shaders).
(async () => {
  // Fonctions audio d'origine, remises à la fin quoi qu'il arrive : l'onglet sert encore après le test.
  const origStart = AudioBufferSourceNode.prototype.start, origSpeak = speechSynthesis.speak;
  try {
  const $ = (id) => document.getElementById(id), out = {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const T0 = performance.now(), ts = () => +((performance.now() - T0) / 1000).toFixed(1);
  const voice = window.__testvoice || "pocket";
  const question = window.__testq || "Explique en quatre ou cinq phrases pourquoi le ciel est bleu le jour et rouge au coucher du soleil.";
  for (let i = 0; i < 40 && !window.pocketBrainReady; i++) await sleep(250);
  const parts = []; let tDone = null, tFirstTok = null, endT = 0;
  AudioBufferSourceNode.prototype.start = function (when) {
    const at = Math.max(when || 0, this.context.currentTime);
    parts.push({ t: ts(), dur: +this.buffer.duration.toFixed(2), blancAvant: endT ? +(at - endT).toFixed(2) : null });
    endT = at + this.buffer.duration;
  };
  speechSynthesis.speak = (u) => { parts.push({ t: ts(), systeme: u.text.slice(0, 40) }); setTimeout(() => u.onend?.(), 50); };
  $("newconv-top")?.click();
  $("o-tts-engine").value = voice; $("o-tts-engine").dispatchEvent(new Event("change"));
  $("o-tts").checked = true; $("o-tts").dispatchEvent(new Event("change"));
  if ($("input").disabled) {
    $("o-lite").checked = false; $("o-lite").dispatchEvent(new Event("change"));
    try { localStorage.removeItem("gemma4-loading"); } catch {}
    $("model").value = "E2B"; $("model").dispatchEvent(new Event("change"));
    $("load").click();
    for (let i = 0; i < 600 && $("input").disabled && !/Erreur|Échec/.test($("status").title); i++) await sleep(500);
    out.chargement = ts();
    if ($("input").disabled) { out.statut = $("status").title; return out; }
  } else out.chargement = "réutilisé";
  await sleep(8000); // voix préchargée (chauffe comprise)
  const q0 = ts();
  $("input").value = question; $("input").dispatchEvent(new Event("input")); $("send").click();
  const watch = setInterval(() => {
    const b = [...document.querySelectorAll(".msg.bot .body")].at(-1);
    if (!tFirstTok && b?.textContent) tFirstTok = ts();
    if (!tDone && document.querySelector(".msg.bot .actions") && !$("tray").classList.contains("busy")) tDone = ts();
  }, 100);
  await sleep(3000);
  for (let i = 0; i < 900; i++) {
    await sleep(250);
    const b = document.querySelector('.msg.bot [data-act="speak"]');
    if (tDone && parts.length && b && b.title === "Lire à voix haute") break;
  }
  clearInterval(watch);
  const gaps = parts.filter((p) => p.blancAvant > 0.05).map((p) => p.blancAvant);
  Object.assign(out, {
    voix: voice, premierMotS: +(tFirstTok - q0).toFixed(1), premierSonS: parts[0] ? +(parts[0].t - q0).toFixed(1) : null,
    reponseFinieS: tDone ? +(tDone - q0).toFixed(1) : null, paquets: parts.length, blancs: gaps, blancTotalS: +gaps.reduce((a, b) => a + b, 0).toFixed(1),
    reponse: [...document.querySelectorAll(".msg.bot .meta")].at(-1)?.title,
    journal: (JSON.parse(localStorage.getItem("gemma4-journal")).lignes || []).map((l) => JSON.stringify(l).slice(0, 140)).filter((l) => /morceau|prête|blanc/i.test(l)).slice(-16),
  });
  return out;
} catch (e) { return { erreur: String(e.stack || e) }; }
  finally { AudioBufferSourceNode.prototype.start = origStart; delete speechSynthesis.speak; if (speechSynthesis.speak !== origSpeak) speechSynthesis.speak = origSpeak; }
})()
