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

interface ReferenceFocusState {
  seq: number;
  nodeIds: string[];
  quotes?: string[];
  label?: string;
  updatedAt: number;
}

interface CanvasDocumentPayload {
  focusOnly?: boolean;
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
  referenceFocus?: ReferenceFocusState | null;
}

interface FilePickerWritable {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

interface LocalFileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FilePickerWritable>;
}

interface WindowWithFilePickers extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<LocalFileHandle[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<LocalFileHandle>;
}

interface ExportHtmlPayload {
  exportedHtml?: string;
  suggestedFileName?: string;
  docVersion?: number;
}

const titleEl = document.getElementById('doc-title')!;
const badgeLiveEl = document.getElementById('badge-live')!;
const revEl = document.getElementById('doc-rev')!;
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
const historyCounterEl = document.getElementById('history-counter')!;
const btnClearDiff = document.getElementById('btn-clear-diff') as HTMLButtonElement;
const btnToggleDiff = document.getElementById('btn-toggle-diff') as HTMLButtonElement;
const btnToggleSound = document.getElementById('btn-toggle-sound') as HTMLButtonElement;
const btnMode = document.getElementById('btn-mode') as HTMLButtonElement;
const btnClearSel = document.getElementById('btn-clear-sel') as HTMLButtonElement;
const btnClearFocus = document.getElementById('btn-clear-focus') as HTMLButtonElement;
const btnShareChat = document.getElementById('btn-share-chat') as HTMLButtonElement;
const btnLoadFile = document.getElementById('btn-load-file') as HTMLButtonElement;
const btnSaveFile = document.getElementById('btn-save-file') as HTMLButtonElement;
const fileInputHtml = document.getElementById('file-input-html') as HTMLInputElement;
const dropOverlay = document.getElementById('drop-overlay')!;
const btnResetDemo = document.getElementById('btn-reset-demo') as HTMLButtonElement;
const statView = document.getElementById('stat-view')!;
const statHover = document.getElementById('stat-hover')!;
const statSel = document.getElementById('stat-sel')!;
const statFocus = document.getElementById('stat-focus') as HTMLButtonElement;
const statToast = document.getElementById('stat-toast')!;
const scrollEl = document.getElementById('canvas-scroll')!;
const bodyEl = document.getElementById('canvas-body')!;
const focusRulerEl = document.getElementById('focus-ruler')!;

type DiffDisplayMode = 'history' | 'always' | 'off';

const app = new App({ name: 'Live HTML Canvas', version: '0.1.0' }, {});
let tracker: AttentionTracker | null = null;
let currentDocVersion = 0;
let diffMode: DiffDisplayMode = 'history';
let soundEnabled = true;
let latestDiff: TransitionDiff | null = null;
let audioCtx: AudioContext | null = null;
let lastBusyState = false;
let lastAppliedFocusSeq = 0;
let activeReferenceFocus: ReferenceFocusState | null = null;
let activeFocusElements: HTMLElement[] = [];
let activePrimaryFocusEl: HTMLElement | null = null;
let activeFocusCursor = 0;
let currentSourceFile: string | null = null;
let localFileHandle: LocalFileHandle | null = null;
let localFileShellHtml: string | null = null;
let dragDepth = 0;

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

function setAgentBusy(busy: boolean): void {
  badgeLiveEl.textContent = busy ? 'ARBEITET…' : 'LIVE';
  badgeLiveEl.classList.toggle('is-busy', busy);
  if (busy && !lastBusyState) {
    setToast('Agent arbeitet…');
  } else if (!busy && lastBusyState && statToast.textContent === 'Agent arbeitet…') {
    setToast('Bereit.');
  }
  lastBusyState = busy;
}

function shouldShowDiff(diff: TransitionDiff | null): boolean {
  if (!diff) return false;
  if (diffMode === 'off') return false;
  if (diffMode === 'always') return true;
  return diff.direction === 'undo' || diff.direction === 'redo';
}

