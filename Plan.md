# Architektur- & Umsetzungsplan: Plugin `live-html-canvas` für Antigravity + Gemini Live

Dieser Plan beschreibt, wie ein eigenständiges Antigravity-Plugin (**`live-html-canvas`**) aufgebaut wird, das eine interaktive HTML-Webseite direkt innerhalb der Antigravity App darstellt und per **Gemini Live Voice Mode** in Echtzeit ausgelesen, gesteuert und bearbeitet werden kann – inklusive automatischer Übergabe deiner visuellen Aufmerksamkeit (**sichtbarer Viewport**, **Mauszeiger-Hover** und **markierte Absätze/Textspannen**).

---

## 1. Zielbild & User-Journey

Du arbeitest im **Voice Mode** der Antigravity App, während rechts neben dem Chat-/Voice-Panel deine HTML-Seite im Side Panel (**`aux_pane`**) geöffnet ist:

1. **Seite öffnen & navigieren:** Du startest den Voice Mode und sagst z. B. *„Öffne die Entwurfsseite im Live Canvas“* (oder startest die Ansicht über das `+`-Menü im Side Panel). Der HTML-Browser öffnet sich direkt neben deinem Gespräch.
2. **Aufmerksamkeit zeigen statt lang erklären:**
   - **Sichtfeld (Viewport):** Du scrollst zu einem Bereich und fragst *„Was steht in dem Abschnitt, den ich gerade sehe?“*
   - **Mauszeiger (Pointer):** Du fährst mit dem Mauszeiger über einen Block und sagst *„Füge hier nach diesem Absatz eine kurze Zusammenfassung ein.“*
   - **Absatz-/Textmarkierung:** Du klickst einen Absatz an (oder markierst einen Satz mit der Maus) und sagst *„Bitte überarbeite diesen Absatz: kürzer, aktiver formuliert und mit drei Bulletpoints.“*
3. **Sofortiges visuelles + sprachliches Feedback:**
   - Der HTML-Knoten wird im Side Panel **in-place ohne Reload** gepatcht und kurz optisch hervorgehoben (`highlight-flash`).
   - Gemini Live bestätigt knapp per Sprache (z. B. *„Erledigt, ich habe Absatz p-4 gekürzt und als drei Bulletpoints formatiert.“*), ohne rohen HTML-Code vorzulesen.
   - Über eine Toolbar oder per Sprache (*„Mach das rückgängig“*) steht ein vollständiger **Undo-/Redo-Verlauf** bereit.

---

## 2. Systemarchitektur & Datenfluss

Das Plugin nutzt Antigravitys native **MCP-Apps-Erweiterung** (`io.modelcontextprotocol/ui` + `com.google.antigravity/ui` für das `aux_pane`), kombiniert mit einem **`PreInvocation`-Lifecycle-Hook** und einem reinen **ID-Pointer-Verfahren mit Delta-Deduplizierung**. Es werden zu keinem Zeitpunkt Screenshots, Grafiken oder vollständige DOM-Kopien vom Browser hochgeladen.

```mermaid
flowchart LR
    U["Nutzer: Sprache, Maus, Auswahl"] -->|Audio-Stream| GL["Gemini Live (Echtzeit-Sprachschicht)"]
    U -->|Scroll, Hover, Klick, Selektion| UI["MCP App im Side Panel (ui://live-html-canvas/browser.html)"]

    GL <-->|"Übergabe bei Tool-/Code-Bedarf & Antwort zum Vorlesen"| AG["Konversations-Agent (Antigravity Loop)"]

    UI -->|"app_update_attention: ~80 Bytes ID-Pointer (Single-Flight)"| MCP["Plugin MCP-Server (live-html-canvas_canvas)"]
    UI -->|"app.updateModelContext (kompaktes Fokus-Pill)"| AG
    UI -.->|"Optionaler Opt-In Button: app.sendMessage"| GL

    MCP -->|"Persistiert Atomar"| STORE["PLUGIN_DATA: state.json (HTML + Undo) + attention_state.json (nur IDs)"]
    HOOK["PreInvocation-Hook (invocationNum == 0)"] -->|"Liest < 10 ms + Delta-Hash"| STORE
    HOOK -->|"injectSteps: ~10–150 Tokens"| AG

    AG -->|"Einheitliches aux_pane Tool: canvas_action"| MCP
    MCP -->|"CallToolResult -> app.ontoolresult (In-Place DOM-Patch)"| UI
```

### Sequenz eines typischen Sprach-Edits

```mermaid
sequenceDiagram
    participant User as Nutzer (Voice + Maus)
    participant UI as Side Panel MCP App
    participant Server as MCP-Server + PLUGIN_DATA
    participant Hook as PreInvocation Hook + .hook_state.json
    participant Live as Gemini Live
    participant Agent as Konversations-Agent

    User->>UI: Markiert Absatz p-7 & bewegt Maus
    UI->>Server: app_update_attention({ visible, hover: "p-7", selected: ["p-7"] }) (~80 B)
    Server-->>Server: Speichert attention_state.json (nur IDs)
    UI->>Agent: app.updateModelContext("Fokus: p-7")

    User->>Live: "Überarbeite diesen Absatz nach diesen Kriterien..."
    Live->>Agent: Delegiert Aufgabe an Konversations-Agent
    Hook->>Server: Liest attention_state.json + löst p-7 lokal aus state.json auf
    Hook-->>Agent: Erster Turn auf p-7 -> Pointer-Zeile + p-7 HTML (~100 Tokens); Folge-Turn -> ~10 Tokens
    Agent->>Server: canvas_action(action="replace_node", nodeId="p-7", html="...")
    Server-->>Server: Aktualisiert state.json + Undo-Stack
    Server-->>UI: In-Place Update via ontoolresult (DOM-Patch + Highlight)
    Server-->>Agent: Kompakte Bestätigung (content)
    Agent-->>Live: Kurze Zusammenfassung der Änderung
    Live-->>User: Spricht Bestätigung laut aus
```

