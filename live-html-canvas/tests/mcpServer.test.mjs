import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverBin = path.join(rootDir, 'server', 'dist', 'server.cjs');
const appHtml = path.join(rootDir, 'app', 'dist', 'index.html');

test('MCP server exposes aux_pane tool, single-file UI resource, app-only tools, and live patching', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lhc-mcp-'));
  const client = new Client({ name: 'test-client', version: '0.1.0' }, {});
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverBin, `--data-dir=${dataDir}`],
    env: { ...process.env, CANVAS_APP_HTML: appHtml },
  });

  try {
    await client.connect(transport);

    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    assert.ok(byName.canvas_action);
    assert.equal(byName.canvas_action._meta?.ui?.resourceUri, 'ui://live-html-canvas/browser.html');
    assert.equal(byName.canvas_action._meta?.['ui/resourceUri'], 'ui://live-html-canvas/browser.html');
    assert.deepEqual(byName.canvas_action._meta?.['com.google.antigravity/ui']?.entrypoints, [
      { type: 'aux_pane', title: 'Live HTML Canvas' },
    ]);

    assert.ok(byName.canvas_read);
    assert.deepEqual(byName.app_update_attention._meta?.ui?.visibility, ['app']);
    assert.deepEqual(byName.app_get_document._meta?.ui?.visibility, ['app']);
    assert.deepEqual(byName.app_check_version._meta?.ui?.visibility, ['app']);
    assert.deepEqual(byName.app_ui_command._meta?.ui?.visibility, ['app']);

    // Check single-file UI resource
    const { resources } = await client.listResources();
    assert.ok(resources.some((r) => r.uri === 'ui://live-html-canvas/browser.html'));

    const res = await client.readResource({ uri: 'ui://live-html-canvas/browser.html' });
    const item = res.contents[0];
    assert.equal(item.mimeType, 'text/html;profile=mcp-app');
    assert.ok(typeof item.text === 'string' && item.text.length > 1000);
    assert.ok(Buffer.byteLength(item.text, 'utf8') < 10 * 1024 * 1024);
    assert.ok(!/<script[^>]+src=/i.test(item.text));
    assert.ok(!/<link[^>]+rel=["']stylesheet["']/i.test(item.text));
    const stepperCloseIdx = item.text.indexOf('id="btn-redo"');
    const restoreBtnIdx = item.text.indexOf('id="btn-restore-version"');
    const clearBtnIdx = item.text.indexOf('id="btn-clear-diff"');
    const toggleDiffIdx = item.text.indexOf('id="btn-toggle-diff"');
    assert.ok(stepperCloseIdx !== -1 && restoreBtnIdx !== -1 && clearBtnIdx !== -1 && toggleDiffIdx !== -1);
    assert.ok(stepperCloseIdx < restoreBtnIdx && restoreBtnIdx < clearBtnIdx && clearBtnIdx < toggleDiffIdx);
    assert.match(item.text, /<button[^>]*id="btn-restore-version"[^>]*\bhidden\b[^>]*>Wiederherstellen<\/button>/);
    assert.match(item.text, /<div[^>]*id="restore-overlay"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="btn-restore-confirm"[^>]*>Ja, wiederherstellen<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-clear-diff"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="btn-clear-focus"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="stat-focus"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="btn-load-file"[^>]*>Laden<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-save-file"[^>]*>Speichern<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-save-as"[^>]*>Speichern unter<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-drive-toggle"[^>]*>Drive<\/button>/);
    assert.match(item.text, /<div[^>]*id="drive-bar"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="btn-help-toggle"[^>]*>\? Hilfe<\/button>/);
    assert.match(item.text, /<div[^>]*id="help-overlay"[^>]*\bhidden\b/);
    assert.match(item.text, /<input[^>]*id="file-input-html"[^>]*type="file"[^>]*accept="[^"]*\.md[^"]*"/);
    assert.match(item.text, /id="drop-overlay"[^>]*>HTML- oder Markdown-Datei hier ablegen zum Laden</);
    assert.match(item.text, /<aside[^>]*id="focus-ruler"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="btn-search-toggle"[^>]*>Suchen<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-toc-toggle"[^>]*>Inhalt<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-toggle-all-collapsibles"[^>]*\bhidden\b[^>]*>▾ Alles aufklappen<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-rebirth"[^>]*>✦ Rebirth<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-split-toggle"[^>]*\bhidden\b[^>]*>◫ Splitscreen<\/button>/);
    assert.match(item.text, /<section[^>]*id="split-ref-pane"[^>]*\bhidden\b/);
    assert.match(item.text, /<div[^>]*id="evolution-bar"[^>]*\bhidden\b/);
    assert.match(item.text, /<div[^>]*id="topology-bar"[^>]*>/);
    assert.match(item.text, /<input[^>]*id="topo-slider"[^>]*type="range"/);
    assert.match(item.text, /<button[^>]*id="btn-view-network"[^>]*>/);
    assert.match(item.text, /<button[^>]*id="btn-rebirth-refill"[^>]*\bhidden\b/);
    assert.match(item.text, /<section[^>]*id="network-view"[^>]*\bhidden\b/);
    assert.match(item.text, /<div[^>]*id="inline-edit-bar"[^>]*\bhidden\b/);
    assert.match(item.text, /<nav[^>]*id="toc-sidebar"[^>]*\bhidden\b/);
    assert.match(item.text, /<div[^>]*id="toc-resizer"[^>]*\bhidden\b/);
    assert.match(item.text, /<div[^>]*id="search-bar"[^>]*\bhidden\b/);
    assert.match(item.text, /<button[^>]*id="btn-replace-all"[^>]*>Alle ersetzen<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-toggle-diff"[^>]*>Diff: Verlauf<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-font-dec"[^>]*>A−<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-font-reset"[^>]*>100%<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-font-inc"[^>]*>A\+<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-col-dec"[^>]*>Sp\. −<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-col-mode"[^>]*>Auto<\/button>/);
    assert.match(item.text, /<button[^>]*id="btn-col-inc"[^>]*>Sp\. \+<\/button>/);
    assert.match(item.text, /<div[^>]*id="column-handles"[^>]*>/);
    assert.ok(!item.text.includes('>Diff: An<'));

    // Call canvas_action with {} (manual launch contract)
    const opened = await client.callTool({ name: 'canvas_action', arguments: {} });
    assert.equal(opened.isError, undefined);
    assert.equal(opened.structuredContent.docVersion, 1);
    assert.ok(opened.structuredContent.bodyHtml.includes('data-node-id="p-1"'));

    // Focus & highlight nodes without mutating docVersion or history
    const focused = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'focus_nodes',
        nodeIds: ['h1-1', 'p-1'],
        quotes: ['Live HTML'],
        reason: 'Antwort-Bezug Test',
      },
    });
    assert.equal(focused.isError, undefined);
    assert.equal(focused.structuredContent.focusOnly, true);
    assert.equal(focused.structuredContent.docVersion, 1);
    assert.equal(focused.structuredContent.historyTotal, 0);
    assert.deepEqual(focused.structuredContent.referenceFocus.nodeIds, ['h1-1', 'p-1']);
    assert.deepEqual(focused.structuredContent.referenceFocus.quotes, ['Live HTML']);
    assert.equal(focused.structuredContent.referenceFocus.label, 'Antwort-Bezug Test');
    assert.equal(focused.structuredContent.referenceFocus.seq, 1);

    // Polling endpoint exposes latest referenceFocus
    const verAfterFocus = await client.callTool({
      name: 'app_check_version',
      arguments: {},
    });
    assert.equal(verAfterFocus.structuredContent.docVersion, 1);
    assert.equal(verAfterFocus.structuredContent.referenceFocus.seq, 1);
    assert.deepEqual(verAfterFocus.structuredContent.referenceFocus.nodeIds, ['h1-1', 'p-1']);

    // Multi-group color-coded focus areas (up to 10 numbered groups)
    const multiFocused = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'focus_nodes',
        groups: [
          { number: 1, label: 'Titel', nodeIds: ['h1-1'], quotes: ['Live HTML'] },
          { number: 2, label: 'Einleitung', nodeIds: ['p-1'] },
          { number: 5, label: 'Liste', nodeIds: ['li-1', 'li-2'] },
        ],
        reason: 'Mehrere Textaspekte',
      },
    });
    assert.equal(multiFocused.isError, undefined);
    assert.equal(multiFocused.structuredContent.focusOnly, true);
    assert.equal(multiFocused.structuredContent.referenceFocus.seq, 2);
    assert.deepEqual(multiFocused.structuredContent.referenceFocus.nodeIds, ['h1-1', 'p-1', 'li-1', 'li-2']);
    assert.equal(multiFocused.structuredContent.referenceFocus.groups.length, 3);
    assert.equal(multiFocused.structuredContent.referenceFocus.groups[0].index, 1);
    assert.equal(multiFocused.structuredContent.referenceFocus.groups[0].label, 'Titel');
    assert.equal(multiFocused.structuredContent.referenceFocus.groups[2].index, 5);
    assert.deepEqual(multiFocused.structuredContent.referenceFocus.groups[2].nodeIds, ['li-1', 'li-2']);

    // Clear focus via UI command
    const clearedFocus = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'clear_focus' },
    });
    assert.equal(clearedFocus.structuredContent.focusOnly, true);
    assert.equal(clearedFocus.structuredContent.referenceFocus.seq, 3);
    assert.deepEqual(clearedFocus.structuredContent.referenceFocus.nodeIds, []);

    // Replace node p-1
    const patched = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'replace_node',
        nodeId: 'p-1',
        html: '<p>Per MCP-Test gekürzt und aktualisiert.</p>',
        reason: 'Test-Patch',
      },
    });
    assert.equal(patched.structuredContent.docVersion, 2);
    assert.equal(patched.structuredContent.historyIndex, 1);
    assert.equal(patched.structuredContent.historyTotal, 1);
    assert.equal(patched.structuredContent.maxHistory, 100);
    assert.equal(patched.structuredContent.diff.focusNodeId, 'p-1');
    assert.ok(patched.structuredContent.diff.modifiedNodes.length === 1);
    assert.deepEqual(patched.structuredContent.highlightIds, ['p-1']);
    assert.ok(patched.structuredContent.bodyHtml.includes('Per MCP-Test gekürzt und aktualisiert.'));

    // Batch delete multiple nodes via nodeIds in one undoable step
    const batchDeleted = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'delete_node',
        nodeIds: ['li-1', 'li-2'],
        reason: 'Batch-Löschung',
      },
    });
    assert.equal(batchDeleted.structuredContent.docVersion, 3);
    assert.equal(batchDeleted.structuredContent.historyIndex, 2);
    assert.equal(batchDeleted.structuredContent.diff.removedNodes.length, 2);
    assert.equal(batchDeleted.structuredContent.diff.focusNodeId, '__ghost__li-1');

    // Read node via canvas_read
    const readNode = await client.callTool({
      name: 'canvas_read',
      arguments: { mode: 'node', nodeId: 'p-1' },
    });
    assert.equal(readNode.structuredContent.nodes[0].text, 'Per MCP-Test gekürzt und aktualisiert.');

    // Update attention pointers via app_update_attention
    const attRes = await client.callTool({
      name: 'app_update_attention',
      arguments: {
        visibleNodeIds: ['h1-1', 'p-1'],
        hoveredNodeId: 'p-1',
        selectedNodeIds: ['p-1'],
        scrollPercent: 10,
      },
    });
    assert.equal(attRes.structuredContent.ok, true);
    assert.ok(fs.existsSync(path.join(dataDir, 'attention_state.json')));

    // Undo batch delete via app_ui_command
    const undone = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'undo' },
    });
    assert.equal(undone.structuredContent.docVersion, 4);
    assert.equal(undone.structuredContent.historyIndex, 1);
    assert.equal(undone.structuredContent.historyTotal, 2);
    assert.equal(undone.structuredContent.canRedo, true);
    assert.deepEqual(undone.structuredContent.diff.addedIds, ['li-1', 'li-2']);
    assert.equal(undone.structuredContent.diff.focusNodeId, 'li-1');

    // Restore older state as new intermediate version via app_ui_command (keeps previous version in history)
    const restoredVersion = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'restore_version' },
    });
    assert.equal(restoredVersion.isError, undefined);
    assert.equal(restoredVersion.structuredContent.docVersion, 5);
    assert.equal(restoredVersion.structuredContent.canRedo, false);
    assert.equal(restoredVersion.structuredContent.canUndo, true);
    assert.equal(restoredVersion.structuredContent.historyIndex, 3);
    assert.equal(restoredVersion.structuredContent.historyTotal, 3);
    assert.ok(restoredVersion.structuredContent.bodyHtml.includes('data-node-id="li-1"'));

    // Stepping back once returns to the previous version where li-1/li-2 were deleted
    const backToPrevHead = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'undo' },
    });
    assert.equal(backToPrevHead.structuredContent.historyIndex, 2);
    assert.equal(backToPrevHead.structuredContent.historyTotal, 3);
    assert.ok(!backToPrevHead.structuredContent.bodyHtml.includes('data-node-id="li-1"'));

    // Load HTML via app_ui_command, export clean HTML preserving shell, and save/reload on disk
    const loadedUi = await client.callTool({
      name: 'app_ui_command',
      arguments: {
        command: 'load_html',
        html: '<!DOCTYPE html><html><head><title>Disk Test</title><style>.x{color:red}</style></head><body><h1>Hallo Disk</h1><p>Testabsatz.</p></body></html>',
        title: 'Disk Test',
      },
    });
    assert.equal(loadedUi.isError, undefined);
    assert.equal(loadedUi.structuredContent.title, 'Disk Test');
    assert.ok(loadedUi.structuredContent.bodyHtml.includes('data-node-id="h1-1"'));

    const exported = await client.callTool({
      name: 'app_ui_command',
      arguments: {
        command: 'export_html',
        shellHtml: '<!DOCTYPE html><html><head><title>Disk Test</title><style>.x{color:red}</style></head><body>old</body></html>',
      },
    });
    assert.equal(exported.isError, undefined);
    assert.equal(exported.structuredContent.suggestedFileName, 'disk-test.html');
    assert.ok(exported.structuredContent.exportedHtml.includes('<style>.x{color:red}</style>'));
    assert.ok(exported.structuredContent.exportedHtml.includes('Hallo Disk'));
    assert.ok(!exported.structuredContent.exportedHtml.includes('data-node-id='));

    const diskPath = path.join(dataDir, 'saved-output.html');
    const savedDisk = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'save_file', filePath: diskPath },
    });
    assert.equal(savedDisk.isError, undefined);
    assert.ok(fs.existsSync(diskPath));
    const diskRaw = fs.readFileSync(diskPath, 'utf8');
    assert.ok(diskRaw.includes('Hallo Disk'));
    assert.ok(!diskRaw.includes('data-node-id='));

    const loadedDisk = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'load_file', filePath: diskPath },
    });
    assert.equal(loadedDisk.isError, undefined);
    assert.equal(loadedDisk.structuredContent.sourceFile, diskPath);
    assert.ok(loadedDisk.structuredContent.bodyHtml.includes('Hallo Disk'));

    // Load Markdown file via canvas_action load_file
    const mdPath = path.join(dataDir, 'import.md');
    fs.writeFileSync(mdPath, '# Markdown Titel\n\nAbsatz aus **Markdown**.\n\n- [ ] Offener Punkt\n', 'utf8');
    const loadedMd = await client.callTool({
      name: 'canvas_action',
      arguments: { action: 'load_file', filePath: mdPath },
    });
    assert.equal(loadedMd.isError, undefined);
    assert.equal(loadedMd.structuredContent.title, 'Markdown Titel');
    assert.equal(loadedMd.structuredContent.sourceFile, null);
    assert.ok(loadedMd.structuredContent.bodyHtml.includes('<strong>Markdown</strong>'));
    assert.ok(loadedMd.structuredContent.bodyHtml.includes('☐'));

    // Keyword search & replace: single occurrence via app_ui_command, then replaceAll via canvas_action
    await client.callTool({
      name: 'app_ui_command',
      arguments: {
        command: 'load_html',
        html: '<p>Alpha Beta alpha Alphabet.</p><p>Noch ein alpha hier.</p>',
        title: 'Search Replace Test',
      },
    });
    const replacedOne = await client.callTool({
      name: 'app_ui_command',
      arguments: {
        command: 'replace_text',
        query: 'alpha',
        replacement: 'OMEGA',
        matchCase: false,
        wholeWord: true,
        replaceAll: false,
        occurrenceIndex: 1,
      },
    });
    assert.equal(replacedOne.isError, undefined);
    assert.ok(replacedOne.structuredContent.bodyHtml.includes('Alpha Beta OMEGA Alphabet.'));
    assert.ok(replacedOne.structuredContent.bodyHtml.includes('Noch ein alpha hier.'));

    const replacedAll = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'replace_text',
        query: 'alpha',
        replacement: 'GAMMA',
        matchCase: false,
        wholeWord: true,
        replaceAll: true,
      },
    });
    assert.equal(replacedAll.isError, undefined);
    assert.ok(replacedAll.structuredContent.bodyHtml.includes('GAMMA Beta OMEGA Alphabet.'));
    assert.ok(replacedAll.structuredContent.bodyHtml.includes('Noch ein GAMMA hier.'));

    // Google Drive metadata linking & clean staging export
    const driveLinked = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'set_drive_meta',
        driveFileId: '1AbCdEfGhIjKlMnOp',
        driveFileName: 'konzept.html',
      },
    });
    assert.equal(driveLinked.isError, undefined);
    assert.equal(driveLinked.structuredContent.driveFileId, '1AbCdEfGhIjKlMnOp');
    assert.equal(driveLinked.structuredContent.driveFileName, 'konzept.html');

    const driveStaged = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'stage_drive_export' },
    });
    assert.equal(driveStaged.isError, undefined);
    assert.equal(driveStaged.structuredContent.driveFileId, '1AbCdEfGhIjKlMnOp');
    assert.equal(driveStaged.structuredContent.suggestedFileName, 'konzept.html');
    assert.ok(fs.existsSync(driveStaged.structuredContent.stagedPath));
    const stagedRaw = fs.readFileSync(driveStaged.structuredContent.stagedPath, 'utf8');
    assert.ok(stagedRaw.includes('GAMMA Beta OMEGA Alphabet.'));
    assert.ok(!stagedRaw.includes('data-node-id='));

    // Evolution Rebirth via canvas_action + predecessor read + splitscreen doc fetch + switch
    const rebirthRes = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'rebirth_document',
        title: 'Neues Konzept Gen 2',
        reason: 'Neu kristallisiert rund um Kernerkenntnisse',
      },
    });
    assert.equal(rebirthRes.isError, undefined);
    assert.equal(rebirthRes.structuredContent.generation, 2);
    assert.equal(rebirthRes.structuredContent.parentId, 'gen-1');
    assert.equal(rebirthRes.structuredContent.autoOpenSplit, true);
    assert.equal(rebirthRes.structuredContent.chain.generations.length, 2);
    assert.ok(!rebirthRes.structuredContent.bodyHtml.includes('GAMMA Beta OMEGA'));

    const predRead = await client.callTool({
      name: 'canvas_read',
      arguments: { mode: 'search', target: 'predecessor', query: 'GAMMA' },
    });
    assert.equal(predRead.isError, undefined);
    assert.equal(predRead.structuredContent.generation, 1);
    assert.ok(predRead.structuredContent.nodes.length >= 1);

    const splitDoc = await client.callTool({
      name: 'app_ui_command',
      arguments: { command: 'get_generation_doc', generationId: 'gen-1' },
    });
    assert.equal(splitDoc.isError, undefined);
    assert.equal(splitDoc.structuredContent.generation, 1);
    assert.ok(splitDoc.structuredContent.bodyHtml.includes('GAMMA Beta OMEGA'));

    const switchedBack = await client.callTool({
      name: 'canvas_action',
      arguments: { action: 'switch_generation', generation: 1 },
    });
    assert.equal(switchedBack.isError, undefined);
    assert.equal(switchedBack.structuredContent.generation, 1);
    assert.ok(switchedBack.structuredContent.bodyHtml.includes('GAMMA Beta OMEGA'));

    // Inline Word-style edit via app_ui_command save_inline_edit preserves title & creates undoable step
    const inlineEdited = await client.callTool({
      name: 'app_ui_command',
      arguments: {
        command: 'save_inline_edit',
        html: '<p data-node-id="p-1">Direkt per Doppelklick bearbeitet.</p><p data-node-id="p-2">Noch ein GAMMA hier.</p>',
      },
    });
    assert.equal(inlineEdited.isError, undefined);
    assert.ok(inlineEdited.structuredContent.bodyHtml.includes('Direkt per Doppelklick bearbeitet.'));
    assert.equal(inlineEdited.structuredContent.canUndo, true);

    // Topological statement network & topPercent read via MCP
    const topoSet = await client.callTool({
      name: 'canvas_action',
      arguments: {
        action: 'set_topology',
        openNetworkView: true,
        topology: {
          rebirthPhase: 'refill',
          summary: 'MCP Topologie Test',
          statements: [
            { id: 's-1', text: 'Höchste Kernaussage.', weight: 95, category: 'Kern', sourceNodeIds: ['p-1'], origin: 'user' },
            { id: 's-2', text: 'Zweite tragende Aussage.', weight: 70, category: 'Pfeiler', sourceNodeIds: ['p-2'], origin: 'ai-refill' },
          ],
          edges: [{ from: 's-1', to: 's-2', relation: 'ermöglicht' }],
        },
      },
    });
    assert.equal(topoSet.isError, undefined);
    assert.equal(topoSet.structuredContent.autoOpenNetwork, true);
    assert.equal(topoSet.structuredContent.topology.statements.length, 2);
    assert.equal(topoSet.structuredContent.topology.rebirthPhase, 'refill');
    assert.ok(topoSet.structuredContent.bodyHtml.includes('data-topo-weight="95"'));

    const topoRead = await client.callTool({
      name: 'canvas_read',
      arguments: { mode: 'topology', topPercent: 50 },
    });
    assert.equal(topoRead.isError, undefined);
    assert.equal(topoRead.structuredContent.topology.statements.length, 1);
    assert.equal(topoRead.structuredContent.topology.statements[0].id, 's-1');

    const phaseDone = await client.callTool({
      name: 'canvas_action',
      arguments: { action: 'set_rebirth_phase', rebirthPhase: 'complete' },
    });
    assert.equal(phaseDone.isError, undefined);
    assert.equal(phaseDone.structuredContent.topology.rebirthPhase, 'complete');
  } finally {
    await client.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
