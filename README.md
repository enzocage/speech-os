# Speech OS — Antigravity Live HTML Canvas Plugin

Ein Antigravity-Plugin (**`live-html-canvas`**), das ein interaktives HTML-Dokument direkt im Antigravity Side Panel (`aux_pane` MCP App) darstellt und es per **Gemini Live Voice Mode** oder Chat in Echtzeit lesbar, navigierbar und bearbeitbar macht.

Statt schwerfälliger Screenshots oder kompletter DOM-Dumps nutzt das Plugin ein ultrakompaktes **ID-Pointer-Aufmerksamkeitsprotokoll** (sichtbarer Viewport, Mauszeiger-Hover-Trail mit Verweildauer und explizite Markierungen), kombiniert mit **automatischem Antwort-Highlighting**, einer **Scrollbar-Markierungsleiste** und **direktem HTML-Laden & -Speichern auf Festplatte**.

Ausführlicher Architektur- und Umsetzungsplan: [`Plan.md`](./Plan.md)

---

## Highlights & Features

### 1. Side-Panel HTML-Browser (`aux_pane` MCP App)
- **Single-File-Bundle (`ui://live-html-canvas/browser.html`):** Mit Vite und `vite-plugin-singlefile` als eigenständige HTML-Datei ohne externe Skript- oder Stylesheet-Abhängigkeiten gebaut (Default-Deny-CSP-konform).
- **Automatisches Host-Theming:** Übernimmt Light-/Dark-Theme und Design-Tokens direkt aus dem Antigravity-Host.
- **Live-Status & Audio-Feedback:** Zeigt über `PreInvocation`- und `Stop`-Hooks an, wann der Agent arbeitet (`LIVE` / `ARBEITET…`), und bestätigt Befehle optional mit dezenten Web-Audio-Signalen (`Ton: An/Aus`).

### 2. ID-Pointer-Aufmerksamkeitskontext (Voice- & Deixis-ready)
- **Kompakte Pointer statt Screenshots:** Der Browser meldet nur leichte Knoten-IDs (`data-node-id`) an den lokalen MCP-Server (`app_update_attention`).
- **Klare Bezugspriorität:** Explizite Markierung (`sel` / `range`) > Mauszeiger (`hover` / `trail`) > sichtbarer Ausschnitt (`view`).
- **Verweil-Trail (`trail`):** Erfasst chronologische Maus-Stationen inklusive `#DOM-Index` und Verweildauer, sodass auch mehrteilige Sprachbefehle („ersetze das hier oben und streiche den Punkt darunter“) zuverlässig aufgelöst werden.
- **Delta-Deduplizierung & Pure-Pointer-Modus:** Der `PreInvocation`-Hook (`hooks/inject_attention.mjs`) injiziert geändertes Block-HTML nur bei Fokus- oder Versionswechsel (`delta`) oder sendet im Sparmodus (`pure-pointer`) ausschließlich kompakte ID-Zeiger.

### 3. Automatisches Antwort-Highlighting, Viewport-Fokus & Scrollbar-Leiste
- **Referenz-Fokus bei inhaltlichen Fragen (`focus_nodes`):** Antwortet der Agent auf eine inhaltliche Frage zum Dokument, hebt er die genutzten Textstellen automatisch bernsteinfarben hervor — optional inklusive feingranularer Inline-Textmarker (`quotes`) — **ohne** das Dokument oder den Undo-Verlauf zu verändern.
- **Sprung zur wichtigsten Stelle:** Der Viewport scrollt weich direkt zur zentralen bzw. ersten referenzierten Textstelle.
- **Scrollbar-Markierungsleiste (`#focus-ruler`):** Rechts neben der Scrollbar erscheinen anklickbare bernsteinfarbene Balken für alle im Dokument verstreuten Fundstellen (mit Textvorschau im Tooltip; die wichtigste Stelle ist optisch hervorgehoben).
- **Schnelles Navigieren & Aufheben:** Klick auf den `Fokus`-Chip springt zyklisch durch alle markierten Stellen; `Fokus ×`, `Esc` oder ein Klick außerhalb hebt die Hervorhebung sofort wieder auf.