function updateDiffToggleButton(): void {
  if (diffMode === 'history') {
    btnToggleDiff.textContent = 'Diff: Verlauf';
    btnToggleDiff.classList.remove('btn-accent', 'btn-subtle');
  } else if (diffMode === 'always') {
    btnToggleDiff.textContent = 'Diff: Immer';
    btnToggleDiff.classList.add('btn-accent');
    btnToggleDiff.classList.remove('btn-subtle');
  } else {
    btnToggleDiff.textContent = 'Diff: Aus';
    btnToggleDiff.classList.remove('btn-accent');
    btnToggleDiff.classList.add('btn-subtle');
  }
}

function hasActiveDiffOverlays(): boolean {
  return (
    bodyEl.querySelector('[data-diff-ui], [data-diff-ghost], .diff-added, .diff-modified') !== null
  );
}

function syncClearDiffButton(): void {
  btnClearDiff.hidden = !hasActiveDiffOverlays();
}

function dismissActiveDiff(showFeedback = false): void {
  if (!latestDiff && !hasActiveDiffOverlays()) {
    syncClearDiffButton();
    return;
  }
  latestDiff = null;
  bodyEl.querySelectorAll('.just-patched').forEach((el) => el.classList.remove('just-patched'));
  clearDiffOverlays();
  if (showFeedback) {
    setToast('Diff-Formatierungen entfernt.');
  }
}

function clearUpdatingIndicators(): void {
  bodyEl.querySelectorAll('.is-updating').forEach((el) => el.classList.remove('is-updating'));
}

function unwrapRefQuoteMarks(): void {
  bodyEl.querySelectorAll('mark[data-ref-mark="true"]').forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });
}

function highlightQuotesInElement(el: HTMLElement, quotes: string[]): void {
  const normalizedQuotes = quotes
    .map((q) => q.trim())
    .filter((q) => q.length >= 2);
  if (normalizedQuotes.length === 0) return;

  for (const quote of normalizedQuotes) {
    const lowerQuote = quote.toLowerCase();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (
        current.nodeType === Node.TEXT_NODE &&
        current.parentElement &&
        !current.parentElement.closest('mark[data-ref-mark="true"], [data-diff-ui], [data-diff-ghost]')
      ) {
        textNodes.push(current as Text);
      }
      current = walker.nextNode();
    }

    for (const textNode of textNodes) {
      const value = textNode.nodeValue ?? '';
      const matchIdx = value.toLowerCase().indexOf(lowerQuote);
      if (matchIdx === -1) continue;

      const before = value.slice(0, matchIdx);
      const matched = value.slice(matchIdx, matchIdx + quote.length);
      const after = value.slice(matchIdx + quote.length);

      const frag = document.createDocumentFragment();
      if (before) frag.appendChild(document.createTextNode(before));
      const mark = document.createElement('mark');
      mark.className = 'ref-quote-mark';
      mark.setAttribute('data-ref-mark', 'true');
      mark.textContent = matched;
      frag.appendChild(mark);
      if (after) frag.appendChild(document.createTextNode(after));

      textNode.parentNode?.replaceChild(frag, textNode);
      break;
    }
  }
}

function scrollFocusedElementsIntoView(elements: HTMLElement[], primaryEl: HTMLElement | null): void {
  if (elements.length === 0) return;
  const scrollRect = scrollEl.getBoundingClientRect();
  const firstRect = elements[0].getBoundingClientRect();
  const lastRect = elements[elements.length - 1].getBoundingClientRect();

  const groupTop = firstRect.top - scrollRect.top + scrollEl.scrollTop;
  const groupBottom = lastRect.bottom - scrollRect.top + scrollEl.scrollTop;
  const groupHeight = Math.max(0, groupBottom - groupTop);
  const viewHeight = scrollEl.clientHeight;

  let targetTop: number;
  if (groupHeight <= viewHeight * 0.78) {
    // All highlighted nodes fit together: center the group comfortably in the viewport.
    targetTop = groupTop - (viewHeight - groupHeight) / 2;
  } else {
    // Scattered or tall highlights: jump directly to the primary (most important) or first node.
    const anchor = primaryEl ?? elements[0];
    const anchorRect = anchor.getBoundingClientRect();
    const anchorTop = anchorRect.top - scrollRect.top + scrollEl.scrollTop;
    const anchorHeight = anchorRect.height;
    if (anchorHeight <= viewHeight * 0.65) {
      targetTop = anchorTop - (viewHeight - anchorHeight) / 2;
    } else {
      targetTop = anchorTop - Math.min(72, viewHeight * 0.16);
    }
  }

  scrollEl.scrollTo({
    top: Math.max(0, targetTop),
    behavior: 'smooth',
  });
}