---

## 3. Ehrliche Einordnung: Kontext für Gemini Live vs. Konversations-Agent & Latenz

Für eine realistische Planung sind zwei Plattform-Eigenschaften von Antigravity entscheidend:

### 3.1 Warum fühlt sich Gemini Live gerade sofort an – und woher kommen 1,5–4+ Sekunden bei App-Edits?

Im Antigravity Voice Mode laufen **zwei Ebenen mit unterschiedlichen Latenz-Profilen**:

| Interaktionstyp | Zuständige Schicht | Typische Latenz | Warum? |
| :--- | :--- | :--- | :--- |
| Smalltalk, Nachfragen zu bereits Gesagtem, „Stopp“, „Warte“ | **Gemini Live** (direkter Bidirektional-Stream) | **~300–600 ms** (gefühlt Echtzeit) | Nativ Audio-in/Audio-out über eine offene Verbindung ohne Tool-Umweg. |
| HTML-Inhalt lesen, Absatz umschreiben, DOM patchen | **Gemini Live → Konversations-Agent → MCP-Tool → Gemini Live** | **~1,5–4+ Sekunden** | Sobald Code, Dateien, Tools oder aktueller UI-Zustand gebraucht werden, übergibt Gemini Live an den Konversations-Agenten; dort laufen Modell-Inferenz + MCP-Tool-Ausführung + Rückgabe an die Sprachausgabe. |

**Was unser Plugin optimiert:** Es fließen **keine Bilder, keine Screenshots und kein laufender DOM-Dump**. Der Browser meldet nur winzige ID-Pointer (~80 Bytes), und der **`PreInvocation`-Hook** injiziert mit **Delta-Deduplizierung** nur dann den Text eines einzelnen fokussierten Absatzes (~80–150 Tokens), wenn sich der Fokus oder die Dokumentversion geändert hat (bei Folge-Turns auf demselben Absatz nur ~10 Tokens). Dadurch entfällt der Extra-Tool-Roundtrip für *„Lies erst, wo der Nutzer hinschaut“*, und der Agent kann sofort im **ersten Modellschritt** patchen. Zusammen mit einem schnellen Modell (z. B. Flash) und dauerhaft freigegebenen MCP-Berechtigungen bleibt die Latenz minimal.

> [!NOTE]
> **Wenn echte Sub-Sekunden-Bearbeitung (< 1 s) zwingend ist:** Dann müsste man die Browser-App komplett eigenständig direkt gegen die **Gemini Live API** mit eigenem Function-Calling betreiben – außerhalb der Antigravity-Konversation. Innerhalb von Antigravity nutzt man dafür das mächtigere Zusammenspiel aus lokalen Dateien, Git, Rules, Skills und Voice Mode.

### 3.2 Wie erfährt Gemini Live selber, was im Browser gerade sichtbar/markiert ist?

Hier gibt es eine **klare technische Grenze** der aktuellen Antigravity-Plattform, die der Plan sauber berücksichtigt:

- **Kein stiller Out-of-Band-Stream direkt in Gemini Live:** Ein Plugin kann zwischen zwei Sprachzügen *nicht* heimlich und ohne Turn-Auslösung laufend Mauskoordinaten oder HTML-Ausschnitte in den Audio-Kontext von Gemini Live einspeisen. Gemini Live selbst sieht primär den **bisherigen Konversationsverlauf**.
- **Was aber automatisch, extrem sparsam und zuverlässig funktioniert:**
  1. **Für den Konversations-Agenten (sofort beim Sprechen):** Sobald du sprichst, liest der **`PreInvocation`-Hook** (`invocationNum == 0`) die winzige Pointer-Datei `attention_state.json`, löst ggf. nur bei Fokus-Wechsel den einen betroffenen Absatz lokal aus `state.json` auf und injiziert kompakte 10–150 Tokens in den ersten Schritt des Agenten. Zusätzlich hängt **`app.updateModelContext()`** explizite Absatzmarkierungen als kurzes Fokus-Pill (`Markiert: Absatz p-4`) an deine nächste Nachricht an.
  2. **Rückfluss in Gemini Live:** Sobald du eine Frage stellst (*„Was steht da drin?“*) oder einen Edit auslöst, antwortet der Konversations-Agent mit einer knappen, kontextreichen Zusammenfassung (z. B. welcher Abschnitt sichtbar/markiert war und was geändert wurde). Dadurch wandert genau dieser Kontext in den gemeinsamen Gesprächsverlauf – und **Gemini Live kennt den Abschnitt für alle direkten Nachfragen sofort selbst**.
  3. **Optionaler „Kontext ans Gespräch pinnen“-Button (Opt-in):** Im UI-Header der MCP App gibt es einen expliziten Button *„Auswahl in Chat teilen“*, der `app.sendMessage()` mit einer kompakten Zusammenfassung des markierten Absatzes aufruft. Da `sendMessage()` einen Turn auslöst, passiert das **nur auf bewussten Klick**, niemals automatisch beim Scrollen oder Hovern.

---

## 4. Plugin-Verzeichnisstruktur & Dateiverträge

Das Plugin wird im Workspace entwickelt und (per Kopie oder Symlink) unter `~/.gemini/config/plugins/live-html-canvas/` für Antigravity bereitgestellt.

