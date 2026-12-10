import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { DomStore } = require('../server/dist/server.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('DomStore initializes demo document, sanitizes XSS, and persists mutations + undo/redo', () => {
  const dir = makeTempDir('lhc-dom-');
  try {
    const store = new DomStore(dir);
    const initial = store.getState();
    assert.equal(initial.docVersion, 1);
    assert.ok(initial.outline.length >= 8);
    assert.ok(initial.nodesById['h1-1']);
    assert.ok(initial.nodesById['p-1']);
    assert.equal(initial.canUndo, false);

    // Load HTML with XSS vectors and check sanitization
    const loaded = store.loadHtml(
      `<h1>Titel</h1>
       <p onclick="alert(1)">Erster <a href="javascript:evil()">Böser Link</a> und <a href="https://example.com">Guter Link</a>.</p>
       <script>window.pwned = true;</script>
       <iframe src="https://evil.example"></iframe>
       <p>Zweiter Absatz.</p>`,
      'Testseite',
    );
    assert.equal(loaded.state.docVersion, 2);
    assert.equal(loaded.state.canUndo, true);
    assert.ok(!loaded.state.bodyHtml.includes('<script'));
    assert.ok(!loaded.state.bodyHtml.includes('<iframe'));
    assert.ok(!loaded.state.bodyHtml.includes('onclick'));
    assert.ok(!loaded.state.bodyHtml.includes('javascript:'));
    assert.ok(loaded.state.bodyHtml.includes('https://example.com'));

    // Replace node with same tag preserves node ID
    const patched = store.replaceNode('p-1', '<p>Bereinigter Absatz Eins.</p>', 'Kürzer gefasst');
    assert.deepEqual(patched.affectedIds, ['p-1']);
    assert.equal(patched.state.nodesById['p-1'].text, 'Bereinigter Absatz Eins.');

    // Insert after creates new unique ID
    const inserted = store.insertRelative('p-1', 'after', '<p>Eingeschobener Hinweis.</p>');
    assert.equal(inserted.affectedIds.length, 1);
    const insertedId = inserted.affectedIds[0];
    assert.notEqual(insertedId, 'p-1');
    assert.notEqual(insertedId, 'p-2');
    assert.ok(inserted.state.nodesById[insertedId]);

    // Insert before & delete
    const before = store.insertRelative('p-2', 'before', '<blockquote>Zitat</blockquote>');
    assert.equal(before.affectedIds.length, 1);
    const quoteId = before.affectedIds[0];
    const deleted = store.deleteNode(quoteId);
    assert.equal(deleted.state.nodesById[quoteId], undefined);

    // Undo and Redo
    const undone = store.undo();
    assert.ok(undone.state.nodesById[quoteId]);
    assert.equal(undone.state.canRedo, true);

    const redone = store.redo();
    assert.equal(redone.state.nodesById[quoteId], undefined);

    // Disk reload preserves exact state and history
    const reloaded = new DomStore(dir);
    assert.equal(reloaded.getState().docVersion, redone.state.docVersion);
    assert.equal(reloaded.getState().nodesById['p-1'].text, 'Bereinigter Absatz Eins.');
    assert.equal(reloaded.getState().canUndo, true);

    // Read API modes
    const outline = reloaded.read({ mode: 'outline' });
    assert.ok(outline.outline.length >= 3);
    const single = reloaded.read({ mode: 'node', nodeId: 'p-1' });
    assert.equal(single.nodes.length, 1);
    const search = reloaded.read({ mode: 'search', query: 'Hinweis' });
    assert.equal(search.nodes.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DomStore loadFile and saveFile strip internal data-node-id attributes on disk', () => {
  const dir = makeTempDir('lhc-file-');
  try {
    const htmlPath = path.join(dir, 'sample.html');
    fs.writeFileSync(
      htmlPath,
      '<!DOCTYPE html><html><head><title>Lokal</title></head><body><h1>Hallo Welt</h1><p>Alter Text.</p></body></html>',
      'utf8',
    );

    const store = new DomStore(path.join(dir, 'data'));
    const loaded = store.loadFile(htmlPath);
    assert.equal(loaded.state.title, 'Lokal');
    assert.equal(loaded.state.sourceFile, htmlPath);
    assert.ok(loaded.state.nodesById['p-1']);

    store.replaceNode('p-1', '<p>Neuer überarbeiteter Text.</p>');
    const saved = store.saveFile();
    assert.equal(saved.filePath, htmlPath);

    const written = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(written.includes('Neuer überarbeiteter Text.'));
    assert.ok(!written.includes('data-node-id'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DomStore supports 100-step undo/redo timeline and accurate word/structural transition diffs', () => {
  const dir = makeTempDir('lhc-hist100-');
  try {
    const store = new DomStore(dir);

    // Perform 105 sequential edits on p-1; history caps at 100 undo steps.
    for (let i = 1; i <= 105; i += 1) {
      const res = store.replaceNode('p-1', `<p>Revision Schritt Nummer ${i} mit Details.</p>`);
      assert.equal(res.diff.direction, 'edit');
      assert.equal(res.diff.focusNodeId, 'p-1');
      assert.equal(res.diff.modifiedNodes[0].id, 'p-1');
    }

    assert.equal(store.getState().historyIndex, 100);
    assert.equal(store.getState().historyTotal, 100);

    // Step backward all 100 times
    for (let back = 1; back <= 100; back += 1) {
      const undoRes = store.undo();
      assert.equal(undoRes.diff.direction, 'undo');
      assert.equal(undoRes.diff.focusNodeId, 'p-1');
      assert.equal(undoRes.state.historyIndex, 100 - back);
      assert.equal(undoRes.state.historyTotal, 100);
      assert.ok(undoRes.diff.modifiedNodes[0].segments.some((s) => s.type === 'del'));
      assert.ok(undoRes.diff.modifiedNodes[0].segments.some((s) => s.type === 'add'));
    }
    assert.equal(store.getState().canUndo, false);
    assert.equal(store.getState().nodesById['p-1'].text, 'Revision Schritt Nummer 5 mit Details.');

    // Step forward all 100 times
    for (let fwd = 1; fwd <= 100; fwd += 1) {
      const redoRes = store.redo();
      assert.equal(redoRes.diff.direction, 'redo');
      assert.equal(redoRes.diff.focusNodeId, 'p-1');
      assert.equal(redoRes.state.historyIndex, fwd);
    }
    assert.equal(store.getState().canRedo, false);
    assert.equal(store.getState().nodesById['p-1'].text, 'Revision Schritt Nummer 105 mit Details.');

    // Batch delete multiple list items in one step and check ghost placement + undo restore
    const delRes = store.deleteNodes(['li-1', 'li-2']);
    assert.equal(delRes.diff.removedNodes.length, 2);
    assert.equal(delRes.diff.focusNodeId, '__ghost__li-1');
    assert.equal(delRes.diff.removedNodes[0].parentId, 'ul-1');
    assert.equal(delRes.diff.removedNodes[0].beforeSiblingId, 'li-3');

    const restoreRes = store.undo();
    assert.deepEqual(restoreRes.diff.addedIds, ['li-1', 'li-2']);
    assert.equal(restoreRes.diff.focusNodeId, 'li-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DomStore restoreCurrentVersion promotes old state as new head while preserving previous version in history', () => {
  const dir = makeTempDir('lhc-restore-');
  try {
    const store = new DomStore(dir);
    store.loadHtml('<h1>Titel</h1><p>Version 0</p>', 'Restore Test');
    store.replaceNode('p-1', '<p>Version 1</p>');
    store.replaceNode('p-1', '<p>Version 2</p>');
    store.replaceNode('p-1', '<p>Version 3</p>');

    // No-op when already on latest version
    const noop = store.restoreCurrentVersion();
    assert.equal(noop.diff, null);
    assert.equal(noop.state.nodesById['p-1'].text, 'Version 3');
    assert.equal(noop.state.canRedo, false);

    // Step back twice: V3 -> V2 -> V1
    store.undo();
    const atV1 = store.undo();
    assert.equal(atV1.state.nodesById['p-1'].text, 'Version 1');
    assert.equal(atV1.state.canRedo, true);
    const totalBefore = atV1.state.historyTotal;

    // Restore V1 as new head version at the end of the queue with no leftover diff/highlights
    const restored = store.restoreCurrentVersion();
    assert.equal(restored.state.nodesById['p-1'].text, 'Version 1');
    assert.equal(restored.state.canRedo, false);
    assert.equal(restored.state.canUndo, true);
    assert.equal(restored.state.historyIndex, totalBefore + 1);
    assert.equal(restored.state.historyTotal, totalBefore + 1);
    assert.equal(restored.diff, null);
    assert.deepEqual(restored.affectedIds, []);

    // Immediately stepping back returns to the previous latest version (V3), then V2, V1, V0
    const backToV3 = store.undo();
    assert.equal(backToV3.state.nodesById['p-1'].text, 'Version 3');
    const backToV2 = store.undo();
    assert.equal(backToV2.state.nodesById['p-1'].text, 'Version 2');
    const backToV1 = store.undo();
    assert.equal(backToV1.state.nodesById['p-1'].text, 'Version 1');
    const backToV0 = store.undo();
    assert.equal(backToV0.state.nodesById['p-1'].text, 'Version 0');

    // Disk reload preserves the restored head and full undo stack
    const reloaded = new DomStore(dir);
    assert.equal(reloaded.getState().nodesById['p-1'].text, 'Version 0');
    assert.equal(reloaded.getState().canRedo, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DomStore loadFile imports Markdown (.md) with frontmatter, GFM tables, task lists, and XSS sanitization without binding .md as HTML sourceFile', () => {
  const dir = makeTempDir('lhc-md-');
  try {
    const mdPath = path.join(dir, 'notizen.md');
    fs.writeFileSync(
      mdPath,
      [
        '---',
        'title: "Konzept Entwurf"',
        'author: Felix',
        '---',
        '',
        '# Überschrift Eins',
        '',
        'Ein Absatz mit **Fett**, `Code` und <script>alert(1)</script>.',
        '',
        '| Spalte A | Spalte B |',
        '| --- | --- |',
        '| Wert 1 | Wert 2 |',
        '',
        '- [x] Erledigter Punkt',
        '- [ ] Offener Punkt',
        '',
        '> Wichtiges Zitat',
      ].join('\n'),
      'utf8',
    );

    const store = new DomStore(path.join(dir, 'data'));
    const loaded = store.loadFile(mdPath);
    assert.equal(loaded.state.title, 'Konzept Entwurf');
    // Must not bind sourceFile to .md so Ctrl+S doesn't overwrite Markdown with HTML.
    assert.equal(loaded.state.sourceFile, null);
    assert.ok(loaded.state.bodyHtml.includes('<h1 data-node-id="h1-1">Überschrift Eins</h1>'));
    assert.ok(loaded.state.bodyHtml.includes('<strong>Fett</strong>'));
    assert.ok(loaded.state.bodyHtml.includes('<table data-node-id="table-1">'));
    assert.ok(loaded.state.bodyHtml.includes('☑'));
    assert.ok(loaded.state.bodyHtml.includes('☐'));
    assert.ok(loaded.state.bodyHtml.includes('<blockquote data-node-id="blockquote-1">'));
    assert.ok(!loaded.state.bodyHtml.includes('<script'));
    assert.ok(!loaded.state.bodyHtml.includes('author: Felix'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DomStore supports evolutionary Rebirth chain, generation switching, predecessor reads, and persistence', () => {
  const dir = makeTempDir('lhc-evolution-');
  try {
    const store = new DomStore(dir);
    store.loadHtml('<h1>Konzept V1</h1><p>Spezifische Kennzahl: 520 EUR DB pro Monat.</p>', 'Mein Konzept');
    assert.equal(store.getChain().generations.length, 1);
    assert.equal(store.getChain().activeId, 'gen-1');

    // Initiate Rebirth -> creates Gen 2 cleanly from zero linked to gen-1
    const rebirth = store.rebirthDocument({ goal: 'Fokus auf B2B-Track B' });
    assert.equal(rebirth.state.generation, 2);
    assert.equal(rebirth.state.generationId, 'gen-2');
    assert.equal(rebirth.state.parentId, 'gen-1');
    assert.ok(rebirth.state.bodyHtml.includes('Fokus auf B2B-Track B'));
    // Must not blindly copy Gen 1 body text
    assert.ok(!rebirth.state.bodyHtml.includes('520 EUR DB pro Monat'));
    assert.equal(store.getChain().generations.length, 2);
    assert.equal(store.getChain().activeId, 'gen-2');

    // Read predecessor from Gen 2
    const predSearch = store.read({ mode: 'search', target: 'predecessor', query: '520 EUR' });
    assert.equal(predSearch.generation, 1);
    assert.equal(predSearch.nodes.length, 1);
    assert.ok(predSearch.nodes[0].text.includes('520 EUR DB'));

    // Edit Gen 2 independently
    store.replaceNode('p-2', '<p>Neu kristallisierter Kern für Gen 2.</p>');

    // Switch back to Gen 1 and verify Gen 1 is intact
    const backToGen1 = store.switchGeneration(1);
    assert.equal(backToGen1.state.generation, 1);
    assert.ok(backToGen1.state.bodyHtml.includes('520 EUR DB pro Monat'));

    // Switch back to Gen 2 and verify Gen 2 edits survived
    const backToGen2 = store.switchGeneration('gen-2');
    assert.equal(backToGen2.state.generation, 2);
    assert.ok(backToGen2.state.bodyHtml.includes('Neu kristallisierter Kern für Gen 2.'));

    // Fresh DomStore instance reloads full evolution chain from disk
    const reloaded = new DomStore(dir);
    const chain = reloaded.getChain();
    assert.equal(chain.generations.length, 2);
    assert.equal(chain.activeId, 'gen-2');
    const predState = reloaded.getPredecessorState();
    assert.ok(predState && predState.bodyHtml.includes('520 EUR DB pro Monat'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DomStore supports topological rebirth phases, weighted statement network, DOM weight injection, and topPercent filtering', () => {
  const dir = makeTempDir('lhc-topo-');
  try {
    const store = new DomStore(dir);
    store.loadHtml(
      '<h1>Strategie</h1><p>Kernwertschöpfung an der Spitze.</p><p>Interaktiver Dialog und Vibe Coding.</p><p>Optionale Details am Rand.</p>',
      'Topologie Test',
    );

    const rebirth = store.rebirthDocument({ goal: 'Topologie-Test' });
    assert.equal(rebirth.state.topology.rebirthPhase, 'crystallize');

    const refill = store.setRebirthPhase('refill');
    assert.equal(refill.state.topology.rebirthPhase, 'refill');

    const topoRes = store.setTopology({
      rebirthPhase: 'complete',
      summary: 'Verdichtete Kernlogik',
      statements: [
        { id: 's-low', text: 'Kontext-Detail am Rand.', weight: 30, category: 'Kontext', sourceNodeIds: ['p-2'], origin: 'ai-refill' },
        { id: 's-core', text: 'KI startet top-down beim CEO.', weight: 98, category: 'Kern', sourceNodeIds: ['h1-1', 'p-1'], origin: 'user' },
        { id: 's-mid', text: 'Vibe Coding erzeugt Module im Dialog.', weight: 76, category: 'Mechanik', sourceNodeIds: ['p-2'], origin: 'user' },
        { id: 's-extra', text: 'CTO hält die volle Governance.', weight: 62, category: 'Governance', sourceNodeIds: ['li-1'], origin: 'extracted' },
      ],
      edges: [
        { from: 's-core', to: 's-mid', relation: 'treibt an' },
        { from: 's-mid', to: 's-extra', relation: 'gesichert durch' },
        { from: 's-mid', to: 's-low', relation: 'ergänzt' },
        { from: 's-core', to: 'missing-id', relation: 'ungültig' },
      ],
    });

    assert.equal(topoRes.state.topology.rebirthPhase, 'complete');
    assert.equal(topoRes.state.topology.statements.length, 4);
    // Sorted descending by weight with 1-based rank
    assert.equal(topoRes.state.topology.statements[0].id, 's-core');
    assert.equal(topoRes.state.topology.statements[0].rank, 1);
    assert.equal(topoRes.state.topology.statements[3].id, 's-low');
    assert.equal(topoRes.state.topology.statements[3].rank, 4);
    // Invalid edge dropped
    assert.equal(topoRes.state.topology.edges.length, 3);
    // Highest sourceNodeIds weight written onto DOM blocks
    assert.ok(topoRes.state.bodyHtml.includes('data-topo-weight="98"'));
    assert.ok(topoRes.state.bodyHtml.includes('data-topo-weight="76"'));

    // topPercent=25 keeps top 1 of 4 statements (with 0 edges between kept)
    const top25 = store.read({ mode: 'topology', topPercent: 25 });
    assert.equal(top25.topology.statements.length, 1);
    assert.equal(top25.topology.statements[0].id, 's-core');
    assert.equal(top25.topology.edges.length, 0);

    // topPercent=50 keeps top 2 of 4 statements and the connecting edge between them
    const top50 = store.read({ mode: 'topology', topPercent: 50 });
    assert.equal(top50.topology.statements.length, 2);
    assert.equal(top50.topology.edges.length, 1);
    assert.equal(top50.topology.edges[0].relation, 'treibt an');

    // Persistence across fresh DomStore reload
    const reloaded = new DomStore(dir);
    assert.equal(reloaded.getState().topology.statements.length, 4);
    assert.equal(reloaded.getState().topology.rebirthPhase, 'complete');
    assert.ok(reloaded.getState().bodyHtml.includes('data-topo-weight="98"'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
