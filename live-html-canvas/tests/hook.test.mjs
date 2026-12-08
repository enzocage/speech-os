import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const hookScript = path.resolve(__dirname, '..', 'hooks', 'inject_attention.mjs');
const stopHookScript = path.resolve(__dirname, '..', 'hooks', 'clear_busy.mjs');
const require = createRequire(import.meta.url);
const { DomStore, AttentionStore } = require('../server/dist/server.cjs');

function runScript(scriptPath, stdinPayload, envOverrides = {}) {
  const out = execFileSync(process.execPath, [scriptPath], {
    input: JSON.stringify(stdinPayload),
    env: { ...process.env, ...envOverrides },
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

function runHook(stdinPayload, envOverrides = {}) {
  return runScript(hookScript, stdinPayload, envOverrides);
}

test('PreInvocation hook enforces invocationNum == 0, fail-open, delta deduplication, and pure-pointer mode', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lhc-hook-'));
  const dataDir = path.join(tmp, 'data');
  const artifactDir = path.join(tmp, 'artifacts');

  try {
    // 1. Missing attention_state.json -> fail-open {}
    const emptyRes = runHook(
      { invocationNum: 0, conversationId: 'conv-1', artifactDirectoryPath: artifactDir },
      { PLUGIN_DATA: dataDir },
    );
    assert.deepEqual(emptyRes, {});

    // Populate DomStore & AttentionStore
    const dom = new DomStore(dataDir);
    const doc = dom.getState();
    const att = new AttentionStore(dataDir, doc.docVersion);

    const p3Text = doc.nodesById['p-3'].rawText;
    const start = p3Text.indexOf('ID-Pointer');
    assert.ok(start >= 0, 'Expected ID-Pointer in demo p-3');
    const end = start + 'ID-Pointer'.length;

    att.update({
      docVersion: doc.docVersion,
      scrollPercent: 38,
      activeHeadingId: 'h2-1',
      visibleNodeIds: ['h2-1', 'p-2', 'p-3'],
      primaryNodeId: 'p-3',
      hoveredNodeId: 'p-3',
      selectedNodeIds: ['p-3'],
      textRange: { nodeId: 'p-3', start, end },
      mode: 'delta',
    });

    // 2. invocationNum != 0 -> {}
    const midLoopRes = runHook(
      { invocationNum: 1, conversationId: 'conv-1', artifactDirectoryPath: artifactDir },
      { PLUGIN_DATA: dataDir },
    );
    assert.deepEqual(midLoopRes, {});

    // 3. First turn (delta mode) -> injects target node HTML + rangeText
    const firstTurn = runHook(
      { invocationNum: 0, conversationId: 'conv-1', artifactDirectoryPath: artifactDir },
      { PLUGIN_DATA: dataDir },
    );
    assert.ok(Array.isArray(firstTurn.injectSteps));
    const msg1 = firstTurn.injectSteps[0].systemMessage.systemMessage;
    assert.ok(msg1.includes('<canvas_focus '));
    assert.ok(msg1.includes('[sel p-3 #'));
    assert.ok(msg1.includes('[rangeText] "ID-Pointer"'));
    assert.ok(!msg1.includes('unchanged="true"'));

    // Verify PreInvocation wrote agent_status.json with busy: true and Stop hook clears it
    const statusPath = path.join(dataDir, 'agent_status.json');
    assert.equal(JSON.parse(fs.readFileSync(statusPath, 'utf8')).busy, true);
    const stopRes = runScript(stopHookScript, {}, { PLUGIN_DATA: dataDir });
    assert.deepEqual(stopRes, {});
    assert.equal(JSON.parse(fs.readFileSync(statusPath, 'utf8')).busy, false);

    // 4. Follow-up turn with unchanged focus -> tiny unchanged delta line
    const followUp = runHook(
      { conversationId: 'conv-1', artifactDirectoryPath: artifactDir }, // omitted invocationNum defaults to 0
      { PLUGIN_DATA: dataDir },
    );
    const msg2 = followUp.injectSteps[0].systemMessage.systemMessage;
    assert.ok(msg2.includes('unchanged="true"'));
    assert.ok(msg2.length < msg1.length);
    assert.ok(!msg2.includes('[sel p-3'));

    // 4b. Multi-target hoverTrail filters short <250ms transit entries and formats #DOM index + dwell seconds
    const now = Date.now();
    att.update({
      selectedNodeIds: [],
      textRange: null,
      hoveredNodeId: 'p-5',
      hoverTrail: [
        { nodeId: 'h2-1', at: now - 4000, dwellMs: 900 },
        { nodeId: 'p-4', at: now - 2500, dwellMs: 120 }, // transit sweep < 250ms -> filtered!
        { nodeId: 'p-5', at: now - 500, dwellMs: 1100 },
      ],
    });
    const trailRes = runHook(
      { invocationNum: 0, conversationId: 'conv-trail', artifactDirectoryPath: artifactDir },
      { PLUGIN_DATA: dataDir },
    );
    const trailMsg = trailRes.injectSteps[0].systemMessage.systemMessage;
    assert.ok(trailMsg.includes('h2-1(#3, 0.9s) → p-5(#'));
    assert.ok(!trailMsg.includes('p-4('));

    // 5. Switch to pure-pointer mode -> single line with zero HTML
    att.setMode('pure-pointer');
    const pureRes = runHook(
      { invocationNum: 0, conversationId: 'conv-2', artifactDirectoryPath: artifactDir },
      { PLUGIN_DATA: dataDir },
    );
    const msg3 = pureRes.injectSteps[0].systemMessage.systemMessage;
    assert.ok(msg3.includes('mode="pure-pointer"'));
    assert.ok(!msg3.includes('<p data-node-id='));

    // 6. Stale attention_state.json -> fail-open {}
    const stalePath = path.join(dataDir, 'attention_state.json');
    const rawAtt = JSON.parse(fs.readFileSync(stalePath, 'utf8'));
    rawAtt.updatedAt = Date.now() - 20 * 60 * 1000;
    fs.writeFileSync(stalePath, JSON.stringify(rawAtt), 'utf8');

    const staleRes = runHook(
      { invocationNum: 0, conversationId: 'conv-1', artifactDirectoryPath: artifactDir },
      { PLUGIN_DATA: dataDir },
    );
    assert.deepEqual(staleRes, {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