```text
live-html-canvas/
├── plugin.json                        # Plugin-Manifest (nur erlaubte Top-Level-Felder)
├── mcp_config.json                    # Startet den lokalen stdio-MCP-Server
├── hooks.json                         # PreInvocation-Hook für Attention-Injektion
├── assets/
│   └── logo.svg                       # Quadratisches Icon (128x128+, hoher Kontrast)
├── rules/
│   └── AGENTS.md                      # Always-on Regeln für Deixis-Auflösung & Voice-Antworten
├── skills/
│   └── live-html-editor/
│       └── SKILL.md                   # Workflow-Anleitung (Lesen, Überarbeiten, Undo, Datei-Sync)
├── hooks/
│   └── inject_attention.mjs           # Schnelles Hook-Skript (< 15 ms) für stdin/stdout
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts                   # MCP-Server (@modelcontextprotocol/sdk + ext-apps)
│   │   ├── domStore.ts                # HTML-Normalisierung, data-node-id, Patches, Undo/Redo
│   │   └── attentionStore.ts          # Persistenz & Validierung von attention_state.json
│   └── dist/
│       └── server.mjs                 # Gebündelter Node-Server
└── app/
    ├── index.html
    └── src/
        ├── main.ts                    # @modelcontextprotocol/ext-apps Bridge, Theme & DOM-Renderer
        ├── attention.ts               # Viewport (IntersectionObserver), Hover-Ringpuffer, Selektion
        └── styles.css                 # Host-Theme-Variablen + Highlight-/Selection-Styles
scripts/
├── build_app.mjs                      # esbuild Single-File-Bundler -> app/dist/index.html
└── deploy.mjs                         # Kopiert das Laufzeit-Bundle nach ~/.gemini/config/plugins/
```

### 4.1 `plugin.json`

Nur die offiziell unterstützten Top-Level-Felder verwenden (unbekannte Felder werden laut Spec still verworfen):

```json
{
  "name": "live-html-canvas",
  "displayName": "Live HTML Canvas",
  "description": "Interaktiver HTML-Browser im Side Panel mit Live-Bearbeitung und Aufmerksamkeits-Kontext (Viewport, Zeiger, Markierung) für den Gemini Live Voice Mode.",
  "version": "0.1.0",
  "logo": "assets/logo.svg",
  "suggestedPrompts": [
    "Öffne das Live HTML Canvas und zeige mir eine Beispielseite.",
    "Überarbeite den von mir markierten Absatz kürzer und prägnanter.",
    "Fasse kurz zusammen, was in meinem aktuell sichtbaren Ausschnitt steht."
  ]
}
```

### 4.2 `mcp_config.json`

Antigravity benennt Plugin-Server als `<plugin-name>_<server-key>` – hier also **`live-html-canvas_canvas`**. Mit `"command": "node"` nutzt Antigravity bei Bedarf seine gebündelte Node.js-Runtime.

```json
{
  "mcpServers": {
    "canvas": {
      "command": "node",
      "args": [
        "${PLUGIN_ROOT}/server/dist/server.mjs",
        "--data-dir=${PLUGIN_DATA}"
      ],
      "env": {
        "CANVAS_APP_HTML": "${PLUGIN_ROOT}/app/dist/index.html"
      }
    }
  }
}
```

> [!TIP]
> Durch `CANVAS_APP_HTML` liest `resources/read` bei jedem Öffnen der View die aktuelle HTML-Datei frisch von der Platte – UI-Änderungen werden beim Schließen/Wiederöffnen des Tabs sofort ohne Server-Neustart sichtbar.

### 4.3 `hooks.json`

In `hooks.json` stehen `PLUGIN_ROOT` und `PLUGIN_DATA` automatisch als Umgebungsvariablen zur Verfügung, und das Arbeitsverzeichnis ist der Plugin-Ordner.

```json
{
  "live-html-attention": {
    "PreInvocation": [
      {
        "type": "command",
        "command": "node ./hooks/inject_attention.mjs",
        "timeout": 3
      }
    ]
  }
}
```

*(Hinweis: Auf Windows wird `command` über `cmd /c` gestartet. Falls `node` nicht global im System-`PATH` liegt, muss im Setup entweder System-Node installiert sein oder ein kleiner Launcher verwendet werden.)*

---

## 5. Kernkomponenten im Detail

### 5.1 HTML-Dokumentmodell & DOM-Normalisierung (`server/src/domStore.ts`)

Damit Sprache, Mauszeiger, `PreInvocation`-Hook und DOM-Patches eindeutig über denselben Absatz sprechen, bekommt jedes adressierbare Block-Element beim Laden und Patchen eine deterministische **`data-node-id`**.

- **Adressierbare Block-Tags:** `h1`–`h6`, `p`, `ul`, `ol`, `li`, `blockquote`, `pre`, `table`, `figure`, `section`, `article`, `aside`, `div[data-block]`.
- **Stabile ID-Vergabe:** z. B. `h1-1`, `p-1`, `p-2`, `ul-1`. Bestehende gültige `data-node-id`-Attribute bleiben bei Patches erhalten; neu eingefügte Knoten bekommen fortlaufende eindeutige IDs (`p-12`).
- **Sanitizing:** Beim Laden und bei jedem Patch werden `<script>`, `<iframe srcdoc=...>`, `on*`-Event-Handler-Attribute und unsichere `javascript:`-URLs auf Server-Seite entfernt (z. B. über `parse5` + `sanitize-html`), bevor HTML in die View oder in Dateien geschrieben wird.
- **Persistenz unter `${PLUGIN_DATA}`:**
  - Da Antigravity **keinen `localStorage`** im MCP-App-Iframe persistiert und **kein `ui/resource-teardown`** sendet, speichert der `domStore` jede Änderung sofort atomar (Temp-Datei + Rename) in `${PLUGIN_DATA}/state.json` (inkl. `docVersion`, `sourceFilePath`, aktuelles HTML, Undo-/Redo-Stack mit z. B. max. 50 Revisionen).
  - Optionaler **Workspace-File-Sync**: Wenn eine lokale `.html`-Datei aus dem Workspace geladen wurde, schreibt das Tool Änderungen entweder direkt zurück oder bietet eine explizite Speicherfunktion (konfigurierbar).

