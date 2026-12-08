import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import { AttentionTracker, type AttentionMode, type AttentionSnapshot } from './attention.js';
import './styles.css';

interface DiffSegment {
  type: 'equal' | 'add' | 'del';
  text: string;
}

interface ModifiedNodeDiff {
  id: string;
  tag: string;
  beforeText: string;
  afterText: string;
  segments: DiffSegment[];
}

interface RemovedNodeDiff {
  id: string;
  tag: string;
  parentId: string | null;
  afterSiblingId: string | null;
  beforeSiblingId: string | null;
  text: string;
  outerHtml: string;
}

interface TransitionDiff {
  direction: 'edit' | 'undo' | 'redo';
  addedIds: string[];
  removedNodes: RemovedNodeDiff[];
  modifiedNodes: ModifiedNodeDiff[];
  focusNodeId: string | null;
  summary: string;
}

interface CanvasDocumentPayload {
  docVersion: number;
  title: string;
  sourceFile?: string | null;
  bodyHtml?: string;
  largeDocument?: boolean;
  blockCount?: number;
  canUndo: boolean;
  canRedo: boolean;
  historyIndex?: number;
  historyTotal?: number;
  maxHistory?: number;
  highlightIds?: string[];
  diff?: TransitionDiff | null;
  reason?: string;
  attentionMode?: AttentionMode;
}

const titleEl = document.getElementById('doc-title')!;
const revEl = document.getElementById('doc-rev')!;
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
const historyCounterEl = document.getElementById('history-counter')!;
const btnToggleDiff = document.getElementById('btn-toggle-diff') as HTMLButtonElement;
const btnToggleSound = document.getElementById('btn-toggle-sound') as HTMLButtonElement;
const btnMode = document.getElementById('btn-mode') as HTMLButtonElement;
const btnClearSel = document.getElementById('btn-clear-sel') as HTMLButtonElement;
const btnShareChat = document.getElementById('btn-share-chat') as HTMLButtonElement;
const btnResetDemo = document.getElementById('btn-reset-demo') as HTMLButtonElement;
const statView = document.getElementById('stat-view')!;
const statHover = document.getElementById('stat-hover')!;
const statSel = document.getElementById('stat-sel')!;
const statToast = document.getElementById('stat-toast')!;
const scrollEl = document.getElementById('canvas-scroll')!;
const bodyEl = document.getElementById('canvas-body')!;

const app = new App({ name: 'Live HTML Canvas', version: '0.1.0' }, {});
let tracker: AttentionTracker | null = null;
let currentDocVersion = 0;
let diffEnabled = true;
let soundEnabled = true;
let latestDiff: TransitionDiff | null = null;
let audioCtx: AudioContext | null = null;

function playCue(kind: 'start' | 'done' | 'step'): void {
  if (!soundEnabled) return;
  try {
    const AudioCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const playTone = (freq: number, offsetSec: number, durationSec: number, peakGain: number) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offsetSec);
      gain.gain.setValueAtTime(0.0001, now + offsetSec);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + offsetSec + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offsetSec + durationSec);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + offsetSec);
      osc.stop(now + offsetSec + durationSec + 0.01);
    };

    if (kind === 'start') {
      playTone(540, 0, 0.055, 0.055);
      playTone(720, 0.05, 0.07, 0.055);
    } else if (kind === 'done') {
      playTone(660, 0, 0.06, 0.045);
      playTone(880, 0.055, 0.09, 0.045);
    } else {
      playTone(480, 0, 0.045, 0.035);
    }
  } catch {
    // Ignore Web Audio restrictions when autoplay policy blocks before first click.
  }
}

