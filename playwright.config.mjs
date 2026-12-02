// Tests de l'interface avec le moteur factice (?fake=1) : rapides, sans GPU ni téléchargement de modèle.
// Utilise Google Chrome installé sur la machine (PW_CHANNEL=chromium pour le Chromium de Playwright).
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  timeout: 30_000,
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:8123",
    channel: process.env.PW_CHANNEL || "chrome",
    locale: "fr-FR",
    permissions: ["clipboard-read", "clipboard-write"],
  },
  webServer: {
    command: "python3 serve.py 8123",
    url: "http://localhost:8123",
    reuseExistingServer: !process.env.CI,
  },
});
