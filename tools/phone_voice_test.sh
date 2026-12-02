#!/bin/bash
# Test de la lecture vocale sur un téléphone Android branché en ADB : Gemma 4 E2B + voix en lecture automatique,
# son intercepté (le téléphone reste silencieux), mémoire libre relevée chaque seconde, plantage détecté tout de
# suite (Chrome est alors redémarré). L'onglet est remis sur about:blank à la fin.
#
# Usage : tools/phone_voice_test.sh [voix] [--fresh]
#   voix    : pocket (défaut), system, supertonic, kokoro
#   --fresh : redémarre Chrome et ferme les applis en arrière-plan avant (sinon un modèle déjà chargé est réutilisé)
# Variables : LOCAL_PORT = port de serve.py sur le PC (défaut 8765 ; le téléphone voit toujours localhost:8765,
#             pour garder le cache des modèles), ANDROID_SERIAL, ADB_BIN.
# Prérequis : python3 serve.py $LOCAL_PORT lancé sur le PC.
set -u
VOICE=${1:-pocket}; FRESH=${2:-}
DIR=$(cd "$(dirname "$0")/.." && pwd); OUT="$DIR/logs/voice-$VOICE-$(date +%H%M%S)"; mkdir -p "$OUT"
SERIAL=${ANDROID_SERIAL:-$(${ADB_BIN:-$HOME/Android/Sdk/platform-tools/adb} devices | awk 'NR>1 && $2=="device" {print $1; exit}')}
ADB="${ADB_BIN:-$HOME/Android/Sdk/platform-tools/adb} -s $SERIAL"
APP="http://localhost:8765/"

$ADB reverse tcp:8765 tcp:${LOCAL_PORT:-8765} >/dev/null
$ADB forward tcp:9555 localabstract:chrome_devtools_remote >/dev/null
restart_chrome() {
  $ADB shell am force-stop com.android.chrome; sleep 4
  $ADB shell input keyevent KEYCODE_WAKEUP
  $ADB shell "am start -a android.intent.action.VIEW -d '$APP' com.android.chrome" >/dev/null; sleep 6
  $ADB forward tcp:9555 localabstract:chrome_devtools_remote >/dev/null
}
if [ "$FRESH" = "--fresh" ] || ! curl -s localhost:9555/json/list | grep -q "\"url\": \"$APP"; then
  $ADB shell am kill-all 2>/dev/null # applis en arrière-plan : état mémoire comparable d'un essai à l'autre
  restart_chrome
fi
# L'onglet de l'appli est réutilisé tel quel (pas de rechargement : le modèle déjà chargé est gardé).
( while true; do echo "$(date +%T) $($ADB shell grep MemAvailable /proc/meminfo | awk '{print int($2/1024)}')"; sleep 1; done ) > "$OUT/mem.txt" 2>/dev/null & MEM=$!
echo "$(date +%T) voix $VOICE, mémoire libre $($ADB shell grep MemAvailable /proc/meminfo | awk '{print int($2/1024)}') Mo"

PRELUDE="window.__testvoice = \"$VOICE\";" timeout 560 node "$DIR/tools/phone_cdp.mjs" "$APP" "$DIR/tools/phone_voice_scenario.js" 540 "$OUT/ecran.png" \
  | tee "$OUT/resultat.json"
rc=${PIPESTATUS[0]}
kill $MEM 2>/dev/null
echo "mémoire libre min : $(awk '{print $2}' "$OUT/mem.txt" | sort -n | head -1) Mo — détails dans $OUT"
if [ "$rc" -ne 0 ]; then echo "PLANTAGE (code $rc) : redémarrage de Chrome"; restart_chrome
fi
# Le modèle reste chargé dans l'onglet pour l'essai suivant ; « --fresh » repart de zéro.