function applyThemeContext(ctx?: McpUiHostContext): void {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function updateStatusChips(snap: AttentionSnapshot): void {
  const first = snap.visibleNodeIds[0];
  const last = snap.visibleNodeIds[snap.visibleNodeIds.length - 1];
  const viewText =
    first && last
      ? first === last
        ? `${first} (${snap.scrollPercent}%)`
        : `${first}..${last} (${snap.scrollPercent}%)`
      : `– (${snap.scrollPercent}%)`;

  statView.textContent = `Sichtbar: ${viewText}`;
  statHover.textContent = `Zeiger: ${snap.hoveredNodeId ?? '–'}`;
  statHover.classList.toggle('is-active', Boolean(snap.hoveredNodeId));

  const rangeLabel = snap.textRange ? ` [${snap.textRange.start}:${snap.textRange.end}]` : '';
  statSel.textContent = `Markiert: ${
    snap.selectedNodeIds.length > 0 ? `${snap.selectedNodeIds.join(', ')}${rangeLabel}` : '–'
  }`;
  statSel.classList.toggle('is-active', snap.selectedNodeIds.length > 0);

  const hasSelection = snap.selectedNodeIds.length > 0 || Boolean(snap.textRange);
  btnClearSel.hidden = !hasSelection;
  btnShareChat.hidden = !hasSelection || !app.getHostCapabilities()?.message;
  btnMode.textContent = snap.mode === 'delta' ? 'Modus: Delta' : 'Modus: Pure-Pointer';
}

function setToast(message: string): void {
  statToast.textContent = message;
}

function clearUpdatingIndicators(): void {
  bodyEl.querySelectorAll('.is-updating').forEach((el) => el.classList.remove('is-updating'));
}

function clearDiffOverlays(): void {
  bodyEl.querySelectorAll('[data-diff-ui], [data-diff-ghost]').forEach((el) => el.remove());
  bodyEl.querySelectorAll<HTMLElement>('.diff-added, .diff-modified').forEach((el) => {
    el.classList.remove('diff-added', 'diff-modified');
    el.removeAttribute('data-diff-badge');
  });
}

function renderDiffOverlays(diff: TransitionDiff | null, shouldJump: boolean): void {
  clearDiffOverlays();
  if (!diff || !diffEnabled) return;

  const addedBadgeText = diff.direction === 'undo' ? '+ Wiederhergestellt' : '+ Hinzugefügt';
  for (const addedId of diff.addedIds) {
    const el = bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(addedId)}"]`);
    if (!el) continue;
    el.classList.add('diff-added');
    el.setAttribute('data-diff-badge', addedBadgeText);
  }

  for (const mod of diff.modifiedNodes) {
    const target = bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(mod.id)}"]`);
    if (!target) continue;
    target.classList.add('diff-modified');

    const panel = document.createElement('div');
    panel.className = 'diff-panel';
    panel.setAttribute('data-diff-ui', 'true');

    const header = document.createElement('div');
    header.className = 'diff-panel-header';
    const tagSpan = document.createElement('span');
    tagSpan.className = 'diff-panel-tag';
    tagSpan.textContent = `Änderung an ${mod.id}`;
    const dirSpan = document.createElement('span');
    dirSpan.textContent =
      diff.direction === 'undo' ? 'Rückgängig' : diff.direction === 'redo' ? 'Vorwärts' : 'Bearbeitet';
    header.append(tagSpan, dirSpan);

    const body = document.createElement('div');
    body.className = 'diff-panel-body';
    for (const seg of mod.segments) {
      if (seg.type === 'add') {
        const ins = document.createElement('ins');
        ins.className = 'diff-ins';
        ins.textContent = seg.text;
        body.appendChild(ins);
      } else if (seg.type === 'del') {
        const del = document.createElement('del');
        del.className = 'diff-del';
        del.textContent = seg.text;
        body.appendChild(del);
      } else {
        body.appendChild(document.createTextNode(seg.text));
      }
    }

    panel.append(header, body);
    target.parentNode?.insertBefore(panel, target);
  }

  for (const rem of diff.removedNodes) {
    const ghostTag = rem.tag === 'li' ? 'li' : 'div';
    const ghost = document.createElement(ghostTag);
    ghost.id = `__ghost__${rem.id}`;
    ghost.className = 'diff-ghost-removed';
    ghost.setAttribute('data-diff-ghost', 'true');

    const badge = document.createElement('span');
    badge.className = 'diff-ghost-badge';
    badge.textContent = `− Entfernt (${rem.id})`;
    const textSpan = document.createElement('span');
    textSpan.className = 'diff-ghost-text';
    textSpan.textContent = rem.text || `<${rem.tag}>`;
    ghost.append(badge, textSpan);

    const afterEl = rem.afterSiblingId
      ? bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(rem.afterSiblingId)}"]`)
      : null;
    const beforeEl = rem.beforeSiblingId
      ? bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(rem.beforeSiblingId)}"]`)
      : null;
    const parentEl = rem.parentId
      ? bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(rem.parentId)}"]`)
      : null;

    if (afterEl?.parentNode) {
      afterEl.after(ghost);
    } else if (beforeEl?.parentNode) {
      beforeEl.before(ghost);
    } else if (parentEl) {
      parentEl.appendChild(ghost);
    } else {
      bodyEl.prepend(ghost);
    }
  }

  if (shouldJump && diff.focusNodeId) {
    let focusTarget: HTMLElement | null = null;
    if (diff.focusNodeId.startsWith('__ghost__')) {
      focusTarget = document.getElementById(diff.focusNodeId);
    } else {
      focusTarget = bodyEl.querySelector<HTMLElement>(
        `[data-node-id="${CSS.escape(diff.focusNodeId)}"]`,
      );
    }
    focusTarget?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function applyDocumentPayload(payload: CanvasDocumentPayload): void {
  const prevScrollTop = scrollEl.scrollTop;
  currentDocVersion = payload.docVersion;

  titleEl.textContent = payload.title || 'Live HTML Canvas';
  revEl.textContent = `Rev. ${payload.docVersion}`;
  btnUndo.disabled = !payload.canUndo;
  btnRedo.disabled = !payload.canRedo;
  if (typeof payload.historyIndex === 'number' && typeof payload.historyTotal === 'number') {
    historyCounterEl.textContent = `${payload.historyIndex} / ${payload.historyTotal}`;
  }
  if (payload.reason) {
    setToast(payload.reason);
  }

  clearUpdatingIndicators();

  if (typeof payload.bodyHtml === 'string') {
    bodyEl.innerHTML = payload.bodyHtml;
    scrollEl.scrollTop = prevScrollTop;
  }

  latestDiff = payload.diff ?? null;
  renderDiffOverlays(latestDiff, true);

  tracker?.setDocumentContext(payload.docVersion, payload.attentionMode);
  if (tracker) {
    updateStatusChips(tracker.getSnapshot());
  }

  const highlightIds = payload.highlightIds ?? [];
  if (highlightIds.length > 0) {
    let firstTarget: HTMLElement | null = null;
    for (const id of highlightIds) {
      const el = bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`);
      if (!el) continue;
      if (!firstTarget) firstTarget = el;
      el.classList.remove('just-patched');
      void el.offsetWidth;
      el.classList.add('just-patched');
      window.setTimeout(() => el.classList.remove('just-patched'), 1600);
    }
    if (!latestDiff?.focusNodeId && firstTarget) {
      firstTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

async function fetchFullDocument(): Promise<void> {
  const result = await app.callServerTool({
    name: 'app_get_document',
    arguments: {},
  });
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    applyDocumentPayload(payload);
  }
}

async function runUiCommand(
  command: 'undo' | 'redo' | 'set_mode' | 'reload_file' | 'save_file' | 'reset_demo',
  mode?: AttentionMode,
): Promise<void> {
  if (command === 'undo' || command === 'redo') {
    playCue('step');
  }
  const result = await app.callServerTool({
    name: 'app_ui_command',
    arguments: mode ? { command, mode } : { command },
  });
  if (result.isError) {
    setToast('Aktion fehlgeschlagen.');
    return;
  }
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    applyDocumentPayload(payload);
  }
}

// Register all host event handlers BEFORE app.connect().
app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

app.ontoolinput = (params) => {
  const args = params.arguments ?? {};
  const targetId = typeof args.nodeId === 'string' ? args.nodeId : null;
  if (targetId) {
    const el = bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(targetId)}"]`);
    el?.classList.add('is-updating');
  }
  if (typeof args.action === 'string' && args.action !== 'open') {
    playCue('start');
    setToast(`Bearbeite (${args.action})…`);
  }
};

app.ontoolcancelled = (params) => {
  clearUpdatingIndicators();
  setToast(params.reason ? `Abgebrochen: ${params.reason}` : 'Vorgang abgebrochen.');
};

app.ontoolresult = (result) => {
  clearUpdatingIndicators();
  if (result.isError) {
    setToast('Fehler bei Tool-Ausführung.');
    return;
  }
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (!payload) return;

  if (payload.diff) {
    playCue('done');
  }

  if (payload.largeDocument && !payload.bodyHtml) {
    void fetchFullDocument();
    return;
  }
  applyDocumentPayload(payload);
};

btnUndo.addEventListener('click', () => {
  if (!btnUndo.disabled) void runUiCommand('undo');
});

btnRedo.addEventListener('click', () => {
  if (!btnRedo.disabled) void runUiCommand('redo');
});

btnToggleDiff.addEventListener('click', () => {
  diffEnabled = !diffEnabled;
  btnToggleDiff.textContent = diffEnabled ? 'Diff: An' : 'Diff: Aus';
  btnToggleDiff.classList.toggle('btn-accent', diffEnabled);
  renderDiffOverlays(latestDiff, false);
});

btnToggleSound.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  btnToggleSound.textContent = soundEnabled ? 'Ton: An' : 'Ton: Aus';
  btnToggleSound.classList.toggle('btn-accent', soundEnabled);
  if (soundEnabled) playCue('start');
});