function renderFocusRuler(): void {
  focusRulerEl.innerHTML = '';
  if (activeFocusElements.length === 0) {
    focusRulerEl.hidden = true;
    return;
  }

  const totalHeight = Math.max(1, scrollEl.scrollHeight);
  const scrollRect = scrollEl.getBoundingClientRect();
  const sbWidth = Math.max(0, scrollEl.offsetWidth - scrollEl.clientWidth);
  focusRulerEl.style.right = `${sbWidth + 2}px`;

  activeFocusElements.forEach((el, idx) => {
    const rect = el.getBoundingClientRect();
    const docTop = rect.top - scrollRect.top + scrollEl.scrollTop;
    const topPct = Math.max(0, Math.min(98.5, (docTop / totalHeight) * 100));
    const heightPct = Math.max(0.9, Math.min(100 - topPct, (rect.height / totalHeight) * 100));

    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = 'focus-ruler-tick';
    if (el === activePrimaryFocusEl) {
      tick.classList.add('is-primary');
    }
    tick.style.top = `${topPct.toFixed(2)}%`;
    tick.style.height = `${heightPct.toFixed(2)}%`;

    const nodeId = el.getAttribute('data-node-id') ?? '';
    const preview = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    tick.title = preview ? `${nodeId}: ${preview}` : nodeId;
    tick.setAttribute('aria-label', `Springe zu ${nodeId}`);

    tick.addEventListener('click', (event) => {
      event.stopPropagation();
      activeFocusCursor = idx;
      scrollFocusedElementsIntoView([el], el);
      el.classList.remove('is-ref-animate');
      void el.offsetWidth;
      el.classList.add('is-ref-animate');
      window.setTimeout(() => el.classList.remove('is-ref-animate'), 1500);
    });

    focusRulerEl.appendChild(tick);
  });

  focusRulerEl.hidden = false;
}

function syncReferenceFocusUi(): void {
  const hasFocus = activeFocusElements.length > 0;
  btnClearFocus.hidden = !hasFocus;
  statFocus.hidden = !hasFocus;
  if (!hasFocus) {
    renderFocusRuler();
    return;
  }

  const ids = activeFocusElements
    .map((el) => el.getAttribute('data-node-id'))
    .filter((id): id is string => Boolean(id));
  const label =
    ids.length <= 2
      ? ids.join(', ')
      : `${ids[0]} +${ids.length - 1}`;
  statFocus.textContent = `Fokus: ${label}`;
  renderFocusRuler();
}

function clearReferenceFocusVisuals(): void {
  unwrapRefQuoteMarks();
  bodyEl.querySelectorAll<HTMLElement>('.is-ref-focused').forEach((el) => {
    el.classList.remove('is-ref-focused', 'is-ref-primary', 'is-ref-animate');
    el.removeAttribute('data-ref-badge');
  });
  activeFocusElements = [];
  activePrimaryFocusEl = null;
  activeFocusCursor = 0;
  syncReferenceFocusUi();
}

