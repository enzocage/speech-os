---
name: live-html-editor
description: Workflow guide for reading, navigating, and live-editing HTML pages in the Live HTML Canvas Side Panel via voice or text commands using ID-pointer attention context.
---

# Live HTML Editor (`live-html-canvas`)

Use this skill whenever the user wants to open, inspect, revise, restructure, load, or save HTML content in the **Live HTML Canvas** side panel.

## Available Tools (`live-html-canvas_canvas`)

1. **`canvas_action`** (Primary `aux_pane` tool — always updates the open Side Panel in place):
   - `action: "open"` (default when called with `{}`): Opens or refreshes the Live HTML Canvas side panel.
   - `action: "focus_nodes"` (`nodeId` or `nodeIds`, optional `quotes`, optional `reason`): Highlights all referenced nodes (and optional inline `quotes`) without modifying the document or undo history, displays clickable marker bars along the right scrollbar for every scattered passage, and smoothly scrolls the viewport to the **first (most important)** ID in `nodeIds`.
   - `action: "clear_focus"`: Clears any active answer-reference highlight in the canvas.
   - `action: "replace_node"` (`nodeId`, `html`, optional `reason`): Replaces the addressed node (`data-node-id`) cleanly. Preserve the same tag when revising a paragraph (`<p>...</p>`) or heading (`<h2>...</h2>`), or supply valid semantic HTML blocks.
   - `action: "batch_replace"` (`patches: [{ nodeId, html }, ...]`, optional `reason`): Applies multiple node replacements in one atomic undoable call (ideal for multi-target `trail` commands).
   - `action: "insert_after"` / `"insert_before"` (`nodeId`, `html`, optional `reason`): Inserts one or more HTML blocks relative to `nodeId`.
   - `action: "delete_node"` (`nodeId` or `nodeIds`, optional `reason`): Removes one or multiple block nodes in a single undoable step.
   - `action: "undo"` / `"redo"`: Steps backward/forward through up to 100 persisted revisions with visual diff highlights.
   - `action: "load_html"` (`html`, optional `title`): Replaces the active document with new HTML.
   - `action: "load_file"` (`filePath`, optional `driveFileId`, `driveFileName`): Loads a local `.html` or `.md`/`.markdown` file from disk into the canvas (converting Markdown to clean semantic HTML automatically, and optionally linking it to a Google Drive file ID).
   - `action: "save_file"` (optional `filePath`): Writes the normalized HTML document back to `filePath` (or the previously loaded `sourceFile`).
   - `action: "set_drive_meta"` (`driveFileId`, optional `driveFileName`): Links or unlinks the active document with a Google Drive file ID for 1-click updates.
   - `action: "replace_text"` (`query`, `replacement`, optional `matchCase`, `wholeWord`, `replaceAll`, `reason`): Safely searches and replaces text inside HTML text nodes in one undoable step.
   - `action: "rebirth_document"` (optional `title`, `reason` as rebirth goal, optional `html`): Starts a brand-new successor generation (`Gen N+1`) from scratch linked to the current document as predecessor and automatically opens Splitscreen (left = predecessor reference, right = active new generation).
   - `action: "switch_generation"` (`generationId` or `generation` number): Switches the active document to any generation in the evolution chain (`Gen 1`, `Gen 2`, …).
   - `action: "reset_demo"`: Restores the built-in German demo article.

2. **`canvas_read`** (Read-only, does not trigger side panel redraw; accepts optional `target: "active" | "predecessor"` or `generationId` to read earlier generations):
   - `mode: "chain"`: Returns the complete document evolution chain (`activeId` and all `generations` with `id`, `generation`, `parentId`, `title`, `blockCount`).
   - `mode: "outline"`: Returns document title, version, and `{ id, tag, textPreview }` for all blocks.
   - `mode: "node"` (`nodeId`): Returns full text and `outerHtml` of a single node.
   - `mode: "nodes"` (`nodeIds`): Returns full text and `outerHtml` for a list of node IDs (ideal for summarizing visible viewport IDs like `p-4..p-6`).
   - `mode: "search"` (`query`): Finds matching blocks across the whole document.

