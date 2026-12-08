import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MAX_AGE_MS = 10 * 60 * 1000;
const HOVER_RECENT_WINDOW_MS = 8000;
const TRAIL_WINDOW_MS = 20000;
const TRAIL_MIN_DWELL_MS = 250;
const MAX_SNIPPET_CHARS = 1200;

function writeOut(obj) {
  process.stdout.write(JSON.stringify(obj));
}

function failOpen() {
  writeOut({});
}

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonSafe(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // State writes must never break the hook.
  }
}

function xmlAttrEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function truncateText(text, maxLen) {
  const s = String(text ?? '');
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 3))}...`;
}

function buildViewSummary(att) {
  const visible = Array.isArray(att.visibleNodeIds) ? att.visibleNodeIds : [];
  let rangeStr = 'none';
  if (visible.length === 1) {
    rangeStr = visible[0];
  } else if (visible.length > 1) {
    rangeStr = `${visible[0]}..${visible[visible.length - 1]}`;
  }
  const pct = typeof att.scrollPercent === 'number' ? att.scrollPercent : 0;
  return att.activeHeadingId
    ? `${att.activeHeadingId}[${rangeStr}]@${pct}%`
    : `[${rangeStr}]@${pct}%`;
}

async function main() {
  let rawStdin = '';
  try {
    rawStdin = fs.readFileSync(0, 'utf8');
  } catch {
    return failOpen();
  }

  let input = {};
  if (rawStdin.trim().length > 0) {
    try {
      input = JSON.parse(rawStdin);
    } catch {
      return failOpen();
    }
  }

  // Gate strictly on the first model invocation of a turn (protojson may omit 0).
  const invocationNum = typeof input.invocationNum === 'number' ? input.invocationNum : 0;
  if (invocationNum !== 0) {
    return failOpen();
  }

  const pluginDataDir =
    process.env.PLUGIN_DATA || path.resolve(__dirname, '..', '.live-html-canvas-data');
  const attentionPath = path.join(pluginDataDir, 'attention_state.json');
  const att = readJsonSafe(attentionPath);
  if (!att || typeof att.updatedAt !== 'number' || att.updatedAt <= 0) {
    return failOpen();
  }

  const maxAgeMs = Number.parseInt(process.env.CANVAS_ATTENTION_MAX_AGE_MS || '', 10) || DEFAULT_MAX_AGE_MS;
  const now = Date.now();
  if (now - att.updatedAt > maxAgeMs) {
    return failOpen();
  }

  // Signal to the Side Panel UI that the agent has started working on this turn.
  writeJsonSafe(path.join(pluginDataDir, 'agent_status.json'), {
    busy: true,
    since: now,
  });

  const docState = readJsonSafe(path.join(pluginDataDir, 'state.json'));
  const chainState = readJsonSafe(path.join(pluginDataDir, 'chain.json'));
  const domOrderMap = new Map();
  if (docState && Array.isArray(docState.outline)) {
    docState.outline.forEach((item, idx) => {
      if (item && typeof item.id === 'string') {
        domOrderMap.set(item.id, idx + 1);
      }
    });
  }

  const selected = Array.isArray(att.selectedNodeIds) ? att.selectedNodeIds : [];
  const effectiveHover =
    att.hoveredNodeId ||
    (att.recentHoveredNodeId &&
    typeof att.recentHoveredAt === 'number' &&
    now - att.recentHoveredAt <= HOVER_RECENT_WINDOW_MS
      ? att.recentHoveredNodeId
      : null);

  const rangeObj =
    att.textRange && typeof att.textRange.nodeId === 'string' ? att.textRange : null;
  const rangeStr = rangeObj ? `${rangeObj.nodeId}:${rangeObj.start}-${rangeObj.end}` : '';

  const recentTrail = Array.isArray(att.hoverTrail)
    ? att.hoverTrail.filter((e) => {
        if (!e || typeof e.nodeId !== 'string' || typeof e.at !== 'number') return false;
        if (now - e.at > TRAIL_WINDOW_MS) return false;
        const dwellOk = typeof e.dwellMs === 'number' ? e.dwellMs >= TRAIL_MIN_DWELL_MS : true;
        return dwellOk || e.nodeId === effectiveHover;
      })
    : [];

  const formatNodePos = (id) => {
    const pos = domOrderMap.get(id);
    return pos ? `#${pos}` : '';
  };

  const attrs = [
    `v="${xmlAttrEscape(att.docVersion ?? 1)}"`,
    `view="${xmlAttrEscape(buildViewSummary(att))}"`,
  ];
  if (chainState && Array.isArray(chainState.generations) && chainState.generations.length > 1) {
    const activeMeta = chainState.generations.find((g) => g && g.id === chainState.activeId);
    if (activeMeta && typeof activeMeta.generation === 'number') {
      attrs.push(`gen="${activeMeta.generation}/${chainState.generations.length}"`);
      if (activeMeta.parentId) {
        attrs.push(`parent="${xmlAttrEscape(activeMeta.parentId)}"`);
      }
    }
  }
  if (effectiveHover) attrs.push(`hover="${xmlAttrEscape(effectiveHover)}"`);
  if (recentTrail.length >= 2) {
    const trailStr = recentTrail
      .slice(-4)
      .map((e) => {
        const pos = formatNodePos(e.nodeId);
        const dwell = typeof e.dwellMs === 'number' ? `${(e.dwellMs / 1000).toFixed(1)}s` : '';
        const meta = [pos, dwell].filter(Boolean).join(', ');
        return meta ? `${e.nodeId}(${meta})` : e.nodeId;
      })
      .join(' → ');
    attrs.push(`trail="${xmlAttrEscape(trailStr)}"`);
  }
  if (selected.length > 0) attrs.push(`sel="${xmlAttrEscape(selected.join(','))}"`);
  if (rangeStr) attrs.push(`range="${xmlAttrEscape(rangeStr)}"`);

  if (att.mode === 'pure-pointer') {
    attrs.push('mode="pure-pointer"');
    const message = `<canvas_focus ${attrs.join(' ')}/>`;
    return writeOut({
      injectSteps: [{ systemMessage: { systemMessage: message } }],
    });
  }

  // Delta deduplication mode
  let primaryFocusIds = [];
  if (selected.length > 0) {
    primaryFocusIds = selected.slice(0, 2);
  } else if (recentTrail.length >= 2) {
    primaryFocusIds = Array.from(new Set(recentTrail.slice(-4).map((e) => e.nodeId)));
  } else if (effectiveHover) {
    primaryFocusIds = [effectiveHover];
  } else if (att.primaryNodeId) {
    primaryFocusIds = [att.primaryNodeId];
  }

  const focusKey = crypto
    .createHash('sha1')
    .update(`${att.docVersion}|${primaryFocusIds.join(',')}|${rangeStr}|${att.activeHeadingId ?? ''}`)
    .digest('hex')
    .slice(0, 16);

  const convId = typeof input.conversationId === 'string' && input.conversationId
    ? input.conversationId
    : 'default';

  const scratchDir =
    typeof input.artifactDirectoryPath === 'string' && input.artifactDirectoryPath
      ? path.join(input.artifactDirectoryPath, 'scratch')
      : path.join(pluginDataDir, 'scratch');
  const hookStatePath = path.join(scratchDir, '.hook_state.json');

  const hookState = readJsonSafe(hookStatePath) || {};
  if (hookState[convId] === focusKey) {
    attrs.push('unchanged="true"');
    const message = `<canvas_focus ${attrs.join(' ')}/>`;
    return writeOut({
      injectSteps: [{ systemMessage: { systemMessage: message } }],
    });
  }

  const lines = [];

  if (docState && docState.nodesById) {
    if (att.activeHeadingId && !primaryFocusIds.includes(att.activeHeadingId)) {
      const heading = docState.nodesById[att.activeHeadingId];
      if (heading) {
        lines.push(`[${heading.id}] ${truncateText(heading.text, 90)}`);
      }
    }

    let remainingBudget = MAX_SNIPPET_CHARS;
    for (const id of primaryFocusIds) {
      const rec = docState.nodesById[id];
      if (!rec || remainingBudget <= 0) continue;
      const roleTag = selected.includes(id)
        ? 'sel'
        : effectiveHover === id
          ? 'hover'
          : 'focus';
      const pos = formatNodePos(id);
      const label = pos ? `${roleTag} ${id} ${pos}` : `${roleTag} ${id}`;
      const snippet = truncateText(rec.outerHtml, remainingBudget);
      lines.push(`[${label}] ${snippet}`);
      remainingBudget -= snippet.length;
    }

    if (rangeObj && docState.nodesById[rangeObj.nodeId]) {
      const rec = docState.nodesById[rangeObj.nodeId];
      const raw = typeof rec.rawText === 'string' ? rec.rawText : rec.text || '';
      const span = raw.slice(rangeObj.start, rangeObj.end).trim();
      if (span) {
        lines.push(`[rangeText] ${JSON.stringify(truncateText(span, 240))}`);
      }
    }
  }

  hookState[convId] = focusKey;
  writeJsonSafe(hookStatePath, hookState);

  const message =
    lines.length > 0
      ? `<canvas_focus ${attrs.join(' ')}>\n${lines.join('\n')}\n</canvas_focus>`
      : `<canvas_focus ${attrs.join(' ')}/>`;

  return writeOut({
    injectSteps: [{ systemMessage: { systemMessage: message } }],
  });
}

main().catch(() => failOpen());