function applyReferenceFocus(
  focus: ReferenceFocusState | null | undefined,
  shouldScroll: boolean,
): void {
  if (!focus) return;
  if (focus.seq > lastAppliedFocusSeq) {
    lastAppliedFocusSeq = focus.seq;
  }
  activeReferenceFocus = focus;
  clearReferenceFocusVisuals();

  if (!focus.nodeIds || focus.nodeIds.length === 0) {
    return;
  }

  // Resolve matching elements in DOM order so the scrollbar ruler & cycling stay top-to-bottom.
  const idSet = new Set(focus.nodeIds);
  const matched = Array.from(bodyEl.querySelectorAll<HTMLElement>('[data-node-id]')).filter((el) => {
    const id = el.getAttribute('data-node-id');
    return Boolean(id && idSet.has(id));
  });

  if (matched.length === 0) {
    syncReferenceFocusUi();
    return;
  }

  // The first nodeId supplied by the agent is treated as the primary (most important) anchor.
  const primaryId = focus.nodeIds[0];
  const primaryEl =
    matched.find((el) => el.getAttribute('data-node-id') === primaryId) ?? matched[0];

  activeFocusElements = matched;
  activePrimaryFocusEl = primaryEl;
  activeFocusCursor = Math.max(0, matched.indexOf(primaryEl));

  const badgeText = focus.label && focus.label.length <= 42 ? `Bezug: ${focus.label}` : 'Antwort-Bezug';
  matched.forEach((el) => {
    el.classList.add('is-ref-focused');
    if (el === primaryEl) {
      el.classList.add('is-ref-primary');
      el.setAttribute('data-ref-badge', badgeText);
    }
    if (shouldScroll) {
      void el.offsetWidth;
      el.classList.add('is-ref-animate');
      window.setTimeout(() => el.classList.remove('is-ref-animate'), 1500);
    }
    if (focus.quotes && focus.quotes.length > 0) {
      highlightQuotesInElement(el, focus.quotes);
    }
  });

  syncReferenceFocusUi();

  if (shouldScroll) {
    scrollFocusedElementsIntoView(matched, primaryEl);
    if (focus.label) {
      setToast(`Fokus: ${focus.label}`);
    } else {
      setToast(`Fokussiert: ${focus.nodeIds.join(', ')}`);
    }
  }
}

function dismissReferenceFocus(notifyServer = true, showFeedback = false): void {
  if (activeFocusElements.length === 0 && (!activeReferenceFocus || activeReferenceFocus.nodeIds.length === 0)) {
    return;
  }
  activeReferenceFocus = null;
  clearReferenceFocusVisuals();
  if (showFeedback) {
    setToast('Antwort-Fokus aufgehoben.');
  }
  if (notifyServer) {
    void app
      .callServerTool({ name: 'app_ui_command', arguments: { command: 'clear_focus' } })
      .then((res) => {
        const sc = res.structuredContent as CanvasDocumentPayload | undefined;
        if (sc?.referenceFocus && sc.referenceFocus.seq > lastAppliedFocusSeq) {
          lastAppliedFocusSeq = sc.referenceFocus.seq;
        }
      })
      .catch(() => {});
  }
}

function clearDiffOverlays(): void {
  bodyEl.querySelectorAll('[data-diff-ui], [data-diff-ghost]').forEach((el) => el.remove());
  bodyEl.querySelectorAll<HTMLElement>('.diff-added, .diff-modified').forEach((el) => {
    el.classList.remove('diff-added', 'diff-modified');
    el.removeAttribute('data-diff-badge');
  });
  syncClearDiffButton();
}

function renderDiffOverlays(diff: TransitionDiff | null, shouldJump: boolean): boolean {
  clearDiffOverlays();
  if (!diff || !shouldShowDiff(diff)) return false;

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

  syncClearDiffButton();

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
  return hasActiveDiffOverlays();
}

function updateFileStatusUi(): void {
  const activeName = currentSourceFile
    ? currentSourceFile.split(/[\\/]/).pop() || currentSourceFile
    : localFileHandle?.name ?? null;
  if (activeName) {
    titleEl.title = `Datei: ${currentSourceFile ?? activeName}`;
    btnSaveFile.title = `Speichern in ${activeName} (Strg+S, Shift+Klick für Speichern unter)`;
  } else {
    titleEl.title = titleEl.textContent || 'Live HTML Canvas';
    btnSaveFile.title = 'Aktuelles HTML auf Festplatte speichern (Strg+S, Shift+Klick für Speichern unter)';
  }
}