## Standard Workflows

### A. Revise a Selected or Hovered Paragraph by Criteria
1. Read `<canvas_focus>` injected at the start of the turn.
2. Identify the target `nodeId` (`sel` > `hover` > `view`).
3. If the target node's HTML is missing (e.g. `pure-pointer` mode), fetch it once with `canvas_read(mode="node", nodeId=...)`.
4. Rewrite the HTML block cleanly according to the user's criteria (do NOT include `<script>`, `on*` handlers, or broken tags; keep the tag natural unless transformation to list/blockquote/etc. is requested).
5. Call `canvas_action(action="replace_node", nodeId=..., html=..., reason=...)`.
6. Confirm briefly in plain spoken prose without reading raw HTML tags aloud.

### B. Answer Content Questions about the HTML Document
1. Locate the relevant nodes from `<canvas_focus>` or via `canvas_read(mode="search" | "outline" | "nodes")`.
2. Call `canvas_action(action="focus_nodes", nodeIds=[...], quotes=[...], reason="...")` so the Live HTML Canvas highlights the exact referenced passages and scrolls the viewport into focus.
3. Answer the user concisely in plain spoken language.

### C. Answer "Was steht in meinem sichtbaren Ausschnitt?"
1. Extract the visible IDs from `<canvas_focus view="...[id1..idN]">` or ask `canvas_read(mode="nodes", nodeIds=[...])` for those visible blocks.
2. Optionally highlight the referenced blocks via `canvas_action(action="focus_nodes", nodeIds=[...], reason="Sichtbarer Ausschnitt")`.
3. Summarize the content concisely in plain spoken language so it also becomes available in the conversation history for follow-up questions.

### D. Load & Save HTML via Google Drive (`gdrive` CLI)
1. **Load from Google Drive:**
   - Find the file via `gdrive readonly search --name-contains "<name>"` or `gdrive readonly ls` (or extract `FILE_ID` from a `drive.google.com` URL).
   - For `.html` files: `gdrive readonly download <FILE_ID> --out <temp_path.html>`.
   - For Google Docs: `gdrive readonly export <FILE_ID> <temp_path.html> --format html`.
   - Load into canvas with `canvas_action(action="load_file", filePath="<temp_path.html>", driveFileId="<FILE_ID>", driveFileName="<name>")`.
2. **Save to Google Drive:**
   - Export clean HTML to a local file via `canvas_action(action="save_file", filePath="<temp_path.html>")` (or use the `stagedPath` provided by the Drive toolbar button).
   - If updating an existing Drive file: `gdrive mutate update <FILE_ID> "<path>"`.
   - If uploading as a new file: `gdrive mutate upload "<path>"` (optionally `--parent <FOLDER_ID>`), then bind the returned ID via `canvas_action(action="set_drive_meta", driveFileId="<NEW_ID>", driveFileName="<name>")`.

### E. Document Evolution ("Rebirth") Q&A Crystallization Workflow
1. When the user requests a Rebirth of the current concept ("Rebirth starten", "neue Generation aufbauen"), call `canvas_action(action="rebirth_document", title=..., reason=...)`. This creates `Gen N+1` cleanly from zero and opens Splitscreen (left = `Gen N`, right = `Gen N+1`).
2. **Never blindly copy `Gen N` into `Gen N+1`.** Instead, run a focused Q&A dialogue (1–2 sharp questions per turn) starting from the user's own core insights ("Kernerkenntnisse").
3. Whenever verified data, numbers, or specific passages from `Gen N` are needed, consult the predecessor via `canvas_read(mode="outline" | "search" | "node", target="predecessor")` and crystallize only what the user actively confirms into `Gen N+1` via `replace_node` / `insert_after` / `batch_replace`.