---

### 5.2 MCP-Server-Design & Tool-Vertrag (`server/src/index.ts`)

#### Warum genau EIN zentrales `aux_pane`-Tool entscheidend ist

Laut Antigravity MCP-Apps-Spezifikation gilt für `aux_pane`:
- Es gibt **genau einen Side-Panel-Tab pro `(server, tool)`**.
- Wenn der Agent **dasselbe `aux_pane`-Tool erneut aufruft**, wird der bereits offene Tab **sofort in-place aktualisiert** (`app.ontoolinput` → `app.ontoolresult`).
- Die Standard-CSP im Iframe ist `default-src 'none'` (WebSockets/Fetch sind ohne CSP-Lockerung blockiert).

Deshalb bündeln wir alle sichtbaren Dokument-Operationen in **einem einzigen `aux_pane`-Tool `canvas_action`**: Jeder Schreib- oder Ladebefehl des Agenten aktualisiert automatisch ohne Polling und ohne WebSocket-Tunnel das geöffnete Side Panel!

#### A. UI-Resource

- URI: `ui://live-html-canvas/browser.html`
- MIME-Type: `text/html;profile=mcp-app`
- `_meta`: `{"ui": {"prefersBorder": false}}` (Standard-CSP beibehalten – keine externen Domains nötig!)

#### B. Modell-sichtbare Tools (`visibility: ["model"]` bzw. Default)

1. **`canvas_action`** (mit `aux_pane`-Entrypoint)
   - `_meta`:
     ```json
     {
       "ui": { "resourceUri": "ui://live-html-canvas/browser.html" },
       "com.google.antigravity/ui": {
         "entrypoints": [
           { "type": "aux_pane", "title": "Live HTML Canvas" }
         ]
       }
     }
     ```
   - **Alle Parameter optional** (weil manuelle Starts aus dem `+`-Menü `{}` übergeben!):
     - `action`: `"open" | "load_html" | "load_file" | "replace_node" | "insert_after" | "insert_before" | "delete_node" | "undo" | "redo"` (Default: `"open"`)
     - `nodeId?: string` (z. B. `"p-4"`)
     - `html?: string` (neuer HTML-Block bzw. vollständiges Dokument bei `load_html`)
     - `filePath?: string` (Pfad für `load_file` / optionales Rückschreiben)
     - `highlightIds?: string[]` (welche Knoten kurz visuell aufleuchten sollen)
     - `reason?: string` (kurze Menschen-lesbare Zusammenfassung für die Statuszeile)
   - **Rückgabe (`CallToolResult`):**
     - `content`: Knappes Plain-Text-Ergebnis für Modell & CLI-Fallback (z. B. `Revision 14: Absatz p-4 aktualisiert (Highlight gesetzt).`).
     - `structuredContent`: Kompakte Patch-Nachricht oder – falls unter der sicheren Schwelle (z. B. `< 400 KB`, deutlich unter dem **1-MiB-Limit** von Antigravity-Trajectory-Schritten) – das aktuelle normalisierte HTML + `docVersion` + `canUndo`/`canRedo` + `highlightIds` + `patchDelta`. Ist das Dokument größer, liefert `structuredContent` nur `{ docVersion, largeDocument: true, patchDelta }` und das Frontend lädt über das App-only-Tool `app_get_document` nach.

2. **`canvas_read`** (reines Read-Tool, ohne `aux_pane`-Meta)
   - Für Fälle, in denen der Nutzer nach Inhalten **außerhalb** des sichtbaren Ausschnitts fragt (*„Gibt es weiter unten schon ein Fazit?“*):
   - Parameter: `mode: "outline" | "node" | "search"`, `nodeId?: string`, `query?: string`.
   - Verändert die UI nicht unnötig, liest schnell und hält die Antwort für das LLM klein.

#### C. App-only-Tools (`_meta: { ui: { visibility: ["app"] } }`)

Vom Modell komplett unsichtbar, exklusiv für das Iframe-Frontend via `app.callServerTool()`:

1. **`app_update_attention`**: Empfängt **ausschließlich ID-Pointer (~60–100 Bytes, kein HTML und keinen Text)** – also sichtbare Node-IDs, `activeHeadingId`, `scrollPercent`, aktuelle/jüngste `hoveredNodeId`, `selectedNodeIds` und optionale Zeichen-Offsets (`range: { nodeId, start, end }`); schreibt `attention_state.json` unter `${PLUGIN_DATA}`. Da der Server das kanonische HTML bereits in `state.json` besitzt, muss der Browser keinerlei HTML oder Text hochladen.
2. **`app_get_document`**: Lädt das komplette aktuelle Dokument + Metadaten + Undo/Redo-Status beim Initial-Mount oder bei Dokumenten über der Payload-Schwelle.
3. **`app_ui_command`**: Erlaubt direkte Nutzer-Klicks in der HTML-Toolbar (`undo`, `redo`, `clear_selection`, `reload_file`, oder direktes Inline-Editing eines Absatzes im Browser, falls gewünscht).

---

### 5.3 Aufmerksamkeits-Tracking im MCP-App-Frontend (`app/src/attention.ts` & `main.ts`)