function applyDocumentPayload(
  payload: CanvasDocumentPayload,
  options?: { isInitialLoad?: boolean },
): void {
  const isInitialLoad = options?.isInitialLoad ?? false;

  if (payload.focusOnly && payload.referenceFocus) {
    if (payload.reason) {
      setToast(payload.reason);
    }
    applyReferenceFocus(payload.referenceFocus, !isInitialLoad);
    return;
  }

  const prevScrollTop = scrollEl.scrollTop;
  currentDocVersion = payload.docVersion;
  currentSourceFile = payload.sourceFile ?? null;
  if (currentSourceFile) {
    localFileHandle = null;
    localFileShellHtml = null;
  }

  titleEl.textContent = payload.title || 'Live HTML Canvas';
  updateFileStatusUi();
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

  latestDiff = isInitialLoad ? null : (payload.diff ?? null);
  const diffRendered = renderDiffOverlays(latestDiff, !isInitialLoad);

  tracker?.setDocumentContext(payload.docVersion, payload.attentionMode);
  if (tracker) {
    updateStatusChips(tracker.getSnapshot());
  }

  const highlightIds = payload.highlightIds ?? [];
  if (!isInitialLoad && highlightIds.length > 0) {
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
    if (!diffRendered && firstTarget) {
      firstTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  if (payload.referenceFocus) {
    const isNewFocus = payload.referenceFocus.seq > lastAppliedFocusSeq;
    applyReferenceFocus(payload.referenceFocus, !isInitialLoad && isNewFocus);
  }
}

async function fetchFullDocument(
  options: { playUpdateCue?: boolean; isInitialLoad?: boolean } = {},
): Promise<void> {
  const result = await app.callServerTool({
    name: 'app_get_document',
    arguments: {},
  });
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    if (options.playUpdateCue && payload.diff) {
      playCue('done');
    }
    applyDocumentPayload(payload, { isInitialLoad: options.isInitialLoad });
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
  const action = typeof args.action === 'string' ? args.action : 'open';
  if (action === 'focus_nodes' || action === 'clear_focus') {
    if (action === 'focus_nodes') {
      setToast('Fokussiere Textstelle…');
    }
    return;
  }
  const targetId = typeof args.nodeId === 'string' ? args.nodeId : null;
  if (targetId) {
    const el = bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(targetId)}"]`);
    el?.classList.add('is-updating');
  }
  if (action !== 'open') {
    playCue('start');
    setAgentBusy(true);
    setToast(`Bearbeite (${action})…`);
  }
};

app.ontoolcancelled = (params) => {
  clearUpdatingIndicators();
  setAgentBusy(false);
  setToast(params.reason ? `Abgebrochen: ${params.reason}` : 'Vorgang abgebrochen.');
};

app.ontoolresult = (result) => {
  clearUpdatingIndicators();
  setAgentBusy(false);
  if (result.isError) {
    setToast('Fehler bei Tool-Ausführung.');
    return;
  }
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (!payload) return;

  if (payload.diff) {
    playCue('done');
  } else if (payload.focusOnly && payload.referenceFocus?.nodeIds.length) {
    playCue('step');
  }

  if (payload.largeDocument && !payload.bodyHtml) {
    void fetchFullDocument({ playUpdateCue: false, isInitialLoad: false });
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

btnClearDiff.addEventListener('click', () => {
  dismissActiveDiff(true);
});

btnToggleDiff.addEventListener('click', () => {
  diffMode = diffMode === 'history' ? 'always' : diffMode === 'always' ? 'off' : 'history';
  updateDiffToggleButton();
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

btnClearFocus.addEventListener('click', () => {
  dismissReferenceFocus(true, true);
});

statFocus.addEventListener('click', () => {
  if (activeFocusElements.length === 0) return;
  activeFocusCursor = (activeFocusCursor + 1) % activeFocusElements.length;
  const target = activeFocusElements[activeFocusCursor];
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('is-ref-animate');
  void target.offsetWidth;
  target.classList.add('is-ref-animate');
  window.setTimeout(() => target.classList.remove('is-ref-animate'), 1500);
});

async function loadHtmlContentFromDisk(
  rawHtml: string,
  fileName: string,
  handle: LocalFileHandle | null,
): Promise<void> {
  const titleFromName = fileName.replace(/\.(html?|xhtml)$/i, '').trim() || fileName;
  const result = await app.callServerTool({
    name: 'app_ui_command',
    arguments: {
      command: 'load_html',
      html: rawHtml,
      title: titleFromName,
    },
  });
  if (result.isError) {
    setToast('HTML-Datei konnte nicht geladen werden.');
    return;
  }
  localFileHandle = handle;
  localFileShellHtml = rawHtml;
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    playCue('done');
    applyDocumentPayload(payload);
    setToast(`Geladen: ${fileName}`);
  }
}

async function handleLoadFileClick(): Promise<void> {
  const pickerWindow = window as WindowWithFilePickers;
  if (typeof pickerWindow.showOpenFilePicker === 'function') {
    try {
      const handles = await pickerWindow.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'HTML-Dateien',
            accept: { 'text/html': ['.html', '.htm'] },
          },
        ],
      });
      const handle = handles[0];
      if (!handle) return;
      const file = await handle.getFile();
      const text = await file.text();
      await loadHtmlContentFromDisk(text, file.name, handle);
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      // Fall back to standard <input type="file"> when iframe sandbox blocks File System Access API.
    }
  }
  fileInputHtml.value = '';
  fileInputHtml.click();
}

