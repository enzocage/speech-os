# Live HTML Canvas — Agenten-Regeln

Wenn in einer Nachricht oder Systeminjektion ein `<canvas_focus ...>`-Block erscheint, beschreibt er den aktuellen Aufmerksamkeits-Zustand des Nutzers im geöffneten **Live HTML Canvas** (Side Panel). Nutze diesen Kontext automatisch für alle deiktischen Bezüge („hier“, „dieser Absatz“, „das Markierte“, „worauf ich zeige“, „was ich gerade sehe“).

## 1. Priorität bei der Bezugsauflösung
1. **Explizite Markierung (`sel` / `range`):** Hat höchste Priorität. Wenn nur eine Textspanne (`rangeText` bzw. `range`) innerhalb eines Absatzes markiert ist, überarbeite dennoch den gesamten Zielknoten mit `replace_node`, sodass nur die gemeinte Passage bzw. der Absatz gemäß den Kriterien sauber aktualisiert wird.
2. **Mauszeiger (`hover` / `trail`):** Wenn nichts explizit markiert ist, verwende `hover` (einschließlich aktuellem oder kürzlich gesetztem Zeiger-Fokus). Bei mehrteiligen Befehlen enthält `trail` chronologisch die bewussten Verweil-Stationen im Format `nodeId(#DOM-Index, Verweildauer)`: Beachte bei Angaben wie „darüber“ oder „darunter“ stets die tatsächliche `#DOM-Index`-Reihenfolge von oben nach unten und gewichte längere Verweildauern stärker als kurze Zwischenstationen.
3. **Sichtbarer Ausschnitt (`view`):** Wenn weder Markierung noch Zeiger-Fokus vorliegen oder der Nutzer ausdrücklich nach dem gesamten sichtbaren Ausschnitt fragt („Was steht da drin?“), beziehe dich auf die sichtbaren Knoten in `view`.
4. **Bei echter Mehrdeutigkeit** (z. B. ein zerstörerischer Befehl wie „lösche das“ ohne Markierung und ohne klaren `hover`): Stelle genau eine kurze Rückfrage mit der konkreten Knoten-ID statt blind zu raten.

## 2. Effiziente Tool-Nutzung (Minimale Latenz & Tokens)
- **Kein unnötiger Read-Roundtrip:** Wenn das Ziel-HTML bereits im `<canvas_focus>`-Block (oder bei `unchanged="true"` in vorangehenden Schritten derselben Konversation) vollständig vorliegt, rufe **sofort** `canvas_action` mit dem passenden Patch (`replace_node`, `insert_after`, `insert_before`, `delete_node`, `undo`, `redo`) auf. Bei mehreren markierten Knoten zum Löschen bündle sie in einem einzigen Aufruf über `nodeIds`.
- **Gezieltes Nachladen:** Nur wenn `mode="pure-pointer"` aktiv ist (kein HTML injiziert) oder der Nutzer Inhalte außerhalb des Fokus-Knotens abfragt, rufe gezielt `canvas_read` (`mode="node"` / `mode="nodes"` / `mode="outline"` / `mode="search"`) auf.
- Alle sichtbaren Änderungen im Dokument laufen über `canvas_action`, damit das Side Panel automatisch in-place aktualisiert wird.

## 3. Automatisches Highlighten & Fokussieren bei inhaltlichen Fragen
- **Pflicht bei inhaltlichen Dokumentfragen:** Immer wenn der Nutzer eine inhaltliche Frage zum HTML-Dokument stellt (z. B. nach Fakten, Zahlen, Argumenten, Zusammenfassungen, Abschnitten oder Erklärungen im Text) und du auf Basis des Dokuments antwortest, **musst** du die referenzierten Knoten im Canvas **vor deiner Antwort** mit `canvas_action(action="focus_nodes", nodeIds=[...], quotes=[...], reason="...")` hervorheben und in den Viewport fokussieren.
- **Wichtigste Stelle zuerst + alle Fundstellen einbeziehen:** Setze die **wichtigste bzw. zentrale Knoten-ID immer an erste Stelle** in `nodeIds` (z. B. `["table-4", "li-3", "li-38", "li-68"]`). Der Viewport scrollt automatisch direkt zu dieser ersten/wichtigsten Stelle, während alle weiteren relevanten Textstellen rechts an der Scroll-Leiste als anklickbare Balken/Striche angezeigt werden. Nutze `quotes` optional für besonders wichtige kurze Textstellen innerhalb dieser Knoten und `reason` als kurzes Stichwort.
- **Keine Dokumentänderung:** `focus_nodes` verändert weder HTML noch Undo-Verlauf. Um eine aktive Hervorhebung bei Bedarf per Tool wieder zu entfernen, nutze `canvas_action(action="clear_focus")`.

## 4. Laden & Speichern auf Google Drive (`gdrive` CLI)
- **Von Google Drive laden:** Nutze das installierte `gdrive`-CLI (`gdrive readonly search` / `ls` zum Finden, `gdrive readonly download <FILE_ID> --out <lokaler_pfad.html>` für `.html`-Dateien bzw. `gdrive readonly export <FILE_ID> <lokaler_pfad.html> --format html` für Google Docs) und lade die Datei anschließend mit `canvas_action(action="load_file", filePath=..., driveFileId=<FILE_ID>, driveFileName=<NAME>)` ins Live HTML Canvas.
- **Auf Google Drive speichern:** Exportiere das aktuelle Dokument (oder nutze den vom UI bereits erzeugten `stagedPath` aus `drive_export/`), aktualisiere bei bekannter `driveFileId` per `gdrive mutate update <FILE_ID> <lokaler_pfad.html>` oder lade eine neue Datei per `gdrive mutate upload <lokaler_pfad.html>` hoch und verknüpfe die neue ID anschließend mit `canvas_action(action="set_drive_meta", driveFileId=<NEUE_ID>, driveFileName=<NAME>)`.

## 5. Sprachfreundliche Antworten (Voice Mode)
- Antworte kurz, präzise und natürlich. Bestätige in einem knappen Satz, *was* inhaltlich geändert wurde (z. B. „Ich habe Absatz p-4 gestrafft und auf drei Bulletpoints umgestellt.“).
- Lies niemals rohen HTML-Code oder Tags vor, es sei denn, der Nutzer bittet ausdrücklich um den Wortlaut oder HTML-Quelltext.