Das Frontend übersetzt menschliches Leseverhalten in ultrakompakte **ID-Pointer (keine Screenshots, keine DOM-Strings)** und hält den Datenfluss auf ein Minimum:

1. **Sichtbarer Ausschnitt (Viewport – nur IDs):**
   - Ein `IntersectionObserver` (mit `threshold: [0, 0.25, 0.6, 1.0]`) beobachtet alle `[data-node-id]`-Elemente im Scroll-Container.
   - Berechnet ohne Text-Auslese nur:
     - `visibleNodeIds`: geordnete ID-Liste sichtbarer Blöcke (z. B. `["h2-2", "p-4", "p-5", "p-6"]`)
     - `primaryNodeId`: der Block am nächsten zur oberen/mittleren Lesezone (~35 % Viewport-Höhe)
     - `scrollPercent`: aktuelle Scroll-Position (0–100 %)
     - `activeHeadingId`: ID der letzten sichtbaren Überschrift (`h1`–`h3`).

2. **Mauszeiger (Pointer-Hover mit Rauschfilter & Kurzzeit-Gedächtnis):**
   - `pointermove` läuft über `requestAnimationFrame`/Throttle auf den nächsten Vorfahren mit `[data-node-id]`.
   - **Dwell-Debounce (~150 ms):** Kurzes Überfahren auf dem Weg zum Ziel löst keine Updates aus.
   - **Hover-Ringpuffer (letzte 3 Sekunden):** Wer beim Sprechen die Hand kurz von der Maus nimmt oder leicht wackelt, verliert nicht den Bezug – `recentHoveredNodeId` + `recentHoveredAt` merken sich die letzten 2–3 Sekunden.
   - Dezente visuelle Umrandung + kleines `id`-Badge zeigt dir jederzeit, auf welchen Block dein Zeiger gerade zielt.

3. **Absatz-Markierung & Textselektion (nur IDs + Offsets):**
   - **Absatz-Markierung:** Klick auf einen Block (oder `Shift+Klick` für Mehrfachauswahl) pinnt `selectedNodeIds` mit deutlichem Rahmen und Badge (z. B. `Markiert: p-4`). Erneuter Klick hebt die Markierung auf.
   - **Feingranulare Textauswahl:** `selectionchange` berechnet lokal nur die betroffene `nodeId` sowie die Zeichen-Offsets `{ nodeId, start, end }` innerhalb des Absatzes (kein Volltext-Upload über die Bridge – der Server schneidet die Spanne bei Bedarf lokal aus dem gespeicherten Knoten aus).
   - **Host-Context-Pill:** Bei expliziter Markierung ruft die App zusätzlich **`app.updateModelContext()`** mit einer winzigen Referenz-Pill auf:
     - `text`: `[Fokus-Referenz: Absatz p-4 (Zeichen 18–54)]`
     - `_meta: { "com.google.antigravity/ui": { "label": "Markiert: Absatz p-4" } }` – bei Aufhebung der Markierung räumt `app.updateModelContext({ content: [] })` die Pill wieder auf.

4. **Change-Detection + Single-Flight-Coalescing (Strict Rate & Concurrency Limit):**
   - Antigravity begrenzt laufende `tools/call`-Aufrufe pro View auf **maximal 4 gleichzeitig**.
   - Vor jedem Send prüft das Frontend per schnellem Gleichheitsvergleich, ob sich `visibleNodeIds`, `hoveredNodeId`, `selectedNodeIds` oder `textRange` überhaupt geändert haben – identische Events werden verworfen.
   - Zusätzlich nutzt die Bridge **Single-Flight + Trailing Debounce (~180 ms bei Scroll/Hover, sofort bei Klick/Selektion)**: Läuft bereits ein `app_update_attention`-Call, wird nur der *neueste* Pointer-Zustand vorgemerkt und direkt nach Abschluss abgeschickt – maximal 1 Call gleichzeitig, ~80 Bytes Payload, kein Stau.

5. **Theming & In-Place-Feedback:**
   - Nutzt `applyDocumentTheme()` und `applyHostStyleVariables()` sowie `app.onhostcontextchanged`, damit sich der HTML-Browser nahtlos an Dark/Light-Mode von Antigravity anpasst.
   - Kommt über `app.ontoolresult` ein Patch herein, tauscht das Frontend nur den betroffenen DOM-Subtree aus, scrollt bei Bedarf sanft ins Sichtfeld (nur falls außerhalb) und spielt eine 1,5-s-Highlight-Animation ab.
   - Eine schmale Statusleiste am oberen Rand zeigt transparent: `Sichtbar: p-2..p-6 | Zeiger: p-4 | Markiert: p-4 | Rev. 12` + `Undo`/`Redo` + optionalen Button `Auswahl in Chat teilen`.

---

### 5.4 Sparsame Kontext-Injektion mit ID-Pointern & Delta-Deduplizierung (`hooks/inject_attention.mjs`)

#### Ultrakompaktes Schema von `${PLUGIN_DATA}/attention_state.json` (~80–160 Bytes)

Da `state.json` ohnehin auf dem lokalen Datenträger unter `${PLUGIN_DATA}` liegt, speichert `attention_state.json` **keinerlei HTML und keinen Absatztext**, sondern ausschließlich Zeiger:

```json
{
  "updatedAt": 1765204800123,
  "docVersion": 12,
  "scrollPercent": 42,
  "activeHeadingId": "h2-2",
  "visibleNodeIds": ["h2-2", "p-4", "p-5", "p-6"],
  "hoveredNodeId": "p-4",
  "recentHoveredNodeId": "p-4",
  "recentHoveredAt": 1765204799200,
  "selectedNodeIds": ["p-4"],
  "textRange": { "nodeId": "p-4", "start": 18, "end": 54 },
  "mode": "delta"
}
```