btnMode.addEventListener('click', () => {
  if (!tracker) return;
  const next: AttentionMode = tracker.getMode() === 'delta' ? 'pure-pointer' : 'delta';
  tracker.setMode(next);
  void runUiCommand('set_mode', next);
});

btnClearSel.addEventListener('click', () => {
  tracker?.clearSelection();
});

btnResetDemo.addEventListener('click', () => {
  void runUiCommand('reset_demo');
});

btnShareChat.addEventListener('click', async () => {
  if (!tracker || !app.getHostCapabilities()?.message) return;
  const snap = tracker.getSnapshot();
  if (snap.selectedNodeIds.length === 0) return;

  const rangeInfo = snap.textRange ? ` (Zeichen ${snap.textRange.start}–${snap.textRange.end})` : '';
  await app.sendMessage({
    role: 'user',
    content: [
      {
        type: 'text',
        text: `Ich beziehe mich im Live HTML Canvas (Rev. ${snap.docVersion}) auf: ${snap.selectedNodeIds.join(', ')}${rangeInfo}.`,
      },
    ],
  });
});

window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (event.key.toLowerCase() === 'z' && !event.shiftKey && !btnUndo.disabled) {
      event.preventDefault();
      void runUiCommand('undo');
      return;
    }
    if ((event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey)) && !btnRedo.disabled) {
      event.preventDefault();
      void runUiCommand('redo');
      return;
    }
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    if (event.key === 'ArrowLeft' && !btnUndo.disabled) {
      event.preventDefault();
      void runUiCommand('undo');
    } else if (event.key === 'ArrowRight' && !btnRedo.disabled) {
      event.preventDefault();
      void runUiCommand('redo');
    }
  }
});

async function bootstrap(): Promise<void> {
  tracker = new AttentionTracker(app, scrollEl, bodyEl, {
    onStateChange: (snap) => updateStatusChips(snap),
  });

  await app.connect();
  applyThemeContext(app.getHostContext());

  if (currentDocVersion === 0) {
    await fetchFullDocument();
  }
}

bootstrap().catch((err) => {
  setToast(`Verbindungsfehler: ${err instanceof Error ? err.message : String(err)}`);
});
