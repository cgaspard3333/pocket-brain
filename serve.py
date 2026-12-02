#!/usr/bin/env python3
"""Serveur local minimal pour index.html.

- En-têtes COOP/COEP (isolation cross-origin) : multithread WASM sur CPU.
- Sert sur http://localhost (contexte sécurisé) : cache navigateur des poids.
- /sysinfo : RAM libre/totale et VRAM des GPU NVIDIA de CETTE machine, car un
  navigateur ne donne pas ces informations aux pages web. La page ne l'utilise
  que si le navigateur tourne sur ce même PC.

Usage : python3 serve.py [port]
"""
import base64
import http.server
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
os.chdir(os.path.dirname(os.path.abspath(__file__)))
GB = 1024 ** 3


def ram_info():
    """(total, disponible) en octets, sans dépendance externe."""
    system = platform.system()
    try:
        if system == "Linux":
            info = {}
            with open("/proc/meminfo") as f:
                for line in f:
                    k, v = line.split(":", 1)
                    info[k] = int(v.split()[0]) * 1024
            return info["MemTotal"], info.get("MemAvailable", info["MemFree"])
        if system == "Windows":
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            ms = MS(); ms.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms))
            return ms.ullTotalPhys, ms.ullAvailPhys
        if system == "Darwin":
            total = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"]).strip())
            vm = subprocess.check_output(["vm_stat"]).decode()
            page = int(vm.split("page size of")[1].split()[0])
            pages = {l.split(":")[0].strip(): int(l.split(":")[1].strip().rstrip(".")) for l in vm.splitlines()[1:] if ":" in l}
            avail = (pages.get("Pages free", 0) + pages.get("Pages inactive", 0) + pages.get("Pages purgeable", 0)) * page
            return total, avail
    except Exception:
        pass
    return None, None


def gpu_info():
    """VRAM des GPU NVIDIA (les iGPU utilisent la RAM système)."""
    if not shutil.which("nvidia-smi"):
        return []
    try:
        out = subprocess.check_output(["nvidia-smi", "--query-gpu=name,memory.total,memory.used,memory.free",
                                       "--format=csv,noheader,nounits"], timeout=3).decode()
        gpus = []
        for line in out.strip().splitlines():
            name, total, used, free = [x.strip() for x in line.split(",")]
            gpus.append({"vendor": "nvidia", "name": name, "total": int(total) * 1024 ** 2,
                         "used": int(used) * 1024 ** 2, "free": int(free) * 1024 ** 2})
        return gpus
    except Exception:
        return []


LOG_LOCK = threading.Lock()  # ThreadingHTTPServer : pas d'écritures entrelacées dans repro.log


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json"}

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        # require-corp (et non credentialless) : compris aussi par Safari et Firefox.
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        # no-store : la page n'entre pas dans le cache « précédent / suivant » du navigateur,
        # qui garderait sinon l'ancien modèle chargé en mémoire après un rechargement.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        # /log : journal de débogage envoyé par repro.html, écrit sur disque (survit au plantage de l'onglet).
        if self.path.split("?")[0] == "/log":
            n = int(self.headers.get("Content-Length", 0))
            if n > 32 << 20:  # tronquer produirait une ligne JSON (ou un WAV) corrompue
                self.send_response(413)
                self.end_headers()
                return
            data = self.rfile.read(n).decode("utf-8", "replace")
            os.makedirs("logs", exist_ok=True)
            # Audio joint (tts_test.html) : écrit à part dans logs/tts_<id>.wav, le journal ne garde
            # qu'une ligne courte (sinon lignes de plusieurs Mo, illisibles avec grep).
            try:
                ev = json.loads(data)
                if isinstance(ev, dict) and isinstance(ev.get("wav"), str):
                    name = "tts_" + re.sub(r"[^A-Za-z0-9_.-]", "_", str(ev.get("id", "sans-id"))) + ".wav"
                    raw = base64.b64decode(ev.pop("wav"))
                    with open(os.path.join("logs", name), "wb") as f:
                        f.write(raw)
                    ev.update(file="logs/" + name, bytes=len(raw))
                    data = json.dumps(ev, ensure_ascii=False, separators=(",", ":"))
            except ValueError:
                pass
            with LOG_LOCK, open(os.path.join("logs", "repro.log"), "a", encoding="utf-8") as f:
                f.write(data.rstrip("\n") + "\n")
            self.send_response(204)
            self.end_headers()
            return
        self.send_response(404)
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/sysinfo":
            total, avail = ram_info()
            body = json.dumps({"os": platform.system(), "ram_total": total, "ram_available": avail,
                               "gpus": gpu_info()}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        if "/sysinfo" not in (str(args[0]) if args else ""):
            super().log_message(fmt, *args)


print(f"Gemma 4 local : http://localhost:{PORT}")
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