#### Zwei konfigurierbare Token-Spar-Modi im Hook

| Modus | Was im `PreInvocation`-Hook injiziert wird | Token-Verbrauch pro Turn | Trade-off |
| :--- | :--- | :--- | :--- |
| **`delta` (Standard – Sweet Spot)** | Immer nur eine **~15–25-Token-Zeile** für den Viewport. Nur bei **Fokus- oder Versionswechsel** einmalig das HTML genau des einen Zielknotens (`selected` oder `hover`). Auf Folge-Turns zu demselben Knoten nur `Fokus unverändert`. | **~90–150 Tokens** bei Fokus-Wechsel, **~10–30 Tokens** bei Folge-Turns | Keine Extra-Latenz beim Edit (1-Turn-Patch) und minimaler Token-Verbrauch |
| **`pure-pointer` (Maximal sparsam)** | Immer ausnahmslos nur die kompakte ID-Zeigerzeile – **0 Bytes HTML/Text** im Hook. | **~20–30 Tokens** pro Turn (auch bei Fokus-Wechsel) | Kostet bei Off-Topic-Sätzen fast 0 Tokens; bei einem Edit ruft der Agent zuerst `canvas_read(nodeId="...")` auf (+1 lokaler Tool-Schritt) |

#### Logik von `hooks/inject_attention.mjs`

1. Liest JSON von `stdin`.
2. **Strenges Gating auf `invocationNum === 0`:** Ist `input.invocationNum !== 0`, gibt das Skript sofort `{}` aus und beendet sich (kein erneutes Injizieren innerhalb laufender Tool-Schleifen).
3. Prüft `${PLUGIN_DATA}/attention_state.json`. Existiert die Datei nicht oder ist sie älter als das aktive Fenster (z. B. > 10 Minuten), gibt es `{}` zurück (**fail-open**, belastet normale Chats ohne offenen HTML-Browser mit **0 Tokens**).
4. **Delta-Deduplizierung über `artifactDirectoryPath/scratch/.hook_state.json`:**
   - Berechnet einen kurzen Zustandsschlüssel `focusKey = sha1(docVersion + ":" + activeFocusIds + ":" + textRange)`.
   - Vergleicht `focusKey` mit dem letzten injizierten Zustand für diese `conversationId`.
   - **Fall A (`delta`-Modus, Fokus neu oder `docVersion` geändert):** Liest lokal die zugehörige Überschrift und nur den/die 1–2 Zielknoten aus `${PLUGIN_DATA}/state.json` (max. ~1.200 Zeichen Budget, kein ganzer Viewport-Text!) und merkt sich `focusKey` in `.hook_state.json`.
   - **Fall B (`delta`-Modus, Fokus unverändert):** Injiziert **nur noch ~10–25 Tokens** als Einzeiler, weil der Zielknoten bereits im Gesprächskontext liegt.
   - **Fall C (`pure-pointer`-Modus):** Injiziert immer nur den Einzeiler ohne HTML-Auflösung.
5. Gibt strikt camelCase protojson auf `stdout` aus:

**Beispiel Ausgabe Fall A (erster Turn nach Fokus-Wechsel auf `p-4`, ~100 Tokens):**

```json
{
  "injectSteps": [
    {
      "systemMessage": {
        "systemMessage": "<canvas_focus v=\"12\" view=\"h2-2[p-4..p-6]@42%\" hover=\"p-4\" sel=\"p-4\" range=\"18:54\">\n[h2-2] Technische Vorteile\n[sel p-4] <p data-node-id=\"p-4\">Unsere Architektur reduziert Latenz durch gezieltes Caching.</p>\n[rangeText] \"reduziert Latenz durch gezieltes Caching\"\n</canvas_focus>"
      }
    }
  ]
}
```

**Beispiel Ausgabe Fall B (Folge-Turn auf demselben Absatz `p-4`, ~15 Tokens):**

```json
{
  "injectSteps": [
    {
      "systemMessage": {
        "systemMessage": "<canvas_focus v=\"12\" view=\"h2-2[p-4..p-6]@42%\" hover=\"p-4\" sel=\"p-4\" unchanged=\"true\"/>"
      }
    }
  ]
}
```

---

### 5.5 Agenten-Regeln (`rules/AGENTS.md`) & Skill (`skills/live-html-editor/SKILL.md`)

`rules/AGENTS.md` (reines Markdown ohne Frontmatter, immer aktiv bei aktiviertem Plugin) legt verbindliche Konventionen für den Konversations-Agenten fest:

1. **Auflösung von Deixis („dieser Absatz“, „hier“, „das da“):**
   - **Priorität 1:** Explizite Markierung (`sel` / `range`) – bei markierter Textspanne innerhalb eines Absatzes den gesamten Absatz aktualisieren und dabei gezielt die gemeinte Stelle nach den gewünschten Kriterien umschreiben.
   - **Priorität 2:** Aktueller Mauszeiger-Hover (`hover`) bzw. jüngster Hover (falls nicht älter als 3 Sekunden).
   - **Priorität 3:** Sichtbare Knoten im Viewport (`view`).
   - **Bei echter Mehrdeutigkeit** (z. B. *„lösche das“*, wenn weder Markierung noch eindeutiger Hover vorliegt): *eine* kurze Rückfrage mit konkretem Knotenvorschlag stellen, niemals blind raten.