function triggerBrowserDownload(html: string, fileName: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function handleSaveFileClick(forceSaveAs = false): Promise<void> {
  // 1. Direct server-side save when a local sourceFile path is bound.
  if (currentSourceFile && !forceSaveAs) {
    const result = await app.callServerTool({
      name: 'app_ui_command',
      arguments: { command: 'save_file' },
    });
    if (result.isError) {
      setToast('Speichern fehlgeschlagen.');
      return;
    }
    const payload = result.structuredContent as CanvasDocumentPayload | undefined;
    playCue('done');
    if (payload) {
      applyDocumentPayload(payload);
    } else {
      setToast(`Gespeichert: ${currentSourceFile.split(/[\\/]/).pop() || currentSourceFile}`);
    }
    return;
  }

  // 2. Request clean full HTML (with internal data-node-id attributes stripped) from server.
  const exportRes = await app.callServerTool({
    name: 'app_ui_command',
    arguments: localFileShellHtml
      ? { command: 'export_html', shellHtml: localFileShellHtml }
      : { command: 'export_html' },
  });
  if (exportRes.isError) {
    setToast('HTML-Export fehlgeschlagen.');
    return;
  }
  const exported = exportRes.structuredContent as ExportHtmlPayload | undefined;
  const html = exported?.exportedHtml;
  const suggestedName = localFileHandle?.name || exported?.suggestedFileName || 'document.html';
  if (!html) {
    setToast('Kein HTML zum Speichern vorhanden.');
    return;
  }

  // 3. Write directly via active FileSystemFileHandle (if opened/saved via native picker).
  if (localFileHandle && !forceSaveAs) {
    try {
      const writable = await localFileHandle.createWritable();
      await writable.write(html);
      await writable.close();
      localFileShellHtml = html;
      playCue('done');
      setToast(`Gespeichert: ${localFileHandle.name}`);
      return;
    } catch {
      // Fall through to save picker / download if permission was revoked.
    }
  }

  // 4. Try native Save As file picker when supported by host webview.
  const pickerWindow = window as WindowWithFilePickers;
  if (typeof pickerWindow.showSaveFilePicker === 'function') {
    try {
      const handle = await pickerWindow.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: 'HTML-Dateien',
            accept: { 'text/html': ['.html', '.htm'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(html);
      await writable.close();
      localFileHandle = handle;
      localFileShellHtml = html;
      updateFileStatusUi();
      playCue('done');
      setToast(`Gespeichert: ${handle.name}`);
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      // Fall back to browser download when iframe sandbox blocks showSaveFilePicker.
    }
  }

  // 5. Universal fallback: download clean .html file to disk.
  triggerBrowserDownload(html, suggestedName);
  playCue('done');
  setToast(`Heruntergeladen: ${suggestedName}`);
}

btnLoadFile.addEventListener('click', () => {
  void handleLoadFileClick();
});

fileInputHtml.addEventListener('change', () => {
  const file = fileInputHtml.files?.[0];
  if (!file) return;
  void file
    .text()
    .then((text) => loadHtmlContentFromDisk(text, file.name, null))
    .catch(() => setToast('Datei konnte nicht gelesen werden.'));
});

btnSaveFile.addEventListener('click', (event) => {
  void handleSaveFileClick(event.shiftKey);
});

scrollEl.addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dragDepth += 1;
  dropOverlay.hidden = false;
});

scrollEl.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});

