# Pocket Brain

Un cerveau de poche : une page web qui fait tourner **Gemma 4** (E2B / E4B) — ou Qwen3 0.6B — **entièrement dans le navigateur**,
sur le GPU, l'iGPU, le CPU ou le NPU de l'appareil. Rien n'est installé, aucune donnée ne quitte l'appareil :
seuls les poids du modèle sont téléchargés une fois depuis Hugging Face puis gardés en cache.

- Moteurs : [LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM) (WebGPU, le plus rapide) et
  [transformers.js](https://github.com/huggingface/transformers.js) (WebGPU, CPU/WASM, NPU/WebNN).
- « Auto » choisit la combinaison la plus rapide (vitesses mesurées sur l'appareil, sinon estimées).
- Conversations multiples (IndexedDB : recherche, renommage), images, messages vocaux, documents (PDF, texte, code),
  compression du contexte, Material Design 3.
- Réponses en Markdown : tableaux, code coloré avec bouton « Copier », formules (KaTeX) ; copier, lire à voix haute, régénérer.
- Assistants prédéfinis (traducteur, correcteur, aide au code…), interface en français ou en anglais.
- Windows, macOS, Linux, Android, iOS. Sous Linux, Chrome peut demander `chrome://flags/#enable-vulkan` pour WebGPU.

## Appli installable, hors ligne

Pocket Brain est une PWA : « Installer l'appli » (réglages → Appareil, ou le menu du navigateur ; sur iPhone :
Partager → « Sur l'écran d'accueil ») l'ajoute à l'écran d'accueil, en plein écran. Après un premier usage en
ligne, tout fonctionne sans réseau : la page et les bibliothèques sont gardées par le service worker (`sw.js`),
les modèles et les voix par la page elle-même. Installée, l'appli demande un stockage persistant (le
navigateur n'efface plus les modèles quand l'appareil manque de place) et apparaît dans « Partager » des
autres applis : un texte, une image, un PDF ou un fichier audio partagé arrive dans la zone de saisie.

## Lancer en local

```
python3 serve.py        # puis http://localhost:8000
```

`serve.py` ajoute les en-têtes d'isolation cross-origin et donne la RAM / VRAM libres à la page.
Sur un hébergement statique (GitHub Pages), `sw.js` ajoute ces en-têtes côté navigateur.

## Tests automatisés

```
npm install
npm test
```

Playwright ouvre la page avec `?fake=1` : un moteur factice répond instantanément, sans GPU ni téléchargement de modèle.
Les tests utilisent Google Chrome installé sur la machine (`PW_CHANNEL=chromium npm test` pour le Chromium de Playwright).

## Outils de test

- `repro.html` : banc de test LiteRT-LM instrumenté (pipelines WebGPU, mémoire GPU, erreurs).
- `shader_repro.html` : repro minimale d'un bug de compilation WebGPU sur Adreno 6xx (`f16` + `textureStore`),
  contourné dans la page par une réécriture des shaders.
- `tools/phone_repro.sh`, `tools/phone_matrix.sh` : essais reproductibles sur un téléphone Android via ADB.
- `tools/phone_voice_test.sh [voix] [--fresh]` : lecture vocale sur un téléphone Android (Gemma 4 E2B + voix en
  lecture automatique). Le son est intercepté (le téléphone reste silencieux) ; le script mesure le premier son,
  les blancs et la mémoire libre, détecte un plantage de l'onglet à la seconde et redémarre alors Chrome. Le
  modèle déjà chargé est réutilisé d'un essai à l'autre ; `--fresh` repart de zéro. S'appuie sur
  `tools/phone_cdp.mjs` (pilotage d'un onglet du téléphone par le protocole DevTools) et
  `tools/phone_voice_scenario.js`. `LOCAL_PORT` : port de `serve.py` sur le PC si 8765 est pris.
