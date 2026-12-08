# Speech OS — Antigravity Live HTML Canvas Plugin

Ein Antigravity-Plugin (**`live-html-canvas`**), das eine interaktive HTML-Oberfläche direkt im Antigravity Side Panel (`aux_pane` MCP App) darstellt und sich per **Gemini Live Voice Mode** oder Chat in Echtzeit lesen und bearbeiten lässt – mit ultrakompaktem **ID-Pointer-Aufmerksamkeitskontext** (sichtbarer Viewport, Mauszeiger-Hover und markierte Absätze/Textspannen) statt Grafik-Snapshots.

Ausführlicher Architektur- und Umsetzungsplan: [`Plan.md`](./Plan.md)

## Features

- **Side-Panel-Browser (`ui://live-html-canvas/browser.html`):** Gebündelt als eigenständige Single-File-HTML-App (Default-Deny-CSP-konform) mit Antigravity-Dark/Light-Theming.
- **ID-Pointer & Delta-Deduplizierung:** Browser sendet nur kompakte Knoten-IDs (`~80 Bytes`), und der `PreInvocation`-Hook (`hooks/inject_attention.mjs`) injiziert nur bei Fokus- oder Versionswechsel den betroffenen Absatz (`delta`-Modus) oder reine ID-Zeiger (`pure-pointer`-Modus).
- **100-Schritte Undo/Redo-Stepper & visuelle Diffs:** Vorwärts-/Rückwärts-Navigation durch die letzten 100 Änderungen, automatischer Viewport-Sprung zur geänderten Stelle, Wort-für-Wort-Diffs (`<ins>` / `<del>`) sowie Geist-Blöcke für gelöschte Elemente.
- **Akustisches Bestätigungssignal:** Web-Audio-API-Bestätigungston bei Befehlseingang und Abschluss (umschaltbar).
- **Sichere DOM-Bearbeitung:** Serverseitiges HTML-Sanitizing (`parse5`), deterministische `data-node-id`-Vergabe, gebündeltes Löschen (`nodeIds`) sowie Laden/Speichern lokaler `.html`-Dateien.

## Entwicklung, Tests & Deployment

```powershell
cd live-html-canvas
npm install
npm run typecheck
npm run build
npm test
npm run deploy
```

`npm run deploy` kopiert das fertige Laufzeit-Bundle nach `~/.gemini/config/plugins/live-html-canvas/`.