scrollEl.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropOverlay.hidden = true;
  }
});

scrollEl.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  if (!/\.(html?|xhtml)$/i.test(file.name) && file.type !== 'text/html') {
    setToast('Bitte eine .html- oder .htm-Datei ablegen.');
    return;
  }
  void file
    .text()
    .then((text) => loadHtmlContentFromDisk(text, file.name, null))
    .catch(() => setToast('Datei konnte nicht gelesen werden.'));
});

btnResetDemo.addEventListener('click', () => {
  localFileHandle = null;
  localFileShellHtml = null;
  void runUiCommand('reset_demo');
});

// Clicking anywhere outside text blocks (or directly on a diff card/ghost) dismisses active diff overlays.
scrollEl.addEventListener('click', (event) => {
  const selText = window.getSelection()?.toString().trim() ?? '';
  if (selText.length > 0) return;

  const targetEl = event.target as Element | null;
  const insideNode = targetEl?.closest('[data-node-id]');
  const insideDiff = targetEl?.closest('[data-diff-ui], [data-diff-ghost]');
  if (!insideNode || insideDiff) {
    dismissActiveDiff();
    if (!insideNode) {
      dismissReferenceFocus(true, false);
      tracker?.clearSelection();
    }
  }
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

window.addEventListener('resize', () => {
  if (activeFocusElements.length > 0) {
    renderFocusRuler();
  }
});

if (typeof ResizeObserver !== 'undefined') {
  const rulerObserver = new ResizeObserver(() => {
    if (activeFocusElements.length > 0) {
      renderFocusRuler();
    }
  });
  rulerObserver.observe(bodyEl);
  rulerObserver.observe(scrollEl);
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    dismissActiveDiff();
    dismissReferenceFocus(true, false);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (event.key.toLowerCase() === 's') {
      event.preventDefault();
      void handleSaveFileClick(event.shiftKey);
      return;
    }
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
    onVersionMismatch: () => {
      void fetchFullDocument({ playUpdateCue: true, isInitialLoad: false });
    },
  });

  // Lightweight single-flight fallback sync (500ms) in case host skips ontoolresult.
  let versionCheckInFlight = false;
  window.setInterval(() => {
    if (document.visibilityState !== 'visible' || currentDocVersion === 0 || versionCheckInFlight) {
      return;
    }
    versionCheckInFlight = true;
    void app
      .callServerTool({ name: 'app_check_version', arguments: {} })
      .then((res) => {
        const sc = res.structuredContent as {
          docVersion?: number;
          agentBusy?: boolean;
          referenceFocus?: ReferenceFocusState;
        } | undefined;
        if (typeof sc?.agentBusy === 'boolean') {
          setAgentBusy(sc.agentBusy);
        }
        if (typeof sc?.docVersion === 'number' && sc.docVersion !== currentDocVersion) {
          return fetchFullDocument({ playUpdateCue: true, isInitialLoad: false });
        }
        if (sc?.referenceFocus && sc.referenceFocus.seq > lastAppliedFocusSeq) {
          if (sc.referenceFocus.nodeIds.length > 0) {
            playCue('step');
          }
          applyReferenceFocus(sc.referenceFocus, true);
        }
        return undefined;
      })
      .catch(() => {})
      .finally(() => {
        versionCheckInFlight = false;
      });
  }, 500);

  await app.connect();
  applyThemeContext(app.getHostContext());

  if (currentDocVersion === 0) {
    await fetchFullDocument({ playUpdateCue: false, isInitialLoad: true });
  }
}

updateDiffToggleButton();
syncClearDiffButton();

bootstrap().catch((err) => {
  setToast(`Verbindungsfehler: ${err instanceof Error ? err.message : String(err)}`);
});
