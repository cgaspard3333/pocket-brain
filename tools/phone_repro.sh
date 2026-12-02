#!/bin/bash
# Lance repro.html sur un téléphone Android branché en ADB et collecte tout ce qui permet
# de comprendre un plantage : journal de la page (logs/repro.log via /log), logcat (lmkd,
# Chrome, GPU), mémoire libre seconde par seconde.
#
# Usage : tools/phone_repro.sh <id> "<paramètres URL de repro.html>" [timeout_s]
# Ex.   : tools/phone_repro.sh e2b-artisan "model=hf://litert-community/gemma-4-E2B-it-litert-lm&backend=GPU_ARTISAN&ctx=1024"
# Prérequis : serve.py lancé sur le port 8765 du PC.
# Autre page : PAGE=tts_test.html tools/phone_repro.sh ph-tts-kokoro "engine=kokoro"
#   (sans battement de cœur « hb », seuls DONE/FAIL, lmkd et le délai détectent la fin)
set -u
ID=$1; QUERY=$2; TIMEOUT=${3:-300}
SERIAL=${ANDROID_SERIAL:-$(${ADB_BIN:-$HOME/Android/Sdk/platform-tools/adb} devices | awk 'NR>1 && $2=="device" {print $1; exit}')}
ADB="${ADB_BIN:-$HOME/Android/Sdk/platform-tools/adb} -s $SERIAL"
DIR=$(cd "$(dirname "$0")/.." && pwd); OUT="$DIR/logs/$ID"; mkdir -p "$OUT"

$ADB reverse tcp:8765 tcp:8765 >/dev/null
$ADB shell am force-stop com.android.chrome
$ADB shell am kill-all 2>/dev/null # ferme les applis en arrière-plan (état mémoire comparable d'un essai à l'autre)
sleep 4                            # laisse mourir les anciens processus Chrome avant de vider les journaux
$ADB logcat -c; $ADB logcat -b events -c 2>/dev/null
$ADB logcat -v time -b main -b events -b crash > "$OUT/logcat.txt" 2>/dev/null & LC=$!
( while true; do echo "$(date +%T) $($ADB shell grep MemAvailable /proc/meminfo | awk '{print int($2/1024)}')"; sleep 1; done ) > "$OUT/mem.txt" & MEM=$!
echo "$(date +%T) départ : $($ADB shell grep MemAvailable /proc/meminfo | awk '{print int($2/1024)}') Mo libres"

# Écran allumé : Android n'ouvre pas la page tant que le téléphone est en veille.
$ADB shell input keyevent KEYCODE_WAKEUP; sleep 1
# URL entre apostrophes : sinon le shell du téléphone coupe la commande aux « & ».
$ADB shell "am start -a android.intent.action.VIEW -d 'http://localhost:8765/${PAGE:-repro.html}?$QUERY&run=1&id=$ID' com.android.chrome" >/dev/null
START=$(date +%s); START_HMS=$(date -d @$((START + 6)) +%T)
end=$(( START + TIMEOUT )); status=TIMEOUT; last_hb=$START; last_n=0
while [ $(date +%s) -lt $end ]; do
  sleep 2
  if grep -q "\"id\":\"$ID\".*\"ev\":\"\(DONE\|FAIL\)\"" "$DIR/logs/repro.log" 2>/dev/null; then status=FINI; break; fi
  # 1) lmkd tue un processus Chrome au premier plan / visible (oom_score_adj < 200)
  if awk -v t="$START_HMS" '/lowmemorykiller.*Kill .com\.android\.chrome/ { split($2, a, "."); if (a[1] > t && match($0, /oom_score_adj [0-9]+/)) { v = substr($0, RSTART + 14, RLENGTH - 14) + 0; if (v < 200) x = 1 } } END { exit !x }' "$OUT/logcat.txt"; then sleep 2; status="PLANTAGE (tué par lmkd)"; break; fi
  # 2) la page n'envoie plus de battement de cœur depuis 10 s (onglet mort ou figé)
  n=$(grep -c "\"id\":\"$ID\".*\"ev\":\"hb\"" "$DIR/logs/repro.log" 2>/dev/null)
  if [ "$n" -gt "$last_n" ]; then last_n=$n; last_hb=$(date +%s); fi
  if [ "$last_n" -gt 0 ] && [ $(( $(date +%s) - last_hb )) -ge 10 ]; then status="PLANTAGE (page muette depuis 10 s)"; break; fi
done
kill $LC $MEM 2>/dev/null
# Remise en état : on ne laisse jamais le téléphone sur une page plantée.
$ADB shell am force-stop com.android.chrome
sleep 1
$ADB shell "am start -a android.intent.action.VIEW -d 'http://localhost:8765/' com.android.chrome" >/dev/null
grep "\"id\":\"$ID\"" "$DIR/logs/repro.log" > "$OUT/page.jsonl"

echo "== $ID : $status"
echo "-- page (hors battements de cœur) :"
grep -v '"ev":"hb"' "$OUT/page.jsonl" | cut -c1-260 | tail -14
echo "-- dernier battement de cœur :"; grep '"ev":"hb"' "$OUT/page.jsonl" | tail -1
echo "-- mémoire libre min : $(awk '{print $2}' "$OUT/mem.txt" | sort -n | head -1) Mo"
echo "-- processus Chrome morts / tués :"
grep -E "am_proc_died.*chrome|has died.*chrome" "$OUT/logcat.txt" | cut -c1-170
grep -E "killinfo" "$OUT/logcat.txt" | awk -F'[][,]' '$4==0 || $4==100 {print $1, "pid="$2, "adj="$4, "rss="int($6/1024)"Mo", "libre="int($9/1024)"Mo"}' | tail -3
echo "-- erreurs GPU / Chrome :"
grep -i -E "device.lost|uncapturederror|chromium.*(FATAL|ERROR:.*(gpu|webgpu|dawn|vulkan))|Fatal signal|Abort message" "$OUT/logcat.txt" | cut -c1-220 | tail -6