2. **Direkt handeln statt unnötig lesen:**
   - Steht der Zielknoten bereits in `<canvas_focus>` (oder bei `unchanged="true"` noch aus den unmittelbar vorherigen Chat-Schritten im aktuellen Thread), **sofort** `canvas_action` mit der passenden Patch-Operation aufrufen.
   - Nur wenn lediglich ID-Pointer vorliegen (z. B. im `pure-pointer`-Modus oder bei Viewport-Fragen wie *„Was steht in dem ganzen Abschnitt, den ich gerade sehe?“*), gezielt `canvas_read(mode="node")` für genau die sichtbaren IDs aufrufen.
3. **Sprachfreundliche Antworten im Voice Mode:**
   - Kurz, natürlich und direkt bestätigen, *was* inhaltlich geändert wurde (z. B. *„Ich habe Absatz p-4 gestrafft und als Liste formatiert.“*).
   - Keinen rohen HTML-Code und keine langen Tag-Listen vorlesen, außer der Nutzer verlangt ausdrücklich den Wortlaut.
4. **Sicheres Bearbeiten:**
   - Vor größeren Umstrukturierungen oder Löschen mehrerer Abschnitte auf die Möglichkeit von *„Mach das rückgängig“* (`action: "undo"`) hinweisen bzw. atomar pro Absatz arbeiten.

---

## 6. Performance-, Sicherheits- & Antigravity-Fallstricke

| Bereich | Maßnahme im Plan |
| :--- | :--- |
| **Keine Permission-Klicks beim Sprechen** | In den Antigravity-Berechtigungen die Tools `canvas_action` und `canvas_read` des Servers `live-html-canvas_canvas` für das Projekt oder global auf **Allow** setzen (destruktives Shell-Löschen wird ohnehin nicht gebraucht, da DOM-Edits im kontrollierten Server laufen). |
| **Niedrigstmögliche Latenz & minimaler Token-Verbrauch** | Schnelles Modell (z. B. Flash) wählen; Browser überträgt nur ~80 Bytes ID-Pointer; `PreInvocation`-Hook läuft rein lokal (< 10 ms) mit **Delta-Deduplizierung** (~10–150 Tokens statt tausender Grafik-/DOM-Tokens); optional umschaltbar auf `pure-pointer` (~25 Tokens). |
| **CSP & Single-File Bundle** | App mit `esbuild` (`scripts/build_app.mjs`) in genau eine `app/dist/index.html` bauen; keine CDN-Links, keine externen Google Fonts (Host-CSS-Variablen `--font-sans` nutzen). |
| **Host-Limits einhalten** | HTML-Bundle < 10 MiB; `CallToolResult` deutlich unter 1 MiB halten (große Dokumente über `app_get_document` laden); maximal 1 laufender `app_update_attention`-Call (weit unter dem Limit von 4 gleichzeitigen Calls pro View). |
| **Flüchtiger Iframe-State** | Antigravity verwirft `localStorage`/Cookies beim Schließen und sendet kein `ui/resource-teardown`. Alle Daten liegen dauerhaft beim MCP-Server unter `${PLUGIN_DATA}`. |
| **XSS-Schutz bei nutzer-/KI-generiertem HTML** | Server-seitiges HTML-Sanitizing auf alle geladenen und gepatchten Fragmente; kein `eval`, keine Inline-Event-Handler im angezeigten Dokument-Container (Shadow DOM oder streng isolierter Content-Wrapper). |
| **Schnelle Dev-Iteration** | `CANVAS_APP_HTML` für UI-Reload ohne Server-Restart; nach Server-Änderungen gezielter Restart über Customizations → MCP → Restart oder `RefreshMcpServers`. |

---

## 7. Phasenweiser Umsetzungsplan

### Phase 1: Plugin-Grundgerüst & leeres Side Panel
- Verzeichnisstruktur (`plugin.json`, `mcp_config.json`, `assets/logo.svg`, `server/`, `app/`) anlegen.
- Minimalen MCP-Server (`@modelcontextprotocol/sdk` + `@modelcontextprotocol/ext-apps`) mit `ui://live-html-canvas/browser.html` und `canvas_action` (Default `{}` öffnet eine Demoseite) aufsetzen.
- Minimal-Frontend mit `App.connect()`, Theme-Variablen (`useHostStyles` / `applyHostStyleVariables`) und Rendering der HTML-Demo im Side Panel.
- **Ergebnis:** Seite erscheint neben dem Chat/Voice-Panel und passt sich dem Antigravity-Theme an.

### Phase 2: DOM-Store, ID-Normalisierung & In-Place-Live-Patching
- `domStore.ts` implementieren: HTML-Sanitizing, deterministische `data-node-id`-Vergabe (`h1-1`, `p-1`, ...), atomare Operationen (`replace_node`, `insert_after`, `insert_before`, `delete_node`, `load_html`, `load_file`), persistenter Undo-/Redo-Stack unter `${PLUGIN_DATA}`.
- In-Place-Renderer im Frontend: `ontoolinput` (dezent „Aktualisiere…“-Indikator auf Ziel-`nodeId`) + `ontoolresult` (gezielter DOM-Austausch + Highlight-Animation ohne Scroll-Verlust).
- `canvas_read` (`outline`, `node`, `search`) + `app_get_document` + `app_ui_command` ergänzen.
- **Ergebnis:** Per Text- oder Sprachbefehl wird jeder beliebige Absatz gezielt im Side Panel verändert und leuchtet kurz auf.

### Phase 3: ID-Pointer-Tracking (Viewport, Mauszeiger, Markierung)
- `attention.ts` im Frontend umsetzen:
  - `IntersectionObserver` für `visibleNodeIds`, `activeHeadingId` und `scrollPercent` (ohne Text-Serialisierung).
  - Throttled `pointermove` + 150-ms-Dwell + 3-s-Hover-Ringpuffer mit dezentem Hover-Rahmen.
  - Klick-/`Shift+Klick`-Absatzmarkierung + `window.getSelection()`-Offset-Berechnung (`{ nodeId, start, end }`) mit sichtbarem Badge.
  - Client-seitige Change-Detection + Single-Flight-Queue für `app_update_attention` (~80 B) + `app.updateModelContext()` für markierte Blöcke + optionaler Button *„Auswahl in Chat teilen“* (`app.sendMessage()`).