### 4. HTML Load, Drag & Drop & Save/Export to Disk
- **Laden von Festplatte (`Laden`-Button & Drag & Drop):** Öffnet lokale `.html`/`.htm`-Dateien per `showOpenFilePicker` (mit automatischem Fallback auf `<input type="file">`) oder direkt per Drag & Drop ins Canvas-Fenster.
- **Speichern auf Festplatte (`Speichern`-Button & `Strg+S`):**
  - Schreibt direkt zurück in eine gebundene lokale Datei (`sourceFile` serverseitig oder `FileSystemFileHandle` im Browser).
  - Unterstützt **Speichern unter** via `Shift+Klick` / `Strg+Shift+S` (`showSaveFilePicker` mit automatischem `.html`-Download-Fallback).
- **Sauberes HTML beim Speichern:** Interne `data-node-id`-Attribute werden vor dem Schreiben vollständig entfernt; bestehende `<head>`- und `<style>`-Bereiche der Originaldatei bleiben erhalten.

### 5. Sichere DOM-Bearbeitung, 100-Schritte Undo/Redo & visuelle Diffs
- **HTML-Sanitizing (`parse5`):** Blockiert unsichere Tags (`<script>`, `<iframe>`, `on*`-Handler usw.) und vergibt deterministische `data-node-id`-Attribute für alle Block-Elemente.
- **Atomare Mutationen:** Unterstützt Einzel-Patches (`replace_node`), atomare Multi-Node-Patches (`batch_replace`), Einfügen (`insert_before`, `insert_after`) sowie gebündeltes Löschen (`delete_node` mit `nodeIds`).
- **100-Schritte Verlauf & Wort-Diffs:** Vorwärts-/Rückwärts-Navigation (`◀ Zurück` / `Vorwärts ▶`, `Strg+Z` / `Strg+Y`) mit Wort-für-Wort-Diffs (`<ins>` / `<del>`), Ghost-Blöcken für entfernte Elemente und umschaltbarem Diff-Modus (`Verlauf` / `Immer` / `Aus`).

---

## Architektur

```mermaid
flowchart LR
    U["Nutzer (Voice / Chat / Maus)"] -->|"Hover, Klick, Markierung, Drag&Drop"| UI["Side Panel App<br/>(app/dist/index.html)"]
    UI -->|"app_update_attention / app_ui_command / app_check_version"| MCP["MCP Server<br/>(server/dist/server.cjs)"]
    MCP <--> STORE["DomStore & AttentionStore<br/>(dataDir JSON-Dateien)"]
    HOOK["PreInvocation & Stop Hooks<br/>(inject_attention.mjs / clear_busy.mjs)"] -->|"liest Fokus- & Doc-State"| STORE
    HOOK -->|"<canvas_focus ...>"| AGENT["Antigravity Agent"]
    AGENT -->|"canvas_read / canvas_action"| MCP
    MCP -->|"In-Place Payload & ReferenceFocus"| UI
```

### Projektstruktur

```text
speech os/
├── README.md
├── Plan.md
└── live-html-canvas/
    ├── plugin.json                  # Plugin-Metadaten & Suggested Prompts
    ├── mcp_config.json              # MCP-Server-Startkonfiguration
    ├── hooks.json                   # PreInvocation- & Stop-Hook-Definition
    ├── app/
    │   ├── index.html               # Side-Panel-Shell (Toolbar, Canvas, Focus-Ruler)
    │   └── src/
    │       ├── main.ts              # MCP-App-Client, Diff-Overlay, Focus-Ruler, Load/Save
    │       ├── attention.ts         # Viewport-, Hover-Trail- & Selection-Tracker
    │       └── styles.css           # Light/Dark-Theme, Diff-, Focus- & Ruler-Styles
    ├── server/
    │   └── src/
    │       ├── index.ts             # MCP-Server, Tools (canvas_action, canvas_read, app_*)
    │       ├── domStore.ts          # parse5-Normalisierung, Diffs, 100-Step-History, File I/O
    │       └── attentionStore.ts    # Persistenter Aufmerksamkeits-State
    ├── hooks/
    │   ├── inject_attention.mjs     # PreInvocation-Hook für <canvas_focus> + Busy-Flag
    │   └── clear_busy.mjs           # Stop-Hook zum Zurücksetzen des Busy-Status
    ├── rules/
    │   └── AGENTS.md                # Automatische Agenten-Regeln (Bezugsauflösung & Fokus-Pflicht)
    ├── skills/
    │   └── live-html-editor/
    │       └── SKILL.md             # Workflow-Skill für das Plugin
    ├── scripts/
    │   ├── build_app.mjs            # Vite Single-File-Build für das Side Panel
    │   └── deploy.mjs               # Deployment nach ~/.gemini/config/plugins/live-html-canvas
    └── tests/
        ├── domStore.test.mjs        # Unit-Tests für Sanitizing, History, Diffs, File I/O
        ├── hook.test.mjs            # Unit-Tests für Delta-Deduplizierung & Pure-Pointer
        └── mcpServer.test.mjs       # End-to-End MCP-Server-, Focus- & Load/Save-Tests
```

