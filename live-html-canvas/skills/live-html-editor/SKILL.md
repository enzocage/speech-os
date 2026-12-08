---
name: live-html-editor
description: Workflow guide for reading, navigating, and live-editing HTML pages in the Live HTML Canvas Side Panel via voice or text commands using ID-pointer attention context.
---

# Live HTML Editor (`live-html-canvas`)

Use this skill whenever the user wants to open, inspect, revise, restructure, load, or save HTML content in the **Live HTML Canvas** side panel.

## Available Tools (`live-html-canvas_canvas`)

1. **`canvas_action`** (Primary `aux_pane` tool — always updates the open Side Panel in place):
   - `action: "open"` (default when called with `{}`): Opens or refreshes the Live HTML Canvas side panel.
   - `action: "replace_node"` (`nodeId`, `html`, optional `reason`): Replaces the addressed node (`data-node-id`) cleanly. Preserve the same tag when revising a paragraph (`<p>...</p>`) or heading (`<h2>...</h2>`), or supply valid semantic HTML blocks.
   - `action: "insert_after"` / `"insert_before"` (`nodeId`, `html`, optional `reason`): Inserts one or more HTML blocks relative to `nodeId`.
   - `action: "delete_node"` (`nodeId` or `nodeIds`, optional `reason`): Removes one or multiple block nodes in a single undoable step.
   - `action: "undo"` / `"redo"`: Steps backward/forward through up to 100 persisted revisions with visual diff highlights.
   - `action: "load_html"` (`html`, optional `title`): Replaces the active document with new HTML.
   - `action: "load_file"` (`filePath`): Loads a local `.html` file from disk into the canvas.
   - `action: "save_file"` (optional `filePath`): Writes the normalized HTML document back to `filePath` (or the previously loaded `sourceFile`).
   - `action: "reset_demo"`: Restores the built-in German demo article.

2. **`canvas_read`** (Read-only, does not trigger side panel redraw):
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

### B. Answer "Was steht in meinem sichtbaren Ausschnitt?"
1. Extract the visible IDs from `<canvas_focus view="...[id1..idN]">` or ask `canvas_read(mode="nodes", nodeIds=[...])` for those visible blocks.
2. Summarize the content concisely in plain spoken language so it also becomes available in the conversation history for follow-up questions.