- Statusleiste im Browser-UI für unmittelbare Kontrolle (`Sichtbar`, `Zeiger`, `Markiert`, Modus-Schalter `Delta` / `Pure-Pointer`).
- **Ergebnis:** Im Header siehst du live `Sichtbar`, `Zeiger` und `Markiert`, und `attention_state.json` enthält stets ultrakompakte ID-Pointer.

### Phase 4: `PreInvocation`-Hook mit Delta-Deduplizierung, Regeln & Voice-Feinschliff
- `hooks/inject_attention.mjs` + `hooks.json` implementieren (strikt `invocationNum === 0`, Altersprüfung, Delta-Hash-Cache in `artifactDirectoryPath/scratch/.hook_state.json`, kompaktes `<canvas_focus>`-Format inkl. `delta`- und `pure-pointer`-Modus, camelCase-JSON-Ausgabe).
- `rules/AGENTS.md` und `skills/live-html-editor/SKILL.md` schreiben (Deixis-Priorität, kein unnötiges HTML-Vorlesen, direktes Patchen).
- Plugin unter `~/.gemini/config/plugins/live-html-canvas/` verlinken/deployen und Tool-Permissions konfigurieren.
- **Ergebnis:** Sprachbefehle ohne explizite ID (*„überarbeite das hier“*, *„was steht in dem Absatz?“*) funktionieren nahtlos im Voice Mode bei minimalem Token-Verbrauch.

### Phase 5: End-to-End-Optimierung & optionale Erweiterungen
- Latenz-Messung und Prompt-/Hook-Kürzung (Token-Budget pro Turn minimieren).
- **Optionale Ausbaustufen (nach Bewährung von Phase 1–4):**
  - **Bidirektionaler Datei-Sync:** Lokale `.html`- oder `.md`-Dateien aus dem Workspace laden und Änderungen automatisch oder auf Zuruf zurückschreiben.
  - **Inline-Diff-Toggle:** Vorher/Nachher-Ansicht auf Absatzebene per Klick in der Toolbar.
  - **Live-Web-Proxy / Screenshot-Fallback:** Umwandlung beliebiger URLs via Readability-Extraktor in bearbeitbares HTML oder Einbindung externer Eye-Tracking-/Gaze-Koordinaten über den lokalen Server.

---

## 8. Verifikations- & Testszenarien

### Automatisierte Tests (vor Plugin-Deployment)
- **DOM-Store Unit-Tests:** Deterministische `data-node-id`-Vergabe, XSS-Sanitizing (Entfernen von `<script>`/`onerror`), atomare Patches (`replace_node`, `insert_after`, `delete_node`) und vollständiges Undo/Redo-Rollback inkl. Persistenz-Reload.
- **Hook-Vertragstests (`inject_attention.mjs`):**
  - `invocationNum: 1` → exakt `{}`.
  - Fehlende oder veraltete `attention_state.json` → exakt `{}` (fail-open).
  - `delta`-Modus bei Fokus-Wechsel → valides JSON mit `<canvas_focus ...>` inkl. genau dem einen Zielknoten-HTML (~100 Tokens).
  - `delta`-Modus bei unverändertem Fokus im Folge-Turn → kompakte Einzeiler-Injektion mit `unchanged="true"` (~15 Tokens).
  - `pure-pointer`-Modus → nur ID-Zeigerzeile ohne HTML (~25 Tokens).
- **Single-File-Build-Check:** Verifizieren, dass `app/dist/index.html` ohne externe HTTP-Skript-/CSS-Referenzen baut und unter 10 MiB liegt.

### Manuelle End-to-End-Szenarien im Antigravity Voice Mode
1. **Viewport-Verständnis:** Zu einem unteren Abschnitt scrollen, nichts markieren und fragen: *„Worum geht es in dem Bereich, den ich gerade sehe?“* → Antwort beschreibt exakt den sichtbaren Abschnitt und macht ihn damit auch im Gesprächsverlauf für direkte Nachfragen bei Gemini Live verfügbar.
2. **Mauszeiger-Referenz:** Mauszeiger auf einen Absatz legen (ohne Klick) und sagen: *„Füge direkt unter dem Absatz, auf den ich zeige, einen kurzen Warnhinweis ein.“* → Neuer Block erscheint direkt unter dem anvisierten Knoten.
3. **Absatzmarkierung + Kriterien-Überarbeitung:** Absatz anklicken (Markierung sichtbar), dann per Voice sagen: *„Bitte überarbeite diesen Absatz: maximal zwei Sätze, sachlicher Ton und konkrete Zahlen behalten.“* → Genau dieser Absatz wird live gepatcht, blinkt kurz auf, und die Stimme bestätigt knapp die Änderung.
4. **Teiltext-Selektion:** Einzelnen Halbsatz mit der Maus markieren und sagen: *„Ersetze den markierten Teil durch eine präzisere Formulierung.“* → Der umgebende Absatz bleibt erhalten, nur die markierte Aussage wird angepasst.
5. **Voice-Undo & Tab-Persistenz:** *„Mach die letzte Änderung rückgängig“* → Vorheriger Absatzstand wird wiederhergestellt; auch nach Schließen und Wiederöffnen des Side Panels bleibt der aktuelle Dokumentzustand erhalten.