---

## MCP-Tools Referenz

### Agent-Tools (`live-html-canvas_canvas`)

| Tool | Aktionen / Modi | Beschreibung |
| :--- | :--- | :--- |
| **`canvas_action`** | `open`, `focus_nodes`, `clear_focus`, `replace_node`, `batch_replace`, `insert_after`, `insert_before`, `delete_node`, `undo`, `redo`, `load_html`, `load_file`, `save_file`, `reset_demo` | Primäres `aux_pane`-Tool zum Öffnen, Hervorheben/Fokussieren, Bearbeiten sowie Laden und Speichern des HTML-Dokuments. |
| **`canvas_read`** | `outline`, `node`, `nodes`, `search` | Read-only-Zugriff auf Gliederung, einzelne/mehrere Blöcke oder Volltextsuche ohne Redraw des Side Panels. |

### App-only Endpoints (nur für das Side Panel)
- `app_update_attention`: Empfängt kompakte Viewport-, Hover-Trail- und Selection-Pointer.
- `app_get_document`: Liefert den aktuellen Dokument-State inklusive letztem Diff und aktivem `referenceFocus`.
- `app_check_version`: Leichtgewichtiger Polling-Fallback (500 ms) für `docVersion`, `agentBusy` und `referenceFocus`.
- `app_ui_command`: Toolbar-Aktionen (`undo`, `redo`, `set_mode`, `load_html`, `load_file`, `reload_file`, `save_file`, `export_html`, `reset_demo`, `clear_focus`).

---

## Tastenkürzel & Bedienung im Side Panel

| Aktion | Bedienung |
| :--- | :--- |
| **Rückgängig / Vorwärts** | `Strg+Z` / `Strg+Y` (oder `Alt+Links` / `Alt+Rechts`) |
| **Speichern / Speichern unter** | `Strg+S` / `Strg+Shift+S` (oder `Speichern` / `Shift+Klick`) |
| **HTML-Datei laden** | Button `Laden` oder `.html`-Datei per Drag & Drop ins Fenster ziehen |
| **Hervorgehobene Stellen anspringen** | Klick auf die Balken rechts an der Scrollbar oder auf den `Fokus`-Chip |
| **Diffs, Fokus & Auswahl schließen** | `Esc`, Button `Clear ×` / `Fokus ×` oder Klick auf leere Fläche |

---

## Beispiel-Befehle (Voice & Chat)

- *„Öffne das Live HTML Canvas im Side Panel.“*
- *„Wo im Dokument geht es um das Thema Multiplikator?“* → Hebt alle Fundstellen hervor, zeigt Balken an der Scrollbar und scrollt zur Hauptstelle.
- *„Straffe den Absatz, auf den ich gerade zeige, und mach drei Bulletpoints daraus.“*
- *„Füge an einer sinnvollen Stelle einen neuen Abschnitt zu den Dashboard-Funktionen ein.“*
- *„Mache die letzte Änderung rückgängig.“*

---

## Entwicklung, Tests & Deployment

Voraussetzungen: **Node.js 22+** und **npm**.

```powershell
cd live-html-canvas
npm install
npm run typecheck
npm run build
npm test
npm run deploy
```

- `npm run build` baut sowohl den MCP-Server (`server/dist/server.cjs`) als auch die Single-File-UI (`app/dist/index.html`).
- `npm test` führt alle Node-Testsuiten (DOM-Store, Hooks, MCP-Server End-to-End) aus.
- `npm run deploy` kopiert alle 10 Laufzeit-Dateien nach `~/.gemini/config/plugins/live-html-canvas/`.

> **Hinweis nach einem Deploy:** Änderungen am Side-Panel-UI werden direkt beim Schließen und erneuten Öffnen des Panels geladen. Bei Änderungen am MCP-Server (`server/src/`) oder an den Regeln (`rules/AGENTS.md`) sollte das Plugin einmal kurz im Plugins-Manager deaktiviert/aktiviert oder Antigravity neu gestartet werden.
