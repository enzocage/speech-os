import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import { AttentionTracker, type AttentionMode, type AttentionSnapshot } from './attention.js';
import {
  StatementNetworkView,
  type DocumentTopology,
  type RebirthPhase,
} from './networkView.js';
import { isMarkdownFileName, markdownToHtml } from '../../shared/markdown.js';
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

interface ReferenceFocusGroup {
  index: number;
  nodeIds: string[];
  label?: string;
  quotes?: string[];
}

interface ReferenceFocusState {
  seq: number;
  nodeIds: string[];
  quotes?: string[];
  label?: string;
  groups?: ReferenceFocusGroup[];
  updatedAt: number;
}

interface ResolvedFocusGroup {
  index: number;
  label?: string;
  elements: HTMLElement[];
  primaryEl: HTMLElement;
  cursor: number;
}

interface GenerationMeta {
  id: string;
  generation: number;
  parentId: string | null;
  title: string;
  createdAt: number;
  updatedAt: number;
  docVersion: number;
  blockCount: number;
  rebirthGoal?: string;
}

interface EvolutionChainState {
  activeId: string;
  generations: GenerationMeta[];
}

interface GenerationDocPayload {
  generationId: string;
  generation: number;
  parentId: string | null;
  title: string;
  bodyHtml: string;
  blockCount: number;
  docVersion: number;
}

interface CanvasDocumentPayload {
  focusOnly?: boolean;
  dialogCancelled?: boolean;
  dialogUnavailable?: boolean;
  defaultSavePath?: string;
  docVersion: number;
  generationId?: string;
  generation?: number;
  parentId?: string | null;
  chain?: EvolutionChainState;
  topology?: DocumentTopology | null;
  autoOpenSplit?: boolean;
  autoOpenNetwork?: boolean;
  title: string;
  sourceFile?: string | null;
  driveFileId?: string | null;
  driveFileName?: string | null;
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

interface StageDriveExportPayload {
  stagedPath?: string;
  suggestedFileName?: string;
  bytesWritten?: number;
  docVersion?: number;
  driveFileId?: string | null;
  driveFileName?: string | null;
}

const titleEl = document.getElementById('doc-title')!;
const badgeLiveEl = document.getElementById('badge-live')!;
const revEl = document.getElementById('doc-rev')!;
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
const historyCounterEl = document.getElementById('history-counter')!;
const btnRestoreVersion = document.getElementById('btn-restore-version') as HTMLButtonElement;
const restoreOverlayEl = document.getElementById('restore-overlay')!;
const restoreDialogDescEl = document.getElementById('restore-dialog-desc')!;
const btnRestoreClose = document.getElementById('btn-restore-close') as HTMLButtonElement;
const btnRestoreCancel = document.getElementById('btn-restore-cancel') as HTMLButtonElement;
const btnRestoreConfirm = document.getElementById('btn-restore-confirm') as HTMLButtonElement;
const btnClearDiff = document.getElementById('btn-clear-diff') as HTMLButtonElement;
const btnToggleDiff = document.getElementById('btn-toggle-diff') as HTMLButtonElement;
const btnFontDec = document.getElementById('btn-font-dec') as HTMLButtonElement;
const btnFontReset = document.getElementById('btn-font-reset') as HTMLButtonElement;
const btnFontInc = document.getElementById('btn-font-inc') as HTMLButtonElement;
const btnColDec = document.getElementById('btn-col-dec') as HTMLButtonElement;
const btnColMode = document.getElementById('btn-col-mode') as HTMLButtonElement;
const btnColInc = document.getElementById('btn-col-inc') as HTMLButtonElement;
const columnBackdropEl = document.getElementById('column-backdrop')!;
const columnHandlesEl = document.getElementById('column-handles')!;
const btnToggleSound = document.getElementById('btn-toggle-sound') as HTMLButtonElement;
const btnMode = document.getElementById('btn-mode') as HTMLButtonElement;
const btnClearSel = document.getElementById('btn-clear-sel') as HTMLButtonElement;
const btnClearFocus = document.getElementById('btn-clear-focus') as HTMLButtonElement;
const btnShareChat = document.getElementById('btn-share-chat') as HTMLButtonElement;
const btnTocToggle = document.getElementById('btn-toc-toggle') as HTMLButtonElement;
const btnToggleAllCollapsibles = document.getElementById('btn-toggle-all-collapsibles') as HTMLButtonElement;
const btnRebirth = document.getElementById('btn-rebirth') as HTMLButtonElement;
const btnSplitToggle = document.getElementById('btn-split-toggle') as HTMLButtonElement;
const evolutionBarEl = document.getElementById('evolution-bar')!;
const evolutionChainListEl = document.getElementById('evolution-chain-list')!;
const rebirthPhasePillEl = document.getElementById('rebirth-phase-pill')!;
const btnRebirthRefill = document.getElementById('btn-rebirth-refill') as HTMLButtonElement;
const btnRebirthDialog = document.getElementById('btn-rebirth-dialog') as HTMLButtonElement;
const btnViewText = document.getElementById('btn-view-text') as HTMLButtonElement;
const btnViewNetwork = document.getElementById('btn-view-network') as HTMLButtonElement;
const topoSliderEl = document.getElementById('topo-slider') as HTMLInputElement;
const topoPctLabelEl = document.getElementById('topo-pct-label')!;
const topoPresetBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-topo-preset]'));
const btnExtractNetwork = document.getElementById('btn-extract-network') as HTMLButtonElement;
const networkViewEl = document.getElementById('network-view')!;
const inlineEditBarEl = document.getElementById('inline-edit-bar')!;
const inlineEditBadgeEl = document.getElementById('inline-edit-badge')!;
const btnFmtBold = document.getElementById('btn-fmt-bold') as HTMLButtonElement;
const btnFmtItalic = document.getElementById('btn-fmt-italic') as HTMLButtonElement;
const btnFmtUnderline = document.getElementById('btn-fmt-underline') as HTMLButtonElement;
const btnInlineEditDone = document.getElementById('btn-inline-edit-done') as HTMLButtonElement;
const rebirthBarEl = document.getElementById('rebirth-bar')!;
const rebirthGoalInputEl = document.getElementById('rebirth-goal-input') as HTMLInputElement;
const btnRebirthCreate = document.getElementById('btn-rebirth-create') as HTMLButtonElement;
const btnRebirthCreateDialog = document.getElementById('btn-rebirth-create-dialog') as HTMLButtonElement;
const btnRebirthCancel = document.getElementById('btn-rebirth-cancel') as HTMLButtonElement;
const splitRefPaneEl = document.getElementById('split-ref-pane')!;
const splitRefSelectEl = document.getElementById('split-ref-select') as HTMLSelectElement;
const btnSplitRefCollapse = document.getElementById('btn-split-ref-collapse') as HTMLButtonElement;
const btnSplitClose = document.getElementById('btn-split-close') as HTMLButtonElement;
const splitRefScrollEl = document.getElementById('split-ref-scroll')!;
const splitRefBodyEl = document.getElementById('split-ref-body')!;
const splitResizerEl = document.getElementById('split-resizer')!;
const btnTocClose = document.getElementById('btn-toc-close') as HTMLButtonElement;
const canvasStageEl = document.getElementById('canvas-stage')!;
const tocSidebarEl = document.getElementById('toc-sidebar')!;
const tocListEl = document.getElementById('toc-list')!;
const tocResizerEl = document.getElementById('toc-resizer')!;
const btnSearchToggle = document.getElementById('btn-search-toggle') as HTMLButtonElement;
const btnLoadFile = document.getElementById('btn-load-file') as HTMLButtonElement;
const btnSaveFile = document.getElementById('btn-save-file') as HTMLButtonElement;
const btnSaveAs = document.getElementById('btn-save-as') as HTMLButtonElement;
const btnDriveToggle = document.getElementById('btn-drive-toggle') as HTMLButtonElement;
const driveBarEl = document.getElementById('drive-bar')!;
const driveTargetInputEl = document.getElementById('drive-target-input') as HTMLInputElement;
const btnDriveLoad = document.getElementById('btn-drive-load') as HTMLButtonElement;
const btnDriveSave = document.getElementById('btn-drive-save') as HTMLButtonElement;
const btnDriveClose = document.getElementById('btn-drive-close') as HTMLButtonElement;
const driveStatusRowEl = document.getElementById('drive-status-row')!;
const driveStatusLabelEl = document.getElementById('drive-status-label')!;
const fileInputHtml = document.getElementById('file-input-html') as HTMLInputElement;
const dropOverlay = document.getElementById('drop-overlay')!;
const btnResetDemo = document.getElementById('btn-reset-demo') as HTMLButtonElement;
const btnHelpToggle = document.getElementById('btn-help-toggle') as HTMLButtonElement;
const helpOverlayEl = document.getElementById('help-overlay')!;
const btnHelpClose = document.getElementById('btn-help-close') as HTMLButtonElement;
const searchBarEl = document.getElementById('search-bar')!;
const searchInputEl = document.getElementById('search-input') as HTMLInputElement;
const replaceInputEl = document.getElementById('replace-input') as HTMLInputElement;
const searchCountEl = document.getElementById('search-count')!;
const btnSearchPrev = document.getElementById('btn-search-prev') as HTMLButtonElement;
const btnSearchNext = document.getElementById('btn-search-next') as HTMLButtonElement;
const btnSearchCase = document.getElementById('btn-search-case') as HTMLButtonElement;
const btnSearchWord = document.getElementById('btn-search-word') as HTMLButtonElement;
const btnSearchClose = document.getElementById('btn-search-close') as HTMLButtonElement;
const btnReplaceOne = document.getElementById('btn-replace-one') as HTMLButtonElement;
const btnReplaceAll = document.getElementById('btn-replace-all') as HTMLButtonElement;
const savePathBarEl = document.getElementById('save-path-bar')!;
const savePathInputEl = document.getElementById('save-path-input') as HTMLInputElement;
const btnSavePathConfirm = document.getElementById('btn-save-path-confirm') as HTMLButtonElement;
const btnSavePathCancel = document.getElementById('btn-save-path-cancel') as HTMLButtonElement;
const statView = document.getElementById('stat-view')!;
const statHover = document.getElementById('stat-hover')!;
const statSel = document.getElementById('stat-sel')!;
const statFocus = document.getElementById('stat-focus') as HTMLButtonElement;
const focusGroupsBarEl = document.getElementById('focus-groups-bar')!;
const statToast = document.getElementById('stat-toast')!;
const scrollEl = document.getElementById('canvas-scroll')!;
const bodyEl = document.getElementById('canvas-body')!;
const focusRulerEl = document.getElementById('focus-ruler')!;

type DiffDisplayMode = 'history' | 'always' | 'off';

const app = new App({ name: 'Live HTML Canvas', version: '0.1.0' }, {});
let tracker: AttentionTracker | null = null;
let currentDocVersion = 0;
let currentHistoryIndex = 0;
let currentHistoryTotal = 0;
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
let activeFocusGroups: ResolvedFocusGroup[] = [];
const focusElementMeta = new Map<HTMLElement, { primaryGroup: number; allGroups: number[]; label?: string }>();
let currentSourceFile: string | null = null;
let currentDriveFileId: string | null = null;
let currentDriveFileName: string | null = null;
let localFileHandle: LocalFileHandle | null = null;
let localFileShellHtml: string | null = null;
let dragDepth = 0;
let searchMatchCase = false;
let searchWholeWord = false;
let searchMatchMarks: HTMLElement[] = [];
let searchCurrentIndex = -1;
let currentChain: EvolutionChainState | null = null;
let currentTopology: DocumentTopology | null = null;
let currentViewMode: 'text' | 'network' = 'text';
let currentTopoPercent = 100;
let networkView: StatementNetworkView | null = null;
let currentGenerationId = 'gen-1';
let currentGenerationNum = 1;
let currentParentId: string | null = null;
let splitViewOpen = false;
let splitRefGenId: string | null = null;
let splitWidthPct = 46;
let isInlineEditing = false;
let isSavingInlineEdit = false;
let inlineEditDirty = false;
let inlineEditSyncTimer: number | null = null;
let inlineEditPendingResync = false;
let inlineEditLastSyncedHtml = '';
const INLINE_EDIT_SYNC_DEBOUNCE_MS = 450;
let tocWidthPct = 20;
let activeTocHeadingId: string | null = null;

const VIEW_PREFS_KEY = 'lhc_view_prefs_v1';
const FONT_SCALE_MIN = 0.6;
const FONT_SCALE_MAX = 2.0;
const FONT_SCALE_STEP = 0.1;
const MULTI_COL_AUTO_MIN_SCALE = 0.84;
const MULTI_COL_AUTO_MAX_SCALE = 1.55;
const COL_MIN = 1;
const COL_MAX = 12;
const COL_GAP_PX = 18;
const MIN_COL_WIDTH_PX = 220;
const DEFAULT_COL_WIDTH_PX = 440;

let fontScale = 1.0;
let effectiveFontScale = 1.0;
let fontFitMode: 'auto' | 'manual' = 'auto';
let columnMode: 'auto' | 'manual' = 'auto';
let manualColumns = 1;
let targetColWidthPx = DEFAULT_COL_WIDTH_PX;
let effectiveColumns = 1;
let computedColWidthPx = DEFAULT_COL_WIDTH_PX;
let isDraggingColumnHandle = false;
let isFittingFontScale = false;
let lastObservedScrollWidth = 0;
let lastObservedScrollHeight = 0;
let lastObservedBodyHeight = 0;
let focusRulerViewportEl: HTMLElement | null = null;
let rulerScrollRafPending = false;

function loadViewPrefs(): void {
  try {
    const raw = window.localStorage.getItem(VIEW_PREFS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      fontScale?: number;
      fontFitMode?: 'auto' | 'manual';
      columnMode?: 'auto' | 'manual';
      manualColumns?: number;
      targetColWidthPx?: number;
    };
    if (typeof parsed.fontScale === 'number' && Number.isFinite(parsed.fontScale)) {
      fontScale = Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, Math.round(parsed.fontScale * 10) / 10));
    }
    if (parsed.fontFitMode === 'auto' || parsed.fontFitMode === 'manual') {
      fontFitMode = parsed.fontFitMode;
    }
    if (parsed.columnMode === 'auto' || parsed.columnMode === 'manual') {
      columnMode = parsed.columnMode;
    }
    if (typeof parsed.manualColumns === 'number' && Number.isFinite(parsed.manualColumns)) {
      manualColumns = Math.max(COL_MIN, Math.min(COL_MAX, Math.round(parsed.manualColumns)));
    }
    if (typeof parsed.targetColWidthPx === 'number' && Number.isFinite(parsed.targetColWidthPx)) {
      targetColWidthPx = Math.max(MIN_COL_WIDTH_PX, Math.min(2400, Math.round(parsed.targetColWidthPx)));
    }
  } catch {
    // Ignore storage access errors in sandboxed iframes.
  }
}

function saveViewPrefs(): void {
  try {
    window.localStorage.setItem(
      VIEW_PREFS_KEY,
      JSON.stringify({ fontScale, fontFitMode, columnMode, manualColumns, targetColWidthPx }),
    );
  } catch {
    // Ignore storage access errors in sandboxed iframes.
  }
}

function applyEffectiveFontScaleToDom(): void {
  bodyEl.style.setProperty('--canvas-font-scale', String(effectiveFontScale));
  const pct = Math.round(effectiveFontScale * 100);
  const isAutoMulti = effectiveColumns > 1 && fontFitMode === 'auto';
  btnFontReset.textContent = isAutoMulti ? `Auto ${pct}%` : `${pct}%`;
  btnFontReset.title = isAutoMulti
    ? 'Automatische Schriftgröße für optimale Viewport-Ausnutzung (Klick / Strg+0: Auto-Reset)'
    : 'Textgröße auf Auto / 100 % zurücksetzen (Strg+0)';
  btnFontReset.classList.toggle('btn-accent', fontFitMode === 'manual' && Math.abs(fontScale - 1.0) > 0.001);
  btnFontDec.disabled = effectiveFontScale <= FONT_SCALE_MIN + 0.001;
  btnFontInc.disabled = effectiveFontScale >= FONT_SCALE_MAX - 0.001;
}

function fitMultiColumnFontScale(): void {
  if (effectiveColumns <= 1 || fontFitMode === 'manual' || !bodyEl.childElementCount) {
    effectiveFontScale = fontScale;
    applyEffectiveFontScaleToDom();
    return;
  }

  const availW = scrollEl.clientWidth;
  const availH = scrollEl.clientHeight;
  if (availW < 240 || availH < 180) {
    effectiveFontScale = fontScale;
    applyEffectiveFontScaleToDom();
    return;
  }

  isFittingFontScale = true;
  const prevScrollLeft = scrollEl.scrollLeft;
  columnBackdropEl.hidden = true;
  columnBackdropEl.style.width = '0px';
  try {
    const measureOverflowWidthAt = (scale: number): number => {
      bodyEl.style.setProperty('--canvas-font-scale', scale.toFixed(3));
      return scrollEl.scrollWidth;
    };

    const baseScale = Math.max(MULTI_COL_AUTO_MIN_SCALE, Math.min(MULTI_COL_AUTO_MAX_SCALE, fontScale));
    const baseW = measureOverflowWidthAt(baseScale);

    if (baseW <= availW + 2) {
      // Short/medium document that fits within the visible columns: scale up cleanly while still fitting without horizontal scroll.
      const maxW = measureOverflowWidthAt(MULTI_COL_AUTO_MAX_SCALE);
      if (maxW <= availW + 2) {
        effectiveFontScale = MULTI_COL_AUTO_MAX_SCALE;
      } else {
        let lo = baseScale;
        let hi = MULTI_COL_AUTO_MAX_SCALE;
        for (let i = 0; i < 6; i += 1) {
          const mid = (lo + hi) / 2;
          if (measureOverflowWidthAt(mid) <= availW + 2) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        effectiveFontScale = Math.round(lo * 50) / 50;
      }
    } else if (baseW > availW + 2 && baseW <= availW * 1.38) {
      // Near-fit document: gently scale down within the readable floor if it eliminates the tiny overflow column.
      const minScale = Math.min(baseScale, MULTI_COL_AUTO_MIN_SCALE);
      const minW = measureOverflowWidthAt(minScale);
      if (minW <= availW + 2) {
        let lo = minScale;
        let hi = baseScale;
        for (let i = 0; i < 6; i += 1) {
          const mid = (lo + hi) / 2;
          if (measureOverflowWidthAt(mid) <= availW + 2) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        effectiveFontScale = Math.round(lo * 50) / 50;
      } else {
        effectiveFontScale = baseScale;
      }
    } else {
      // Long document spanning multiple columns: keep comfortable readable size and scroll horizontally across columns.
      effectiveFontScale = baseScale;
    }

    applyEffectiveFontScaleToDom();
    lastObservedBodyHeight = bodyEl.offsetHeight;
    scrollEl.scrollLeft = prevScrollLeft;
  } finally {
    isFittingFontScale = false;
  }
}

function applyFontScale(nextScale: number, save = true, mode: 'auto' | 'manual' = 'manual'): void {
  const clamped = Math.max(FONT_SCALE_MIN, Math.min(FONT_SCALE_MAX, Math.round(nextScale * 10) / 10));
  fontScale = clamped;
  fontFitMode = mode;
  if (mode === 'auto') {
    fitMultiColumnFontScale();
  } else {
    effectiveFontScale = fontScale;
    applyEffectiveFontScaleToDom();
  }
  if (save) {
    saveViewPrefs();
  }
  window.requestAnimationFrame(() => {
    renderColumnHandles();
    renderFocusRuler();
  });
}

function computeAvailableBodyWidth(): number {
  const innerW = scrollEl.clientWidth - 28;
  if (innerW > 120) return innerW;
  const bodyW = bodyEl.clientWidth;
  if (bodyW > 0) return bodyW;
  return Math.max(240, scrollEl.clientWidth - 38);
}

function applyColumnLayout(options?: { save?: boolean; skipHandles?: boolean }): void {
  const prevEffective = effectiveColumns;
  const avail = computeAvailableBodyWidth();
  if (columnMode === 'auto') {
    effectiveColumns = Math.max(
      COL_MIN,
      Math.min(COL_MAX, Math.floor((avail + COL_GAP_PX) / (targetColWidthPx + COL_GAP_PX))),
    );
  } else {
    effectiveColumns = Math.max(COL_MIN, Math.min(COL_MAX, manualColumns));
  }

  const isMulti = effectiveColumns > 1;
  computedColWidthPx = isMulti
    ? (avail - (effectiveColumns - 1) * COL_GAP_PX) / effectiveColumns
    : avail;

  bodyEl.style.setProperty('--canvas-columns', String(effectiveColumns));
  bodyEl.style.setProperty('--canvas-col-gap', `${COL_GAP_PX}px`);
  if (isMulti) {
    // Subtract 1px so CSS column-count:auto reliably resolves to exact effectiveColumns across subpixel widths.
    bodyEl.style.setProperty('--canvas-col-width', `${Math.max(120, computedColWidthPx - 1).toFixed(2)}px`);
  } else {
    bodyEl.style.removeProperty('--canvas-col-width');
  }
  bodyEl.classList.toggle('is-multi-column', isMulti);
  scrollEl.classList.toggle('is-multi-column', isMulti);

  if (isMulti && prevEffective <= 1) {
    scrollEl.scrollTop = 0;
  } else if (!isMulti && prevEffective > 1) {
    scrollEl.scrollLeft = 0;
  }

  btnColMode.textContent = columnMode === 'auto' ? `Auto (${effectiveColumns})` : `${effectiveColumns} Sp.`;
  btnColMode.classList.toggle('btn-accent', columnMode === 'manual');
  btnColDec.disabled = effectiveColumns <= COL_MIN;
  btnColInc.disabled = effectiveColumns >= COL_MAX;

  if (!isDraggingColumnHandle) {
    fitMultiColumnFontScale();
  }

  if (options?.save) {
    saveViewPrefs();
  }
  if (!options?.skipHandles) {
    window.requestAnimationFrame(() => {
      renderColumnHandles();
      renderFocusRuler();
    });
  } else {
    renderColumnBackdrop();
  }
}

function bindColumnHandleDrag(
  handle: HTMLElement,
  dividerIndex: number,
  isEdgeHandle: boolean,
): void {
  handle.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    columnMode = 'auto';
    targetColWidthPx = DEFAULT_COL_WIDTH_PX;
    applyColumnLayout({ save: true });
    setToast('Spaltenbreite auf Auto zurückgesetzt.');
  });

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const scrollRect = scrollEl.getBoundingClientRect();
    const bodyRect = bodyEl.getBoundingClientRect();
    const bodyWidth = Math.max(240, bodyRect.width);
    const bodyOffsetLeft = bodyRect.left - scrollRect.left + scrollEl.scrollLeft;
    const startX = event.clientX;
    const startColWidth = isEdgeHandle
      ? bodyWidth
      : (bodyWidth - (effectiveColumns - 1) * COL_GAP_PX) / effectiveColumns;

    isDraggingColumnHandle = true;
    handle.classList.add('is-dragging');
    document.body.classList.add('is-col-resizing');
    handle.setPointerCapture(event.pointerId);

    const onMove = (moveEvent: PointerEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const desiredWidth = Math.max(
        MIN_COL_WIDTH_PX,
        Math.min(bodyWidth, startColWidth + deltaX / dividerIndex),
      );
      columnMode = 'auto';
      targetColWidthPx = Math.round(desiredWidth);
      applyColumnLayout({ save: false, skipHandles: true });

      const clampedCursorX = Math.max(
        bodyOffsetLeft + MIN_COL_WIDTH_PX * 0.5,
        Math.min(bodyOffsetLeft + bodyWidth, moveEvent.clientX - scrollRect.left + scrollEl.scrollLeft),
      );
      handle.style.left = `${clampedCursorX.toFixed(1)}px`;
      setToast(`Spaltenbreite: ${targetColWidthPx} px · ${effectiveColumns} ${effectiveColumns === 1 ? 'Spalte' : 'Spalten'}`);
    };

    const onUp = (upEvent: PointerEvent) => {
      isDraggingColumnHandle = false;
      handle.classList.remove('is-dragging');
      document.body.classList.remove('is-col-resizing');
      if (handle.hasPointerCapture(upEvent.pointerId)) {
        handle.releasePointerCapture(upEvent.pointerId);
      }
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      saveViewPrefs();
      fitMultiColumnFontScale();
      renderColumnHandles();
      renderFocusRuler();
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });
}

function renderColumnBackdrop(): void {
  columnBackdropEl.innerHTML = '';
  columnBackdropEl.style.width = '0px';
  columnBackdropEl.style.height = '0px';

  if (effectiveColumns < 2) {
    columnBackdropEl.hidden = true;
    return;
  }

  const scrollRect = scrollEl.getBoundingClientRect();
  const bodyRect = bodyEl.getBoundingClientRect();
  if (bodyRect.width < 120) {
    columnBackdropEl.hidden = true;
    return;
  }

  const bodyOffsetLeft = bodyRect.left - scrollRect.left + scrollEl.scrollLeft;
  const bodyOffsetTop = Math.max(0, bodyRect.top - scrollRect.top + scrollEl.scrollTop);
  const actualColW = Math.max(120, (bodyRect.width - (effectiveColumns - 1) * COL_GAP_PX) / effectiveColumns);
  const colStep = actualColW + COL_GAP_PX;
  const contentWidth = Math.max(scrollEl.clientWidth, scrollEl.scrollWidth);
  const contentHeight = Math.max(120, bodyRect.height);

  const totalCols = Math.max(
    effectiveColumns,
    Math.round((contentWidth - bodyOffsetLeft * 2 + COL_GAP_PX) / colStep),
  );

  columnBackdropEl.style.top = `${bodyOffsetTop.toFixed(1)}px`;
  columnBackdropEl.style.width = `${contentWidth}px`;
  columnBackdropEl.style.height = `${contentHeight.toFixed(1)}px`;

  const halfGap = COL_GAP_PX / 2;
  for (let i = 1; i < totalCols; i += 2) {
    const left = bodyOffsetLeft + i * colStep - halfGap;
    const width = actualColW + COL_GAP_PX;
    const stripe = document.createElement('div');
    stripe.className = 'col-backdrop-stripe';
    stripe.style.left = `${left.toFixed(1)}px`;
    stripe.style.width = `${width.toFixed(1)}px`;
    columnBackdropEl.appendChild(stripe);
  }

  columnBackdropEl.hidden = false;
}

function renderColumnHandles(): void {
  if (isDraggingColumnHandle) return;
  columnHandlesEl.innerHTML = '';
  columnHandlesEl.style.width = '0px';
  renderColumnBackdrop();

  const scrollRect = scrollEl.getBoundingClientRect();
  const bodyRect = bodyEl.getBoundingClientRect();
  if (bodyRect.width < 120) return;

  const bodyOffsetLeft = bodyRect.left - scrollRect.left + scrollEl.scrollLeft;

  if (effectiveColumns >= 2) {
    const colW = Math.max(120, computedColWidthPx);
    const colStep = colW + COL_GAP_PX;
    const contentWidth = Math.max(scrollEl.clientWidth, scrollEl.scrollWidth);
    const contentHeight = Math.max(120, scrollEl.clientHeight - 16);
    columnHandlesEl.style.width = `${contentWidth}px`;
    columnHandlesEl.style.height = `${contentHeight}px`;

    const totalCols = Math.max(
      effectiveColumns,
      Math.round((contentWidth - bodyOffsetLeft * 2 + COL_GAP_PX) / colStep),
    );
    const firstVisibleCol = Math.max(0, Math.floor(scrollEl.scrollLeft / colStep));

    for (let i = 1; i < totalCols; i += 1) {
      const x = bodyOffsetLeft + i * colW + (i - 0.5) * COL_GAP_PX;
      const handle = document.createElement('div');
      handle.className = 'col-resizer-handle';
      handle.style.left = `${x.toFixed(1)}px`;
      handle.title = `Spaltenbreite per Maus anpassen (${Math.round(colW)} px · Doppelklick: Auto)`;
      const relativeDivider = Math.max(1, i - firstVisibleCol);
      bindColumnHandleDrag(handle, relativeDivider, false);
      columnHandlesEl.appendChild(handle);
    }
  } else {
    const contentHeight = Math.max(scrollEl.clientHeight, bodyEl.offsetHeight + 24);
    columnHandlesEl.style.width = '';
    columnHandlesEl.style.height = `${contentHeight}px`;
    const bodyWidth = bodyRect.width;
    const edgeHandle = document.createElement('div');
    edgeHandle.className = 'col-resizer-handle is-edge';
    edgeHandle.style.left = `${(bodyOffsetLeft + bodyWidth - 2).toFixed(1)}px`;
    edgeHandle.title = 'Nach links ziehen, um weitere Spalten zu öffnen (Doppelklick: Auto)';
    bindColumnHandleDrag(edgeHandle, 1, true);
    columnHandlesEl.appendChild(edgeHandle);
  }
}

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
  syncActiveTocHeading(snap.activeHeadingId);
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

interface ColumnFragment {
  colIndex: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function getElementColumnFragments(el: HTMLElement): ColumnFragment[] {
  const scrollRect = scrollEl.getBoundingClientRect();
  const bodyRect = bodyEl.getBoundingClientRect();
  const bodyOffsetLeft = bodyRect.left - scrollRect.left + scrollEl.scrollLeft;
  const colStep = Math.max(120, computedColWidthPx) + COL_GAP_PX;

  const rawRects = Array.from(el.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
  const rects = rawRects.length > 0 ? rawRects : [el.getBoundingClientRect()];

  const byCol = new Map<number, ColumnFragment>();
  for (const r of rects) {
    if (r.width <= 0 && r.height <= 0) continue;
    const left = r.left - scrollRect.left + scrollEl.scrollLeft;
    const right = r.right - scrollRect.left + scrollEl.scrollLeft;
    const top = r.top - scrollRect.top;
    const bottom = r.bottom - scrollRect.top;
    const colIndex = Math.max(0, Math.floor((left - bodyOffsetLeft + COL_GAP_PX * 0.5) / colStep));

    const existing = byCol.get(colIndex);
    if (existing) {
      existing.left = Math.min(existing.left, left);
      existing.right = Math.max(existing.right, right);
      existing.top = Math.min(existing.top, top);
      existing.bottom = Math.max(existing.bottom, bottom);
    } else {
      byCol.set(colIndex, { colIndex, left, right, top, bottom });
    }
  }
  return Array.from(byCol.values()).sort((a, b) => a.colIndex - b.colIndex || a.top - b.top);
}

function ensureCollapsibleAncestorsExpanded(target: HTMLElement): void {
  let cursor: HTMLElement | null = target;
  let changed = false;
  while (cursor && cursor !== bodyEl) {
    if (cursor.tagName === 'DETAILS' && !cursor.hasAttribute('open')) {
      cursor.setAttribute('open', '');
      changed = true;
    }
    if (cursor.hasAttribute('data-collapsible') && cursor.getAttribute('data-open') !== 'true') {
      cursor.setAttribute('data-open', 'true');
      const toggle = cursor.querySelector(':scope > [data-collapsible-toggle]');
      toggle?.setAttribute('aria-expanded', 'true');
      changed = true;
    }
    cursor = cursor.parentElement;
  }
  if (changed) {
    syncAllCollapsibleToggleButtons();
  }
}

function scrollTargetIntoView(target: HTMLElement, align: 'start' | 'center' = 'center'): void {
  ensureCollapsibleAncestorsExpanded(target);
  if (effectiveColumns > 1) {
    const frags = getElementColumnFragments(target);
    if (frags.length === 0) return;
    const first = frags[0];
    const last = frags[frags.length - 1];
    const groupWidth = Math.max(0, last.right - first.left);
    const viewWidth = scrollEl.clientWidth;
    let targetLeft: number;
    if (align === 'start') {
      targetLeft = first.left - 18;
    } else if (groupWidth <= viewWidth * 0.85) {
      targetLeft = first.left - (viewWidth - groupWidth) / 2;
    } else {
      targetLeft = first.left - 24;
    }
    scrollEl.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: 'smooth',
    });
    return;
  }
  target.scrollIntoView({ behavior: 'smooth', block: align });
}

function scrollFocusedElementsIntoView(elements: HTMLElement[], primaryEl: HTMLElement | null): void {
  if (elements.length === 0) return;

  if (effectiveColumns > 1) {
    const allFrags = elements.flatMap((el) => getElementColumnFragments(el));
    if (allFrags.length === 0) return;
    const minLeft = Math.min(...allFrags.map((f) => f.left));
    const maxRight = Math.max(...allFrags.map((f) => f.right));
    const groupWidth = Math.max(0, maxRight - minLeft);
    const viewWidth = scrollEl.clientWidth;

    let targetLeft: number;
    if (groupWidth <= viewWidth * 0.88) {
      targetLeft = minLeft - (viewWidth - groupWidth) / 2;
    } else {
      const anchor = primaryEl ?? elements[0];
      const anchorFrags = getElementColumnFragments(anchor);
      const anchorFrag = anchorFrags[0] ?? allFrags[0];
      const anchorW = Math.max(0, anchorFrag.right - anchorFrag.left);
      targetLeft =
        anchorW <= viewWidth * 0.7
          ? anchorFrag.left - (viewWidth - anchorW) / 2
          : anchorFrag.left - 24;
    }
    scrollEl.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: 'smooth',
    });
    return;
  }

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

function syncActiveTocHeading(headingId: string | null): void {
  activeTocHeadingId = headingId;
  if (tocSidebarEl.hidden) return;
  tocListEl.querySelectorAll<HTMLButtonElement>('.toc-item').forEach((btn) => {
    btn.classList.toggle('is-active', Boolean(headingId && btn.dataset.headingId === headingId));
  });
}

function renderToc(): void {
  tocListEl.innerHTML = '';
  const headings = Array.from(
    bodyEl.querySelectorAll<HTMLElement>('h1[data-node-id], h2[data-node-id], h3[data-node-id], h4[data-node-id], h5[data-node-id], h6[data-node-id]'),
  );
  if (headings.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'toc-empty';
    empty.textContent = 'Keine Überschriften vorhanden.';
    tocListEl.appendChild(empty);
    return;
  }

  for (const h of headings) {
    const id = h.getAttribute('data-node-id') ?? '';
    const level = h.tagName.slice(1);
    const text = (h.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!id || !text) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toc-item';
    btn.dataset.headingId = id;
    btn.dataset.level = level;
    btn.textContent = text;
    btn.title = text;
    if (activeTocHeadingId && id === activeTocHeadingId) {
      btn.classList.add('is-active');
    }

    btn.addEventListener('click', () => {
      const target = bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`);
      if (!target) return;
      scrollTargetIntoView(target, 'start');
      target.classList.remove('is-ref-animate');
      void target.offsetWidth;
      target.classList.add('is-ref-animate');
      window.setTimeout(() => target.classList.remove('is-ref-animate'), 1400);
      syncActiveTocHeading(id);
    });

    tocListEl.appendChild(btn);
  }
}

function applyTocWidth(pct: number): void {
  tocWidthPct = Math.max(12, Math.min(55, pct));
  tocSidebarEl.style.width = `${tocWidthPct.toFixed(2)}%`;
}

function setTocOpen(open: boolean): void {
  tocSidebarEl.hidden = !open;
  tocResizerEl.hidden = !open;
  btnTocToggle.classList.toggle('btn-accent', open);
  if (open) {
    applyTocWidth(tocWidthPct);
    renderToc();
    syncActiveTocHeading(activeTocHeadingId);
  }
  window.requestAnimationFrame(() => {
    applyColumnLayout({ save: false });
    renderFocusRuler();
  });
}

function syncHorizontalFocusRulerViewport(): void {
  if (!focusRulerViewportEl || effectiveColumns <= 1 || focusRulerEl.hidden) return;
  const totalWidth = Math.max(1, scrollEl.scrollWidth);
  const leftPct = Math.max(0, Math.min(100, (scrollEl.scrollLeft / totalWidth) * 100));
  const widthPct = Math.max(2, Math.min(100 - leftPct, (scrollEl.clientWidth / totalWidth) * 100));
  focusRulerViewportEl.style.left = `${leftPct.toFixed(2)}%`;
  focusRulerViewportEl.style.width = `${widthPct.toFixed(2)}%`;
}

function renderFocusRuler(): void {
  focusRulerEl.innerHTML = '';
  focusRulerViewportEl = null;
  const hasSearchMatches = !searchBarEl.hidden && searchMatchMarks.length > 0;
  const targets = hasSearchMatches ? searchMatchMarks : activeFocusElements;
  if (targets.length === 0) {
    focusRulerEl.hidden = true;
    focusRulerEl.classList.remove('is-horizontal');
    scrollEl.classList.remove('has-focus-ruler');
    return;
  }

  if (effectiveColumns > 1) {
    // 2D horizontal multi-column minimap ruler docked above the horizontal scrollbar.
    focusRulerEl.classList.add('is-horizontal');
    scrollEl.classList.add('has-focus-ruler');

    const stageRect = canvasStageEl.getBoundingClientRect();
    const scrollRect = scrollEl.getBoundingClientRect();
    const leftOffset = Math.max(10, scrollRect.left - stageRect.left + 12);
    const rightOffset = Math.max(10, stageRect.right - scrollRect.right + 12);
    const sbHeight = Math.max(0, scrollEl.offsetHeight - scrollEl.clientHeight);
    focusRulerEl.style.left = `${leftOffset.toFixed(1)}px`;
    focusRulerEl.style.right = `${rightOffset.toFixed(1)}px`;
    focusRulerEl.style.bottom = `${sbHeight + 4}px`;

    const totalWidth = Math.max(1, scrollEl.scrollWidth);
    const colHeight = Math.max(1, scrollEl.clientHeight - 36);
    const bodyRect = bodyEl.getBoundingClientRect();
    const bodyOffsetLeft = bodyRect.left - scrollRect.left + scrollEl.scrollLeft;
    const colStep = Math.max(120, computedColWidthPx) + COL_GAP_PX;
    const totalCols = Math.max(
      effectiveColumns,
      Math.round((totalWidth - bodyOffsetLeft * 2 + COL_GAP_PX) / colStep),
    );

    const vpEl = document.createElement('div');
    vpEl.className = 'focus-ruler-viewport';
    focusRulerEl.appendChild(vpEl);
    focusRulerViewportEl = vpEl;
    syncHorizontalFocusRulerViewport();

    for (let c = 1; c < totalCols; c += 1) {
      const sepX = bodyOffsetLeft + c * computedColWidthPx + (c - 0.5) * COL_GAP_PX;
      const sepPct = (sepX / totalWidth) * 100;
      if (sepPct <= 1 || sepPct >= 99) continue;
      const sep = document.createElement('div');
      sep.className = 'focus-ruler-col-sep';
      sep.style.left = `${sepPct.toFixed(2)}%`;
      focusRulerEl.appendChild(sep);
    }

    targets.forEach((el, idx) => {
      const frags = getElementColumnFragments(el);
      const isPrimary = hasSearchMatches
        ? idx === searchCurrentIndex
        : el === activePrimaryFocusEl;
      const nodeId =
        el.getAttribute('data-node-id') ??
        el.closest('[data-node-id]')?.getAttribute('data-node-id') ??
        '';
      const preview = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

      for (const frag of frags) {
        const leftPct = Math.max(0, Math.min(98.8, (frag.left / totalWidth) * 100));
        const widthPct = Math.max(0.8, Math.min(100 - leftPct, ((frag.right - frag.left) / totalWidth) * 100));
        const topPct = Math.max(4, Math.min(78, (frag.top / colHeight) * 100));
        const heightPct = Math.max(18, Math.min(96 - topPct, ((frag.bottom - frag.top) / colHeight) * 100));

        const tick = document.createElement('button');
        tick.type = 'button';
        tick.className = hasSearchMatches ? 'focus-ruler-tick is-search' : 'focus-ruler-tick';
        const groupMeta = !hasSearchMatches ? focusElementMeta.get(el) : undefined;
        if (groupMeta) {
          tick.setAttribute('data-ref-group', String(groupMeta.primaryGroup));
        }
        if (isPrimary) {
          tick.classList.add('is-primary');
        }
        tick.style.left = `${leftPct.toFixed(2)}%`;
        tick.style.width = `${widthPct.toFixed(2)}%`;
        tick.style.top = `${topPct.toFixed(2)}%`;
        tick.style.height = `${heightPct.toFixed(2)}%`;

        const colLabel = `Sp. ${frag.colIndex + 1}`;
        const groupPrefix = groupMeta
          ? `#${groupMeta.allGroups.join(', #')}${groupMeta.label ? ` (${groupMeta.label})` : ''} · `
          : '';
        tick.title = hasSearchMatches
          ? `${colLabel} · Treffer ${idx + 1}/${targets.length}${nodeId ? ` (${nodeId})` : ''}: ${preview}`
          : preview
            ? `${groupPrefix}${colLabel} · ${nodeId}: ${preview}`
            : `${groupPrefix}${colLabel} · ${nodeId}`;
        tick.setAttribute(
          'aria-label',
          hasSearchMatches
            ? `Springe zu Treffer ${idx + 1} in Spalte ${frag.colIndex + 1}`
            : `Springe zu ${nodeId} in Spalte ${frag.colIndex + 1}`,
        );

        tick.addEventListener('click', (event) => {
          event.stopPropagation();
          if (hasSearchMatches) {
            selectSearchMatch(idx, true);
            return;
          }
          activeFocusCursor = idx;
          scrollFocusedElementsIntoView([el], el);
          el.classList.remove('is-ref-animate');
          void el.offsetWidth;
          el.classList.add('is-ref-animate');
          window.setTimeout(() => el.classList.remove('is-ref-animate'), 1500);
        });

        focusRulerEl.appendChild(tick);
      }
    });

    focusRulerEl.hidden = false;
    return;
  }

  // Classic 1-column vertical focus ruler along the right scrollbar.
  focusRulerEl.classList.remove('is-horizontal');
  scrollEl.classList.remove('has-focus-ruler');
  focusRulerEl.style.left = '';
  focusRulerEl.style.bottom = '';

  const totalHeight = Math.max(1, scrollEl.scrollHeight);
  const scrollRect = scrollEl.getBoundingClientRect();
  const sbWidth = Math.max(0, scrollEl.offsetWidth - scrollEl.clientWidth);
  focusRulerEl.style.right = `${sbWidth + 2}px`;

  targets.forEach((el, idx) => {
    const rect = el.getBoundingClientRect();
    const docTop = rect.top - scrollRect.top + scrollEl.scrollTop;
    const topPct = Math.max(0, Math.min(98.5, (docTop / totalHeight) * 100));
    const heightPct = Math.max(0.9, Math.min(100 - topPct, (rect.height / totalHeight) * 100));

    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = hasSearchMatches ? 'focus-ruler-tick is-search' : 'focus-ruler-tick';
    const groupMeta = !hasSearchMatches ? focusElementMeta.get(el) : undefined;
    if (groupMeta) {
      tick.setAttribute('data-ref-group', String(groupMeta.primaryGroup));
    }
    const isPrimary = hasSearchMatches
      ? idx === searchCurrentIndex
      : el === activePrimaryFocusEl;
    if (isPrimary) {
      tick.classList.add('is-primary');
    }
    tick.style.top = `${topPct.toFixed(2)}%`;
    tick.style.height = `${heightPct.toFixed(2)}%`;

    const nodeId = el.getAttribute('data-node-id') ?? el.closest('[data-node-id]')?.getAttribute('data-node-id') ?? '';
    const preview = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const groupPrefix = groupMeta
      ? `#${groupMeta.allGroups.join(', #')}${groupMeta.label ? ` (${groupMeta.label})` : ''} · `
      : '';
    tick.title = hasSearchMatches
      ? `Treffer ${idx + 1}/${targets.length}${nodeId ? ` (${nodeId})` : ''}: ${preview}`
      : preview
        ? `${groupPrefix}${nodeId}: ${preview}`
        : `${groupPrefix}${nodeId}`;
    tick.setAttribute('aria-label', hasSearchMatches ? `Springe zu Treffer ${idx + 1}` : `Springe zu ${nodeId}`);

    tick.addEventListener('click', (event) => {
      event.stopPropagation();
      if (hasSearchMatches) {
        selectSearchMatch(idx, true);
        return;
      }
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

function unwrapSearchMarks(): void {
  bodyEl.querySelectorAll('mark[data-search-mark="true"]').forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });
  searchMatchMarks = [];
}

function updateSearchControlsUi(): void {
  const count = searchMatchMarks.length;
  const query = searchInputEl.value;
  if (!query) {
    searchCountEl.textContent = '0 Treffer';
  } else if (count === 0) {
    searchCountEl.textContent = '0 Treffer';
  } else {
    const currentDisplay = searchCurrentIndex >= 0 ? searchCurrentIndex + 1 : 1;
    searchCountEl.textContent = `${currentDisplay} / ${count}`;
  }
  btnSearchPrev.disabled = count === 0;
  btnSearchNext.disabled = count === 0;
  btnReplaceOne.disabled = count === 0;
  btnReplaceAll.disabled = count === 0;
  btnSearchCase.classList.toggle('btn-accent', searchMatchCase);
  btnSearchCase.classList.toggle('btn-subtle', !searchMatchCase);
  btnSearchWord.classList.toggle('btn-accent', searchWholeWord);
  btnSearchWord.classList.toggle('btn-subtle', !searchWholeWord);
}

function selectSearchMatch(index: number, shouldScroll: boolean): void {
  if (searchMatchMarks.length === 0) {
    searchCurrentIndex = -1;
    updateSearchControlsUi();
    renderFocusRuler();
    return;
  }
  const normalized = ((index % searchMatchMarks.length) + searchMatchMarks.length) % searchMatchMarks.length;
  searchMatchMarks.forEach((mark, i) => {
    mark.classList.toggle('is-current', i === normalized);
  });
  searchCurrentIndex = normalized;
  updateSearchControlsUi();
  renderFocusRuler();
  if (shouldScroll) {
    scrollTargetIntoView(searchMatchMarks[normalized], 'center');
  }
}

function runLiveSearch(options?: { preserveIndex?: number; shouldScroll?: boolean }): void {
  unwrapSearchMarks();
  const query = searchInputEl.value;
  if (!query || searchBarEl.hidden) {
    searchCurrentIndex = -1;
    updateSearchControlsUi();
    renderFocusRuler();
    return;
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, searchMatchCase ? 'gu' : 'giu');
  const isWordChar = (ch: string | undefined): boolean => Boolean(ch && /[\p{L}\p{N}_]/u.test(ch));

  const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    if (
      node.nodeType === Node.TEXT_NODE &&
      node.parentElement &&
      !node.parentElement.closest('[data-diff-ui], [data-diff-ghost], mark[data-search-mark="true"]')
    ) {
      textNodes.push(node as Text);
    }
    node = walker.nextNode();
  }

  const marks: HTMLElement[] = [];
  for (const textNode of textNodes) {
    const value = textNode.nodeValue ?? '';
    if (!value) continue;
    regex.lastIndex = 0;
    const ranges: Array<{ start: number; end: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = regex.exec(value)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (searchWholeWord) {
        const prev = start > 0 ? value[start - 1] : undefined;
        const next = end < value.length ? value[end] : undefined;
        if (isWordChar(prev) || isWordChar(next)) continue;
      }
      ranges.push({ start, end });
    }
    if (ranges.length === 0) continue;

    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const r of ranges) {
      if (r.start > cursor) {
        frag.appendChild(document.createTextNode(value.slice(cursor, r.start)));
      }
      const mark = document.createElement('mark');
      mark.className = 'search-match';
      mark.setAttribute('data-search-mark', 'true');
      mark.textContent = value.slice(r.start, r.end);
      frag.appendChild(mark);
      marks.push(mark);
      cursor = r.end;
    }
    if (cursor < value.length) {
      frag.appendChild(document.createTextNode(value.slice(cursor)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  searchMatchMarks = marks;
  if (marks.length === 0) {
    searchCurrentIndex = -1;
    updateSearchControlsUi();
    renderFocusRuler();
    return;
  }

  const targetIdx =
    typeof options?.preserveIndex === 'number'
      ? Math.min(options.preserveIndex, marks.length - 1)
      : 0;
  selectSearchMatch(targetIdx, options?.shouldScroll ?? true);
}

function openSearchBar(focusReplace = false): void {
  searchBarEl.hidden = false;
  btnSearchToggle.classList.add('btn-accent');
  const selectedText = window.getSelection()?.toString().trim() ?? '';
  if (selectedText && selectedText.length <= 80 && !selectedText.includes('\n')) {
    searchInputEl.value = selectedText;
  }
  runLiveSearch({ shouldScroll: true });
  if (focusReplace) {
    replaceInputEl.focus();
    replaceInputEl.select();
  } else {
    searchInputEl.focus();
    searchInputEl.select();
  }
}

function closeSearchBar(): void {
  if (searchBarEl.hidden) return;
  searchBarEl.hidden = true;
  btnSearchToggle.classList.remove('btn-accent');
  unwrapSearchMarks();
  searchCurrentIndex = -1;
  updateSearchControlsUi();
  renderFocusRuler();
}

async function executeSearchReplace(replaceAll: boolean): Promise<void> {
  const query = searchInputEl.value;
  if (!query || searchMatchMarks.length === 0) return;

  const replacement = replaceInputEl.value;
  const occurrenceIndex = Math.max(0, searchCurrentIndex);
  const result = await app.callServerTool({
    name: 'app_ui_command',
    arguments: {
      command: 'replace_text',
      query,
      replacement,
      matchCase: searchMatchCase,
      wholeWord: searchWholeWord,
      replaceAll,
      occurrenceIndex,
    },
  });
  if (result.isError) {
    setToast('Ersetzen fehlgeschlagen.');
    return;
  }
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    playCue('done');
    applyDocumentPayload(payload);
    if (!searchBarEl.hidden) {
      runLiveSearch({ preserveIndex: replaceAll ? 0 : occurrenceIndex, shouldScroll: !replaceAll });
    }
  }
}

function syncReferenceFocusUi(): void {
  const hasFocus = activeFocusElements.length > 0;
  btnClearFocus.hidden = !hasFocus;
  focusGroupsBarEl.innerHTML = '';

  if (!hasFocus) {
    statFocus.hidden = true;
    focusGroupsBarEl.hidden = true;
    renderFocusRuler();
    return;
  }

  if (activeFocusGroups.length > 0) {
    statFocus.hidden = true;
    focusGroupsBarEl.hidden = false;
    for (const group of activeFocusGroups) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'focus-group-chip';
      chip.setAttribute('data-ref-group', String(group.index));
      const nodeList = group.elements
        .map((el) => el.getAttribute('data-node-id'))
        .filter(Boolean)
        .join(', ');
      chip.title = `#${group.index}${group.label ? ` ${group.label}` : ''} (${nodeList}) — Klicken zum Springen`;

      const numSpan = document.createElement('span');
      numSpan.className = 'focus-group-num';
      numSpan.textContent = String(group.index);
      chip.appendChild(numSpan);

      const labelSpan = document.createElement('span');
      labelSpan.className = 'focus-group-label';
      labelSpan.textContent = group.label || nodeList || `Bereich ${group.index}`;
      chip.appendChild(labelSpan);

      chip.addEventListener('click', (event) => {
        event.stopPropagation();
        if (group.elements.length === 0) return;
        const target = group.elements[group.cursor % group.elements.length];
        group.cursor = (group.cursor + 1) % group.elements.length;
        scrollFocusedElementsIntoView(group.elements, target);
        target.classList.remove('is-ref-animate');
        void target.offsetWidth;
        target.classList.add('is-ref-animate');
        window.setTimeout(() => target.classList.remove('is-ref-animate'), 1500);
      });

      focusGroupsBarEl.appendChild(chip);
    }
    renderFocusRuler();
    return;
  }

  focusGroupsBarEl.hidden = true;
  statFocus.hidden = false;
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
    el.removeAttribute('data-ref-group');
  });
  activeFocusElements = [];
  activePrimaryFocusEl = null;
  activeFocusCursor = 0;
  activeFocusGroups = [];
  focusElementMeta.clear();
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

  const hasGroups = Array.isArray(focus.groups) && focus.groups.length > 0;
  if (!hasGroups && (!focus.nodeIds || focus.nodeIds.length === 0)) {
    return;
  }

  const allDomNodes = Array.from(bodyEl.querySelectorAll<HTMLElement>('[data-node-id]'));
  const elById = new Map<string, HTMLElement>();
  for (const el of allDomNodes) {
    const id = el.getAttribute('data-node-id');
    if (id) elById.set(id, el);
  }

  if (hasGroups && focus.groups) {
    const resolvedGroups: ResolvedFocusGroup[] = [];
    const matchedSet = new Set<HTMLElement>();

    for (const g of focus.groups.slice(0, 10)) {
      const groupEls: HTMLElement[] = [];
      const groupElSet = new Set<HTMLElement>();
      for (const id of g.nodeIds) {
        const el = elById.get(id);
        if (el && !groupElSet.has(el)) {
          groupElSet.add(el);
          groupEls.push(el);
          matchedSet.add(el);
        }
      }
      if (groupEls.length === 0) continue;

      const primaryEl = groupEls[0];
      resolvedGroups.push({
        index: g.index,
        label: g.label,
        elements: groupEls,
        primaryEl,
        cursor: 0,
      });

      for (const el of groupEls) {
        const existing = focusElementMeta.get(el);
        if (existing) {
          if (!existing.allGroups.includes(g.index)) {
            existing.allGroups.push(g.index);
          }
        } else {
          focusElementMeta.set(el, {
            primaryGroup: g.index,
            allGroups: [g.index],
            label: g.label,
          });
        }
      }
    }

    if (resolvedGroups.length === 0) {
      syncReferenceFocusUi();
      return;
    }

    const matched = allDomNodes.filter((el) => matchedSet.has(el));
    const firstGroup = resolvedGroups[0];
    activeFocusGroups = resolvedGroups;
    activeFocusElements = matched;
    activePrimaryFocusEl = firstGroup.primaryEl;
    activeFocusCursor = Math.max(0, matched.indexOf(firstGroup.primaryEl));

    const primaryElSet = new Set(resolvedGroups.map((g) => g.primaryEl));
    for (const el of matched) {
      const meta = focusElementMeta.get(el);
      if (!meta) continue;
      el.classList.add('is-ref-focused');
      el.setAttribute('data-ref-group', String(meta.primaryGroup));
      const numPrefix = meta.allGroups.map((n) => `#${n}`).join(' · ');
      const isGroupPrimary = primaryElSet.has(el);
      if (isGroupPrimary) {
        el.classList.add('is-ref-primary');
        const shortLabel = meta.label && meta.label.length <= 36 ? ` ${meta.label}` : '';
        el.setAttribute('data-ref-badge', `${numPrefix}${shortLabel}`);
      } else {
        el.setAttribute('data-ref-badge', numPrefix);
      }
      if (shouldScroll) {
        void el.offsetWidth;
        el.classList.add('is-ref-animate');
        window.setTimeout(() => el.classList.remove('is-ref-animate'), 1500);
      }
    }

    // Apply per-group quotes and global quotes.
    for (const g of focus.groups.slice(0, 10)) {
      if (!g.quotes || g.quotes.length === 0) continue;
      for (const id of g.nodeIds) {
        const el = elById.get(id);
        if (el) highlightQuotesInElement(el, g.quotes);
      }
    }
    if (focus.quotes && focus.quotes.length > 0) {
      for (const el of matched) {
        highlightQuotesInElement(el, focus.quotes);
      }
    }

    syncReferenceFocusUi();

    if (shouldScroll) {
      scrollFocusedElementsIntoView(firstGroup.elements, firstGroup.primaryEl);
      setToast(
        focus.label
          ? `Fokus (${resolvedGroups.length} Bereiche): ${focus.label}`
          : `${resolvedGroups.length} Fokus-Bereiche hervorgehoben.`,
      );
    }
    return;
  }

  // Classic single-group focus (backwards-compatible).
  const idSet = new Set(focus.nodeIds);
  const matched = allDomNodes.filter((el) => {
    const id = el.getAttribute('data-node-id');
    return Boolean(id && idSet.has(id));
  });

  if (matched.length === 0) {
    syncReferenceFocusUi();
    return;
  }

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
    if (focusTarget) {
      scrollTargetIntoView(focusTarget, 'center');
    }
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

  if (currentDriveFileId) {
    driveStatusRowEl.hidden = false;
    driveStatusLabelEl.textContent = `Google Drive verknüpft: ${currentDriveFileName || currentDriveFileId} (${currentDriveFileId})`;
    btnDriveSave.textContent = 'Auf Drive aktualisieren';
    btnDriveToggle.classList.add('btn-accent');
  } else {
    driveStatusRowEl.hidden = true;
    driveStatusLabelEl.textContent = '';
    btnDriveSave.textContent = 'Auf Drive speichern';
    btnDriveToggle.classList.toggle('btn-accent', !driveBarEl.hidden);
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
  if (payload.driveFileId !== undefined) {
    currentDriveFileId = payload.driveFileId ?? null;
    currentDriveFileName = payload.driveFileName ?? null;
  }
  if (currentSourceFile) {
    localFileHandle = null;
    localFileShellHtml = null;
  }

  if (payload.chain) {
    currentChain = payload.chain;
    currentGenerationId = payload.generationId ?? payload.chain.activeId;
    const activeMeta = payload.chain.generations.find((g) => g.id === currentGenerationId);
    currentGenerationNum = payload.generation ?? activeMeta?.generation ?? 1;
    currentParentId = payload.parentId !== undefined ? payload.parentId : (activeMeta?.parentId ?? null);
  }
  if (payload.topology !== undefined) {
    currentTopology = payload.topology ?? null;
  }
  renderEvolutionBar();
  syncTopologyControlsUi();

  titleEl.textContent = payload.title || 'Live HTML Canvas';
  updateFileStatusUi();
  revEl.textContent =
    currentChain && currentChain.generations.length > 1
      ? `Gen ${currentGenerationNum} · Rev. ${payload.docVersion}`
      : `Rev. ${payload.docVersion}`;
  btnUndo.disabled = !payload.canUndo;
  btnRedo.disabled = !payload.canRedo;
  btnRestoreVersion.hidden = !payload.canRedo;
  if (!payload.canRedo && !restoreOverlayEl.hidden) {
    setRestoreDialogOpen(false);
  }
  if (typeof payload.historyIndex === 'number' && typeof payload.historyTotal === 'number') {
    currentHistoryIndex = payload.historyIndex;
    currentHistoryTotal = payload.historyTotal;
    historyCounterEl.textContent = `${payload.historyIndex} / ${payload.historyTotal}`;
  }
  if (payload.reason) {
    setToast(payload.reason);
  }

  clearUpdatingIndicators();

  if (typeof payload.bodyHtml === 'string') {
    bodyEl.innerHTML = payload.bodyHtml;
    enhanceModuleCollapsibles();
    applyTextTopologyFilter();
    scrollEl.scrollTop = prevScrollTop;
    renderToc();
    applyColumnLayout({ save: false });
  }
  networkView?.setData(currentTopology, currentTopoPercent);
  if (payload.autoOpenNetwork) {
    setViewMode('network');
  }

  if (payload.autoOpenSplit && currentParentId) {
    void openSplitView(currentParentId);
  } else if (splitViewOpen) {
    // Refresh left reference pane if the selected reference generation changed or matches active.
    const desiredRef =
      splitRefGenId && splitRefGenId !== currentGenerationId
        ? splitRefGenId
        : currentParentId ||
          currentChain?.generations.find((g) => g.id !== currentGenerationId)?.id ||
          null;
    if (desiredRef) {
      void loadSplitReferenceGeneration(desiredRef);
    } else {
      closeSplitView();
    }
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
      scrollTargetIntoView(firstTarget, 'center');
    }
  }

  if (payload.referenceFocus) {
    const isNewFocus = payload.referenceFocus.seq > lastAppliedFocusSeq;
    applyReferenceFocus(payload.referenceFocus, !isInitialLoad && isNewFocus);
  }

  if (!searchBarEl.hidden && searchInputEl.value) {
    runLiveSearch({ preserveIndex: Math.max(0, searchCurrentIndex), shouldScroll: false });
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
  command: 'undo' | 'redo' | 'restore_version' | 'set_mode' | 'reload_file' | 'save_file' | 'reset_demo',
  mode?: AttentionMode,
): Promise<void> {
  if (command === 'undo' || command === 'redo') {
    playCue('step');
  } else if (command === 'restore_version') {
    playCue('done');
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
    if (command === 'restore_version') {
      dismissActiveDiff(false);
      dismissReferenceFocus(false, false);
      tracker?.clearSelection();
      if (!searchBarEl.hidden) {
        closeSearchBar();
      } else {
        unwrapSearchMarks();
      }
    }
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

function setRestoreDialogOpen(open: boolean): void {
  restoreOverlayEl.hidden = !open;
  if (open) {
    restoreDialogDescEl.textContent = `Möchtest du diesen älteren Stand (Schritt ${currentHistoryIndex} / ${currentHistoryTotal}) als neue Zwischenversion in die Historie übernehmen?`;
    btnRestoreConfirm.focus();
  }
}

btnRestoreVersion.addEventListener('click', () => {
  if (!btnRestoreVersion.hidden) {
    setRestoreDialogOpen(true);
  }
});

btnRestoreClose.addEventListener('click', () => {
  setRestoreDialogOpen(false);
});

btnRestoreCancel.addEventListener('click', () => {
  setRestoreDialogOpen(false);
});

restoreOverlayEl.addEventListener('click', (event) => {
  if (event.target === restoreOverlayEl) {
    setRestoreDialogOpen(false);
  }
});

btnRestoreConfirm.addEventListener('click', () => {
  setRestoreDialogOpen(false);
  void runUiCommand('restore_version');
});

btnClearDiff.addEventListener('click', () => {
  dismissActiveDiff(true);
});

btnToggleDiff.addEventListener('click', () => {
  diffMode = diffMode === 'history' ? 'always' : diffMode === 'always' ? 'off' : 'history';
  updateDiffToggleButton();
  renderDiffOverlays(latestDiff, false);
});

btnFontDec.addEventListener('click', () => {
  applyFontScale(Math.round(effectiveFontScale * 10) / 10 - FONT_SCALE_STEP, true, 'manual');
  setToast(`Textgröße: ${Math.round(effectiveFontScale * 100)} %`);
});

btnFontInc.addEventListener('click', () => {
  applyFontScale(Math.round(effectiveFontScale * 10) / 10 + FONT_SCALE_STEP, true, 'manual');
  setToast(`Textgröße: ${Math.round(effectiveFontScale * 100)} %`);
});

btnFontReset.addEventListener('click', () => {
  applyFontScale(1.0, true, 'auto');
  setToast(
    effectiveColumns > 1
      ? `Textgröße: Auto (${Math.round(effectiveFontScale * 100)} %)`
      : 'Textgröße: 100 %',
  );
});

btnColDec.addEventListener('click', () => {
  const nextCols = Math.max(COL_MIN, effectiveColumns - 1);
  columnMode = 'manual';
  manualColumns = nextCols;
  applyColumnLayout({ save: true });
  setToast(`Spalten: ${nextCols}`);
});

btnColInc.addEventListener('click', () => {
  const nextCols = Math.min(COL_MAX, effectiveColumns + 1);
  columnMode = 'manual';
  manualColumns = nextCols;
  applyColumnLayout({ save: true });
  setToast(`Spalten: ${nextCols}`);
});

btnColMode.addEventListener('click', () => {
  columnMode = 'auto';
  targetColWidthPx = DEFAULT_COL_WIDTH_PX;
  applyColumnLayout({ save: true });
  setToast(`Spalten: Auto (${effectiveColumns})`);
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
  scrollTargetIntoView(target, 'center');
  target.classList.remove('is-ref-animate');
  void target.offsetWidth;
  target.classList.add('is-ref-animate');
  window.setTimeout(() => target.classList.remove('is-ref-animate'), 1500);
});

async function loadHtmlContentFromDisk(
  rawContent: string,
  fileName: string,
  handle: LocalFileHandle | null,
  mimeType?: string,
): Promise<void> {
  const isMarkdown = isMarkdownFileName(fileName, mimeType);
  let htmlToLoad = rawContent;
  let titleToLoad = fileName.replace(/\.(html?|xhtml)$/i, '').trim() || fileName;

  if (isMarkdown) {
    try {
      const converted = markdownToHtml(rawContent, fileName);
      htmlToLoad = converted.html;
      titleToLoad = converted.title;
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Markdown-Datei konnte nicht konvertiert werden.');
      return;
    }
  }

  const result = await app.callServerTool({
    name: 'app_ui_command',
    arguments: {
      command: 'load_html',
      html: htmlToLoad,
      title: titleToLoad,
    },
  });
  if (result.isError) {
    setToast(isMarkdown ? 'Markdown-Datei konnte nicht geladen werden.' : 'HTML-Datei konnte nicht geladen werden.');
    return;
  }
  localFileHandle = isMarkdown ? null : handle;
  localFileShellHtml = isMarkdown ? null : rawContent;
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    playCue('done');
    applyDocumentPayload(payload);
    setToast(isMarkdown ? `Markdown importiert: ${fileName}` : `Geladen: ${fileName}`);
  }
}

function openSavePathBar(defaultPath: string): void {
  savePathBarEl.hidden = false;
  savePathInputEl.value = defaultPath;
  savePathInputEl.focus();
  savePathInputEl.select();
}

function closeSavePathBar(): void {
  savePathBarEl.hidden = true;
}

async function saveToDiskPath(filePath: string): Promise<void> {
  const trimmed = filePath.trim();
  if (!trimmed) {
    setToast('Bitte einen gültigen Dateipfad angeben.');
    return;
  }
  const result = await app.callServerTool({
    name: 'app_ui_command',
    arguments: { command: 'save_file', filePath: trimmed },
  });
  if (result.isError) {
    setToast('Speichern auf Festplatte fehlgeschlagen.');
    return;
  }
  closeSavePathBar();
  const payload = result.structuredContent as CanvasDocumentPayload | undefined;
  playCue('done');
  if (payload) {
    applyDocumentPayload(payload);
  } else {
    setToast(`Gespeichert: ${trimmed}`);
  }
}

async function handleLoadFileClick(): Promise<void> {
  setToast('Öffne Dateiauswahl…');
  try {
    const result = await app.callServerTool({
      name: 'app_ui_command',
      arguments: { command: 'load_file_dialog' },
    });
    const payload = result.structuredContent as CanvasDocumentPayload | undefined;
    if (payload?.dialogCancelled) {
      setToast('Öffnen abgebrochen.');
      return;
    }
    if (!result.isError && payload && !payload.dialogUnavailable && typeof payload.bodyHtml === 'string') {
      playCue('done');
      applyDocumentPayload(payload);
      return;
    }
  } catch {
    // Fall back to browser file picker below.
  }

  const pickerWindow = window as WindowWithFilePickers;
  if (typeof pickerWindow.showOpenFilePicker === 'function') {
    try {
      const handles = await pickerWindow.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'HTML- & Markdown-Dateien',
            accept: {
              'text/html': ['.html', '.htm'],
              'text/markdown': ['.md', '.markdown'],
            },
          },
        ],
      });
      const handle = handles[0];
      if (!handle) return;
      const file = await handle.getFile();
      const text = await file.text();
      await loadHtmlContentFromDisk(text, file.name, handle, file.type);
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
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
  // 1. Direct server-side save when a local sourceFile path is already bound.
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

  // 2. Native OS Save-As dialog executed by the MCP server (works reliably inside sandboxed iframes!).
  setToast('Öffne Speichern-Dialog…');
  try {
    const dialogRes = await app.callServerTool({
      name: 'app_ui_command',
      arguments: { command: 'save_file_dialog' },
    });
    const payload = dialogRes.structuredContent as CanvasDocumentPayload | undefined;
    if (payload?.dialogCancelled) {
      setToast('Speichern abgebrochen.');
      return;
    }
    if (!dialogRes.isError && payload && !payload.dialogUnavailable && payload.sourceFile) {
      playCue('done');
      applyDocumentPayload(payload);
      return;
    }
    if (payload?.dialogUnavailable) {
      openSavePathBar(payload.defaultSavePath || 'document.html');
      setToast('Bitte Zielpfad zum Speichern angeben.');
      return;
    }
  } catch {
    // Fall through to browser / inline fallback if server doesn't support save_file_dialog yet.
  }

  // 3. Fallback: open inline path input bar so user can save directly to disk via server save_file.
  const exportRes = await app.callServerTool({
    name: 'app_ui_command',
    arguments: localFileShellHtml
      ? { command: 'export_html', shellHtml: localFileShellHtml }
      : { command: 'export_html' },
  });
  const exported = exportRes.structuredContent as ExportHtmlPayload | undefined;
  const suggestedName = localFileHandle?.name || exported?.suggestedFileName || 'document.html';
  openSavePathBar(currentSourceFile || suggestedName);
  setToast('Pfad eingeben und „Auf Festplatte speichern“ klicken (oder Plugin neu starten für Windows-Dialog).');

  // Also attempt browser download if export succeeded and user prefers immediate download.
  if (exported?.exportedHtml && localFileHandle && !forceSaveAs) {
    try {
      const writable = await localFileHandle.createWritable();
      await writable.write(exported.exportedHtml);
      await writable.close();
      localFileShellHtml = exported.exportedHtml;
      closeSavePathBar();
      playCue('done');
      setToast(`Gespeichert: ${localFileHandle.name}`);
    } catch {
      // Keep inline save-path bar open.
    }
  }
}

btnLoadFile.addEventListener('click', () => {
  void handleLoadFileClick();
});

btnSearchToggle.addEventListener('click', () => {
  if (searchBarEl.hidden) {
    openSearchBar(false);
  } else {
    closeSearchBar();
  }
});

btnTocToggle.addEventListener('click', () => {
  setTocOpen(tocSidebarEl.hidden);
});

btnTocClose.addEventListener('click', () => {
  setTocOpen(false);
});

tocResizerEl.addEventListener('dblclick', () => {
  applyTocWidth(20);
  applyColumnLayout({ save: false });
});

tocResizerEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  tocResizerEl.classList.add('is-dragging');
  tocResizerEl.setPointerCapture(event.pointerId);

  const onMove = (moveEvent: PointerEvent) => {
    const stageRect = canvasStageEl.getBoundingClientRect();
    if (stageRect.width <= 0) return;
    const rawPct = ((moveEvent.clientX - stageRect.left) / stageRect.width) * 100;
    applyTocWidth(rawPct);
  };

  const onUp = (upEvent: PointerEvent) => {
    tocResizerEl.classList.remove('is-dragging');
    if (tocResizerEl.hasPointerCapture(upEvent.pointerId)) {
      tocResizerEl.releasePointerCapture(upEvent.pointerId);
    }
    tocResizerEl.removeEventListener('pointermove', onMove);
    tocResizerEl.removeEventListener('pointerup', onUp);
    tocResizerEl.removeEventListener('pointercancel', onUp);
    applyColumnLayout({ save: false });
  };

  tocResizerEl.addEventListener('pointermove', onMove);
  tocResizerEl.addEventListener('pointerup', onUp);
  tocResizerEl.addEventListener('pointercancel', onUp);
});

searchInputEl.addEventListener('input', () => {
  runLiveSearch({ shouldScroll: true });
});

searchInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (searchMatchMarks.length > 0) {
      selectSearchMatch(searchCurrentIndex + (event.shiftKey ? -1 : 1), true);
    }
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSearchBar();
  }
});

replaceInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void executeSearchReplace(event.ctrlKey || event.metaKey);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSearchBar();
  }
});

btnSearchPrev.addEventListener('click', () => {
  if (searchMatchMarks.length > 0) {
    selectSearchMatch(searchCurrentIndex - 1, true);
  }
});

btnSearchNext.addEventListener('click', () => {
  if (searchMatchMarks.length > 0) {
    selectSearchMatch(searchCurrentIndex + 1, true);
  }
});

btnSearchCase.addEventListener('click', () => {
  searchMatchCase = !searchMatchCase;
  runLiveSearch({ shouldScroll: true });
});

btnSearchWord.addEventListener('click', () => {
  searchWholeWord = !searchWholeWord;
  runLiveSearch({ shouldScroll: true });
});

btnSearchClose.addEventListener('click', () => {
  closeSearchBar();
});

btnReplaceOne.addEventListener('click', () => {
  void executeSearchReplace(false);
});

btnReplaceAll.addEventListener('click', () => {
  void executeSearchReplace(true);
});

btnSavePathConfirm.addEventListener('click', () => {
  void saveToDiskPath(savePathInputEl.value);
});

function openDriveBar(): void {
  driveBarEl.hidden = false;
  btnDriveToggle.classList.add('btn-accent');
  if (!driveTargetInputEl.value && currentDriveFileName) {
    driveTargetInputEl.value = currentDriveFileName;
  }
  driveTargetInputEl.focus();
  driveTargetInputEl.select();
}

function closeDriveBar(): void {
  driveBarEl.hidden = true;
  btnDriveToggle.classList.toggle('btn-accent', Boolean(currentDriveFileId));
}

async function handleDriveLoadClick(): Promise<void> {
  if (!app.getHostCapabilities()?.message) {
    setToast('Google Drive Laden erfordert den Antigravity-Chat (sag im Chat: „Lade HTML aus Google Drive“).');
    return;
  }
  const target = driveTargetInputEl.value.trim();
  const promptText = target
    ? `Lade die HTML-Datei oder das Google Doc „${target}“ von Google Drive (via gdrive CLI) in das Live HTML Canvas (canvas_action load_file mit driveFileId und driveFileName).`
    : 'Liste meine aktuellen HTML-Dateien und Google Docs auf Google Drive (via gdrive readonly) auf, damit ich eine davon in das Live HTML Canvas laden kann.';
  setToast('Anfrage zum Laden von Google Drive an Agent gesendet…');
  await app.sendMessage({
    role: 'user',
    content: [{ type: 'text', text: promptText }],
  });
}

async function handleDriveSaveClick(forceNew = false): Promise<void> {
  if (!app.getHostCapabilities()?.message) {
    setToast('Google Drive Speichern erfordert den Antigravity-Chat (sag im Chat: „Speichere HTML auf Google Drive“).');
    return;
  }
  const customInput = driveTargetInputEl.value.trim();
  const desiredFileName =
    customInput && !customInput.includes('drive.google.com')
      ? customInput
      : currentDriveFileName || undefined;

  const stageRes = await app.callServerTool({
    name: 'app_ui_command',
    arguments: desiredFileName
      ? { command: 'stage_drive_export', fileName: desiredFileName }
      : { command: 'stage_drive_export' },
  });
  if (stageRes.isError) {
    setToast('Google-Drive-Export konnte nicht vorbereitet werden.');
    return;
  }
  const staged = stageRes.structuredContent as StageDriveExportPayload | undefined;
  if (!staged?.stagedPath) {
    setToast('Kein Export-Pfad für Google Drive erzeugt.');
    return;
  }

  const updateExistingId = !forceNew ? (staged.driveFileId || currentDriveFileId) : null;
  const promptText = updateExistingId
    ? `Speichere das aktuelle Live HTML Canvas auf Google Drive, indem du die bestehende Drive-Datei ${updateExistingId} mit der exportierten HTML-Datei "${staged.stagedPath}" per gdrive mutate update aktualisierst.`
    : `Lade die exportierte HTML-Datei "${staged.stagedPath}" (Dateiname: "${staged.suggestedFileName || 'document.html'}") auf Google Drive hoch (via gdrive mutate upload) und verknüpfe danach die neue driveFileId und driveFileName im Live HTML Canvas (canvas_action set_drive_meta).`;

  playCue('step');
  setToast('Google-Drive-Speicherung an Agent gesendet…');
  await app.sendMessage({
    role: 'user',
    content: [{ type: 'text', text: promptText }],
  });
}

btnSavePathCancel.addEventListener('click', () => {
  closeSavePathBar();
});

btnDriveToggle.addEventListener('click', () => {
  if (driveBarEl.hidden) {
    openDriveBar();
  } else {
    closeDriveBar();
  }
});

btnDriveClose.addEventListener('click', () => {
  closeDriveBar();
});

btnDriveLoad.addEventListener('click', () => {
  void handleDriveLoadClick();
});

btnDriveSave.addEventListener('click', (event) => {
  void handleDriveSaveClick(event.shiftKey);
});

driveTargetInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void handleDriveLoadClick();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeDriveBar();
  }
});

savePathInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void saveToDiskPath(savePathInputEl.value);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSavePathBar();
  }
});

fileInputHtml.addEventListener('change', () => {
  const file = fileInputHtml.files?.[0];
  if (!file) return;
  void file
    .text()
    .then((text) => loadHtmlContentFromDisk(text, file.name, null, file.type))
    .catch(() => setToast('Datei konnte nicht gelesen werden.'));
});

btnSaveFile.addEventListener('click', (event) => {
  void handleSaveFileClick(event.shiftKey);
});

btnSaveAs.addEventListener('click', () => {
  void handleSaveFileClick(true);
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
  const isHtml = /\.(html?|xhtml)$/i.test(file.name) || file.type === 'text/html';
  const isMd = isMarkdownFileName(file.name, file.type);
  if (!isHtml && !isMd) {
    setToast('Bitte eine .html-, .htm-, .md- oder .markdown-Datei ablegen.');
    return;
  }
  void file
    .text()
    .then((text) => loadHtmlContentFromDisk(text, file.name, null, file.type))
    .catch(() => setToast('Datei konnte nicht gelesen werden.'));
});

function setHelpOpen(open: boolean): void {
  helpOverlayEl.hidden = !open;
  btnHelpToggle.classList.toggle('btn-accent', open);
  if (open) {
    btnHelpClose.focus();
  }
}

btnHelpToggle.addEventListener('click', () => {
  setHelpOpen(helpOverlayEl.hidden);
});

btnHelpClose.addEventListener('click', () => {
  setHelpOpen(false);
});

helpOverlayEl.addEventListener('click', (event) => {
  if (event.target === helpOverlayEl) {
    setHelpOpen(false);
  }
});

btnResetDemo.addEventListener('click', () => {
  localFileHandle = null;
  localFileShellHtml = null;
  void runUiCommand('reset_demo');
});

// Clicking anywhere outside text blocks (or directly on a diff card/ghost) dismisses active diff overlays.
scrollEl.addEventListener('click', (event) => {
  const targetEl = event.target as Element | null;
  if (isInlineEditing) {
    if (targetEl && !bodyEl.contains(targetEl)) {
      void finishInlineEditMode();
    }
    return;
  }
  const selText = window.getSelection()?.toString().trim() ?? '';
  if (selText.length > 0) return;

  if (targetEl?.closest('.col-resizer-handle, summary, [data-collapsible-toggle], [data-module-collapse-ui]')) return;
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

function extractCleanEditedBodyHtml(): string {
  const clone = bodyEl.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll('[data-module-collapse-ui], [data-diff-ui], [data-diff-ghost]')
    .forEach((el) => el.remove());

  clone.querySelectorAll('mark[data-ref-mark], mark[data-search-mark]').forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });

  const transientClasses = [
    'is-hovered',
    'is-selected',
    'is-ref-focus',
    'is-ref-primary',
    'is-ref-animate',
    'just-patched',
    'is-updating',
    'diff-added',
    'diff-modified',
    'is-inline-editing',
  ];
  clone.querySelectorAll('*').forEach((el) => {
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    for (const cls of transientClasses) {
      el.classList.remove(cls);
    }
    if (el.getAttribute('class') === '') {
      el.removeAttribute('class');
    }
  });
  return clone.innerHTML;
}

function placeCaretAtPoint(clientX: number, clientY: number): void {
  try {
    const sel = window.getSelection();
    if (!sel) return;
    const docAny = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let range: Range | null = null;
    if (typeof docAny.caretRangeFromPoint === 'function') {
      range = docAny.caretRangeFromPoint(clientX, clientY);
    } else if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(clientX, clientY);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
    if (range && bodyEl.contains(range.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  } catch {
    // Ignore caret placement issues on unsupported browsers.
  }
}

function applyLiveEditMetaPayload(payload: CanvasDocumentPayload): void {
  currentDocVersion = payload.docVersion;
  if (payload.chain) {
    currentChain = payload.chain;
    currentGenerationId = payload.generationId ?? payload.chain.activeId;
    const activeMeta = payload.chain.generations.find((g) => g.id === currentGenerationId);
    currentGenerationNum = payload.generation ?? activeMeta?.generation ?? 1;
    currentParentId = payload.parentId !== undefined ? payload.parentId : (activeMeta?.parentId ?? null);
  }
  if (payload.topology !== undefined) {
    currentTopology = payload.topology ?? null;
  }
  renderEvolutionBar();
  syncTopologyControlsUi();
  revEl.textContent =
    currentChain && currentChain.generations.length > 1
      ? `Gen ${currentGenerationNum} · Rev. ${payload.docVersion}`
      : `Rev. ${payload.docVersion}`;
  btnUndo.disabled = !payload.canUndo;
  btnRedo.disabled = !payload.canRedo;
  btnRestoreVersion.hidden = !payload.canRedo;
  if (typeof payload.historyIndex === 'number' && typeof payload.historyTotal === 'number') {
    currentHistoryIndex = payload.historyIndex;
    currentHistoryTotal = payload.historyTotal;
    historyCounterEl.textContent = `${payload.historyIndex} / ${payload.historyTotal}`;
  }
  renderToc();
}

async function syncInlineEditToServer(options?: { applyFullDom?: boolean }): Promise<void> {
  if (inlineEditSyncTimer !== null) {
    window.clearTimeout(inlineEditSyncTimer);
    inlineEditSyncTimer = null;
  }
  if (isSavingInlineEdit) {
    inlineEditPendingResync = true;
    return;
  }

  const cleanedHtml = extractCleanEditedBodyHtml();
  if (cleanedHtml === inlineEditLastSyncedHtml) {
    inlineEditDirty = false;
    inlineEditBadgeEl.textContent = '✎ Live · Gespeichert';
    return;
  }

  isSavingInlineEdit = true;
  inlineEditBadgeEl.textContent = '✎ Speichert…';
  try {
    let result = await app.callServerTool({
      name: 'app_ui_command',
      arguments: { command: 'save_inline_edit', html: cleanedHtml },
    });
    if (result.isError) {
      // Graceful fallback if an older running MCP server process hasn't restarted yet.
      result = await app.callServerTool({
        name: 'app_ui_command',
        arguments: {
          command: 'load_html',
          html: cleanedHtml,
          title: titleEl.textContent || 'HTML-Dokument',
        },
      });
    }
    if (result.isError) {
      inlineEditBadgeEl.textContent = '✎ Sync-Fehler';
      setToast('Textänderung konnte nicht synchronisiert werden.');
      return;
    }

    inlineEditLastSyncedHtml = cleanedHtml;
    inlineEditDirty = false;
    const payload = result.structuredContent as CanvasDocumentPayload | undefined;
    if (payload) {
      if (options?.applyFullDom && !isInlineEditing) {
        applyDocumentPayload(payload);
      } else {
        // Keep cursor and DOM untouched while actively typing — update version/history live.
        applyLiveEditMetaPayload(payload);
      }
    }
    inlineEditBadgeEl.textContent = '✎ Live · Gespeichert';
  } catch {
    inlineEditBadgeEl.textContent = '✎ Sync-Fehler';
  } finally {
    isSavingInlineEdit = false;
    if (inlineEditPendingResync) {
      inlineEditPendingResync = false;
      void syncInlineEditToServer(options);
    }
  }
}

function scheduleLiveInlineSync(): void {
  inlineEditDirty = true;
  inlineEditBadgeEl.textContent = '✎ Ändert…';
  if (inlineEditSyncTimer !== null) {
    window.clearTimeout(inlineEditSyncTimer);
  }
  inlineEditSyncTimer = window.setTimeout(() => {
    inlineEditSyncTimer = null;
    void syncInlineEditToServer({ applyFullDom: false });
  }, INLINE_EDIT_SYNC_DEBOUNCE_MS);
}

function enterInlineEditMode(clientX?: number, clientY?: number): void {
  if (isInlineEditing || isSavingInlineEdit) return;
  dismissActiveDiff();
  unwrapSearchMarks();
  unwrapRefQuoteMarks();
  tracker?.clearSelection();
  bodyEl.querySelectorAll('.is-hovered').forEach((el) => el.classList.remove('is-hovered'));

  inlineEditLastSyncedHtml = extractCleanEditedBodyHtml();
  inlineEditDirty = false;
  bodyEl
    .querySelectorAll<HTMLElement>('[data-module-collapse-ui="true"]')
    .forEach((btn) => btn.setAttribute('contenteditable', 'false'));

  isInlineEditing = true;
  bodyEl.contentEditable = 'true';
  bodyEl.spellcheck = true;
  bodyEl.classList.add('is-inline-editing');
  scrollEl.classList.add('is-inline-editing');
  inlineEditBadgeEl.textContent = '✎ Live-Bearbeitung';
  inlineEditBarEl.hidden = false;
  bodyEl.focus({ preventScroll: true });
  if (typeof clientX === 'number' && typeof clientY === 'number') {
    placeCaretAtPoint(clientX, clientY);
  }
  setToast('Live-Bearbeitung aktiv — Änderungen werden sofort übernommen (◀ Zurück bis 100 Schritte).');
}

function exitInlineEditUi(): void {
  if (inlineEditSyncTimer !== null) {
    window.clearTimeout(inlineEditSyncTimer);
    inlineEditSyncTimer = null;
  }
  isInlineEditing = false;
  bodyEl.contentEditable = 'false';
  bodyEl.spellcheck = false;
  bodyEl.classList.remove('is-inline-editing');
  scrollEl.classList.remove('is-inline-editing');
  inlineEditBarEl.hidden = true;
  bodyEl
    .querySelectorAll<HTMLElement>('[data-module-collapse-ui="true"]')
    .forEach((btn) => btn.removeAttribute('contenteditable'));
}

async function finishInlineEditMode(options?: { skipFullRefresh?: boolean }): Promise<void> {
  if (!isInlineEditing) return;
  const hadPendingEdits = inlineEditDirty || extractCleanEditedBodyHtml() !== inlineEditLastSyncedHtml;
  exitInlineEditUi();
  if (hadPendingEdits) {
    await syncInlineEditToServer({ applyFullDom: !options?.skipFullRefresh });
  } else if (!options?.skipFullRefresh) {
    // Re-sync normalized node IDs silently so ID-pointer tracking covers any newly typed paragraphs.
    await fetchFullDocument({ playUpdateCue: false, isInitialLoad: true });
  }
  setToast('Bearbeitung beendet.');
}

bodyEl.addEventListener('input', () => {
  if (!isInlineEditing) return;
  scheduleLiveInlineSync();
});

bodyEl.addEventListener('dblclick', (event) => {
  if (isInlineEditing) return;
  const targetEl = event.target as Element | null;
  if (
    targetEl?.closest(
      '.col-resizer-handle, summary, [data-collapsible-toggle], [data-module-collapse-ui], [data-diff-ui], [data-diff-ghost]',
    )
  ) {
    return;
  }
  event.preventDefault();
  enterInlineEditMode(event.clientX, event.clientY);
});

const bindInlineFormatBtn = (btn: HTMLButtonElement, cmd: 'bold' | 'italic' | 'underline') => {
  btn.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  btn.addEventListener('click', () => {
    if (!isInlineEditing) return;
    bodyEl.focus({ preventScroll: true });
    document.execCommand(cmd, false);
    scheduleLiveInlineSync();
  });
};

bindInlineFormatBtn(btnFmtBold, 'bold');
bindInlineFormatBtn(btnFmtItalic, 'italic');
bindInlineFormatBtn(btnFmtUnderline, 'underline');

btnInlineEditDone.addEventListener('mousedown', (event) => {
  event.preventDefault();
});
btnInlineEditDone.addEventListener('click', () => {
  void finishInlineEditMode();
});

document.addEventListener('mousedown', (event) => {
  if (!isInlineEditing) return;
  const targetEl = event.target as Element | null;
  if (!targetEl) return;
  if (bodyEl.contains(targetEl) || inlineEditBarEl.contains(targetEl)) return;
  const isHistoryBtn = Boolean(targetEl.closest('#btn-undo, #btn-redo'));
  void finishInlineEditMode({ skipFullRefresh: isHistoryBtn });
});

function getCollapsibleElements(root: ParentNode = bodyEl): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('details, [data-collapsible]'));
}

function isCollapsibleOpen(el: HTMLElement): boolean {
  return el.tagName === 'DETAILS'
    ? el.hasAttribute('open')
    : el.getAttribute('data-open') === 'true';
}

function setCollapsibleOpen(el: HTMLElement, open: boolean): void {
  if (el.tagName === 'DETAILS') {
    if (open) el.setAttribute('open', '');
    else el.removeAttribute('open');
  } else {
    if (open) el.setAttribute('data-open', 'true');
    else el.removeAttribute('data-open');
    const toggle = el.querySelector(':scope > [data-collapsible-toggle]');
    toggle?.setAttribute('aria-expanded', String(open));
  }
}

function syncAllCollapsibleToggleButtons(): void {
  const allItems = getCollapsibleElements(bodyEl);
  if (allItems.length === 0) {
    btnToggleAllCollapsibles.hidden = true;
  } else {
    btnToggleAllCollapsibles.hidden = false;
    const allOpen = allItems.every(isCollapsibleOpen);
    btnToggleAllCollapsibles.textContent = allOpen ? '▴ Alles zuklappen' : '▾ Alles aufklappen';
    btnToggleAllCollapsibles.classList.toggle('btn-accent', allOpen);
    btnToggleAllCollapsibles.setAttribute('aria-pressed', String(allOpen));
  }

  bodyEl.querySelectorAll<HTMLButtonElement>('button[data-module-collapse-ui="true"]').forEach((btn) => {
    const moduleEl = btn.parentElement;
    if (!moduleEl) return;
    const items = getCollapsibleElements(moduleEl);
    if (items.length === 0) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    const modAllOpen = items.every(isCollapsibleOpen);
    btn.textContent = modAllOpen ? '▴ Alles zuklappen' : '▾ Alles aufklappen';
    btn.setAttribute('aria-expanded', String(modAllOpen));
    btn.classList.toggle('is-all-open', modAllOpen);
  });
}

function enhanceModuleCollapsibles(): void {
  bodyEl.querySelectorAll('button[data-module-collapse-ui="true"]').forEach((btn) => btn.remove());
  const modules = Array.from(bodyEl.querySelectorAll<HTMLElement>('.topic-module, section'));
  const seen = new Set<HTMLElement>();
  for (const mod of modules) {
    if (seen.has(mod)) continue;
    seen.add(mod);
    const items = getCollapsibleElements(mod);
    if (items.length === 0) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'module-collapse-toggle';
    btn.setAttribute('data-module-collapse-ui', 'true');
    btn.title = 'Alle aufklappbaren Bereiche in diesem Modul auf- oder zuklappen';
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const currentItems = getCollapsibleElements(mod);
      if (currentItems.length === 0) return;
      const shouldOpen = !currentItems.every(isCollapsibleOpen);
      for (const item of currentItems) {
        setCollapsibleOpen(item, shouldOpen);
      }
      syncAllCollapsibleToggleButtons();
      window.requestAnimationFrame(() => {
        renderColumnHandles();
        renderFocusRuler();
      });
    });
    mod.prepend(btn);
  }
  syncAllCollapsibleToggleButtons();
}

btnToggleAllCollapsibles.addEventListener('click', () => {
  const allItems = getCollapsibleElements(bodyEl);
  if (allItems.length === 0) return;
  const shouldOpen = !allItems.every(isCollapsibleOpen);
  for (const item of allItems) {
    setCollapsibleOpen(item, shouldOpen);
  }
  syncAllCollapsibleToggleButtons();
  setToast(
    shouldOpen
      ? `Alle ${allItems.length} Bereiche aufgeklappt.`
      : `Alle ${allItems.length} Bereiche zugeklappt.`,
  );
  window.requestAnimationFrame(() => {
    renderColumnHandles();
    renderFocusRuler();
  });
});

function toggleCollapsibleContainer(toggleEl: Element): void {
  const container = toggleEl.closest<HTMLElement>('[data-collapsible]');
  if (!container) return;
  const nextOpen = !isCollapsibleOpen(container);
  setCollapsibleOpen(container, nextOpen);
  syncAllCollapsibleToggleButtons();
  window.requestAnimationFrame(() => {
    renderColumnHandles();
    renderFocusRuler();
  });
}

bodyEl.addEventListener('click', (event) => {
  if (isInlineEditing) return;
  const targetEl = event.target as Element | null;
  const toggleEl = targetEl?.closest('[data-collapsible-toggle]');
  if (!toggleEl) return;
  event.preventDefault();
  toggleCollapsibleContainer(toggleEl);
});

bodyEl.addEventListener('keydown', (event) => {
  if (isInlineEditing) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const targetEl = event.target as Element | null;
  const toggleEl = targetEl?.closest('[data-collapsible-toggle]');
  if (!toggleEl) return;
  event.preventDefault();
  toggleCollapsibleContainer(toggleEl);
});

bodyEl.addEventListener(
  'toggle',
  (event) => {
    if ((event.target as Element | null)?.tagName === 'DETAILS') {
      syncAllCollapsibleToggleButtons();
      window.requestAnimationFrame(() => {
        renderColumnHandles();
        renderFocusRuler();
      });
    }
  },
  true,
);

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

function renderEvolutionBar(): void {
  const gens = currentChain?.generations ?? [];
  const hasChain = gens.length > 1;
  evolutionBarEl.hidden = !hasChain;
  btnSplitToggle.hidden = !hasChain;
  btnSplitToggle.classList.toggle('btn-accent', splitViewOpen);

  const canMessage = Boolean(app.getHostCapabilities()?.message);
  btnRebirthDialog.hidden = !hasChain || !currentParentId || !canMessage;

  const phase: RebirthPhase | null = currentParentId ? (currentTopology?.rebirthPhase ?? 'crystallize') : null;
  if (hasChain && phase) {
    rebirthPhasePillEl.hidden = false;
    rebirthPhasePillEl.textContent =
      phase === 'crystallize'
        ? 'Phase 1 · User-Kern'
        : phase === 'refill'
          ? 'Phase 2 · KI-Auffüllung'
          : 'Verdichtet';
    btnRebirthRefill.hidden = !canMessage || phase === 'complete';
    btnRebirthRefill.textContent =
      phase === 'crystallize' ? '✦ Phase 2: KI-Auffüllung' : '✓ Verdichtung abschließen';
  } else {
    rebirthPhasePillEl.hidden = true;
    btnRebirthRefill.hidden = true;
  }

  evolutionChainListEl.innerHTML = '';
  gens.forEach((g, idx) => {
    if (idx > 0) {
      const arrow = document.createElement('span');
      arrow.className = 'evolution-arrow';
      arrow.textContent = '→';
      arrow.setAttribute('aria-hidden', 'true');
      evolutionChainListEl.appendChild(arrow);
    }
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'gen-pill';
    pill.setAttribute('role', 'tab');
    const isActive = g.id === currentGenerationId;
    pill.setAttribute('aria-selected', String(isActive));
    if (isActive) pill.classList.add('is-active');
    if (splitViewOpen && splitRefGenId === g.id) pill.classList.add('is-ref-pane');
    const shortTitle = g.title.length > 26 ? `${g.title.slice(0, 24)}…` : g.title;
    pill.textContent = isActive ? `Gen ${g.generation} · aktiv` : `Gen ${g.generation}`;
    pill.title = `Gen ${g.generation}: ${g.title} (${g.blockCount} Blöcke)${isActive ? ' — aktiv' : ' — klicken zum Wechseln'}`;
    pill.dataset.genTitle = shortTitle;
    pill.addEventListener('click', () => {
      if (isActive) return;
      void switchGenerationFromUi(g.id);
    });
    evolutionChainListEl.appendChild(pill);
  });

  // Keep splitscreen reference dropdown synchronized.
  splitRefSelectEl.innerHTML = '';
  for (const g of gens) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = `Gen ${g.generation}: ${g.title}`;
    if (g.id === splitRefGenId) {
      opt.selected = true;
    }
    splitRefSelectEl.appendChild(opt);
  }
}

function syncSplitRefCollapseButton(): void {
  const items = getCollapsibleElements(splitRefBodyEl);
  if (items.length === 0) {
    btnSplitRefCollapse.hidden = true;
    return;
  }
  btnSplitRefCollapse.hidden = false;
  const allOpen = items.every(isCollapsibleOpen);
  btnSplitRefCollapse.textContent = allOpen ? '▴ Zuklappen' : '▾ Aufklappen';
}

function applySplitWidth(pct: number): void {
  splitWidthPct = Math.max(24, Math.min(72, pct));
  splitRefPaneEl.style.flexBasis = `${splitWidthPct.toFixed(2)}%`;
}

async function loadSplitReferenceGeneration(genId: string): Promise<void> {
  const res = await app.callServerTool({
    name: 'app_ui_command',
    arguments: { command: 'get_generation_doc', generationId: genId },
  });
  if (res.isError) {
    setToast('Vorlage konnte für Splitscreen nicht geladen werden.');
    return;
  }
  const doc = res.structuredContent as GenerationDocPayload | undefined;
  if (!doc) return;
  splitRefGenId = doc.generationId;
  splitRefBodyEl.innerHTML = doc.bodyHtml;
  splitRefScrollEl.scrollTop = 0;
  splitRefSelectEl.value = doc.generationId;
  syncSplitRefCollapseButton();
  renderEvolutionBar();
}

async function openSplitView(preferredGenId?: string | null): Promise<void> {
  const gens = currentChain?.generations ?? [];
  if (gens.length < 2) {
    setToast('Splitscreen benötigt mindestens zwei Generationen (starte zuerst ✦ Rebirth).');
    return;
  }
  const targetRef =
    preferredGenId ||
    currentParentId ||
    gens.slice().reverse().find((g) => g.id !== currentGenerationId)?.id ||
    gens[0].id;

  splitViewOpen = true;
  splitRefPaneEl.hidden = false;
  splitResizerEl.hidden = false;
  applySplitWidth(splitWidthPct);
  btnSplitToggle.classList.add('btn-accent');
  await loadSplitReferenceGeneration(targetRef);
  window.requestAnimationFrame(() => {
    applyColumnLayout({ save: false });
    renderFocusRuler();
  });
}

function closeSplitView(): void {
  splitViewOpen = false;
  splitRefPaneEl.hidden = true;
  splitResizerEl.hidden = true;
  btnSplitToggle.classList.remove('btn-accent');
  renderEvolutionBar();
  window.requestAnimationFrame(() => {
    applyColumnLayout({ save: false });
    renderFocusRuler();
  });
}

async function switchGenerationFromUi(genId: string): Promise<void> {
  playCue('start');
  setToast('Wechsle Generation…');
  const res = await app.callServerTool({
    name: 'app_ui_command',
    arguments: { command: 'switch_generation', generationId: genId },
  });
  if (res.isError) {
    setToast('Generation konnte nicht gewechselt werden.');
    return;
  }
  const payload = res.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    playCue('done');
    applyDocumentPayload(payload);
  }
}

function openRebirthBar(): void {
  rebirthBarEl.hidden = false;
  btnRebirth.classList.add('btn-accent');
  rebirthGoalInputEl.value = '';
  btnRebirthCreateDialog.hidden = !app.getHostCapabilities()?.message;
  rebirthGoalInputEl.focus();
}

function closeRebirthBar(): void {
  rebirthBarEl.hidden = true;
  btnRebirth.classList.remove('btn-accent');
}

async function triggerRebirthDialogInChat(goal?: string): Promise<void> {
  if (!app.getHostCapabilities()?.message) {
    setToast('Rebirth-Dialog erfordert den Antigravity-Chat.');
    return;
  }
  const parentMeta = currentChain?.generations.find((g) => g.id === currentParentId);
  const parentLabel = parentMeta ? `Gen ${parentMeta.generation} („${parentMeta.title}“)` : 'der Vorgänger-Version';
  const goalHint = goal?.trim() ? ` Mein erster Fokus: „${goal.trim()}“.` : '';
  const promptText = `Ich habe gerade ein Rebirth gestartet: Links liegt ${parentLabel} als Vorlage und rechts bauen wir Gen ${currentGenerationNum} komplett neu von Grund auf im Frage-Antwort-Dialog auf.${goalHint} Kopiere nichts blind herüber — stelle mir jetzt zuerst 1–2 gezielte Fragen zu meinen eigenen Kernerkenntnissen aus ${parentLabel}, damit wir Gen ${currentGenerationNum} sauber um das Wesentliche herum neu kristallisieren können.`;
  playCue('step');
  setToast('Rebirth-Dialog an Gemini Live gesendet…');
  await app.sendMessage({
    role: 'user',
    content: [{ type: 'text', text: promptText }],
  });
}

async function executeRebirthFromUi(startDialog: boolean): Promise<void> {
  const goal = rebirthGoalInputEl.value.trim();
  playCue('start');
  setToast('Erstelle neue Generation (Rebirth)…');
  const res = await app.callServerTool({
    name: 'app_ui_command',
    arguments: goal
      ? { command: 'rebirth_document', goal }
      : { command: 'rebirth_document' },
  });
  if (res.isError) {
    setToast('Rebirth konnte nicht gestartet werden.');
    return;
  }
  closeRebirthBar();
  const payload = res.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    playCue('done');
    applyDocumentPayload({ ...payload, autoOpenSplit: true });
    if (startDialog) {
      await triggerRebirthDialogInChat(goal);
    }
  }
}

btnRebirth.addEventListener('click', () => {
  if (rebirthBarEl.hidden) {
    openRebirthBar();
  } else {
    closeRebirthBar();
  }
});

btnRebirthCancel.addEventListener('click', () => {
  closeRebirthBar();
});

btnRebirthCreate.addEventListener('click', () => {
  void executeRebirthFromUi(false);
});

btnRebirthCreateDialog.addEventListener('click', () => {
  void executeRebirthFromUi(true);
});

btnRebirthDialog.addEventListener('click', () => {
  void triggerRebirthDialogInChat();
});

rebirthGoalInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void executeRebirthFromUi(Boolean(app.getHostCapabilities()?.message));
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeRebirthBar();
  }
});

btnSplitToggle.addEventListener('click', () => {
  if (splitViewOpen) {
    closeSplitView();
  } else {
    void openSplitView();
  }
});

btnSplitClose.addEventListener('click', () => {
  closeSplitView();
});

splitRefSelectEl.addEventListener('change', () => {
  if (splitRefSelectEl.value) {
    void loadSplitReferenceGeneration(splitRefSelectEl.value);
  }
});

btnSplitRefCollapse.addEventListener('click', () => {
  const items = getCollapsibleElements(splitRefBodyEl);
  if (items.length === 0) return;
  const shouldOpen = !items.every(isCollapsibleOpen);
  for (const item of items) {
    setCollapsibleOpen(item, shouldOpen);
  }
  syncSplitRefCollapseButton();
});

splitRefBodyEl.addEventListener('click', (event) => {
  const targetEl = event.target as Element | null;
  const toggleEl = targetEl?.closest('[data-collapsible-toggle]');
  if (!toggleEl) return;
  event.preventDefault();
  const container = toggleEl.closest<HTMLElement>('[data-collapsible]');
  if (!container) return;
  setCollapsibleOpen(container, !isCollapsibleOpen(container));
  syncSplitRefCollapseButton();
});

splitRefBodyEl.addEventListener(
  'toggle',
  (event) => {
    if ((event.target as Element | null)?.tagName === 'DETAILS') {
      syncSplitRefCollapseButton();
    }
  },
  true,
);

splitResizerEl.addEventListener('dblclick', () => {
  applySplitWidth(46);
  applyColumnLayout({ save: false });
});

splitResizerEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  splitResizerEl.classList.add('is-dragging');
  splitResizerEl.setPointerCapture(event.pointerId);

  const onMove = (moveEvent: PointerEvent) => {
    const stageRect = canvasStageEl.getBoundingClientRect();
    const tocOffset = tocSidebarEl.hidden ? 0 : tocSidebarEl.getBoundingClientRect().width;
    const availW = Math.max(240, stageRect.width - tocOffset);
    const rawPct = ((moveEvent.clientX - stageRect.left - tocOffset) / availW) * 100;
    applySplitWidth(rawPct);
  };

  const onUp = (upEvent: PointerEvent) => {
    splitResizerEl.classList.remove('is-dragging');
    if (splitResizerEl.hasPointerCapture(upEvent.pointerId)) {
      splitResizerEl.releasePointerCapture(upEvent.pointerId);
    }
    splitResizerEl.removeEventListener('pointermove', onMove);
    splitResizerEl.removeEventListener('pointerup', onUp);
    splitResizerEl.removeEventListener('pointercancel', onUp);
    applyColumnLayout({ save: false });
  };

  splitResizerEl.addEventListener('pointermove', onMove);
  splitResizerEl.addEventListener('pointerup', onUp);
  splitResizerEl.addEventListener('pointercancel', onUp);
});

function syncTopologyControlsUi(): void {
  const count = currentTopology?.statements.length ?? 0;
  btnViewNetwork.textContent = count > 0 ? `🕸 Netzwerk (${count})` : '🕸 Netzwerk';
  btnViewText.classList.toggle('btn-accent', currentViewMode === 'text');
  btnViewText.setAttribute('aria-selected', String(currentViewMode === 'text'));
  btnViewNetwork.classList.toggle('btn-accent', currentViewMode === 'network');
  btnViewNetwork.setAttribute('aria-selected', String(currentViewMode === 'network'));

  topoSliderEl.value = String(currentTopoPercent);
  topoPctLabelEl.textContent = `${currentTopoPercent}%`;
  for (const btn of topoPresetBtns) {
    const presetVal = Number.parseInt(btn.dataset.topoPreset ?? '0', 10);
    btn.classList.toggle('btn-accent', presetVal === currentTopoPercent);
  }
}

function setViewMode(mode: 'text' | 'network'): void {
  if (mode === 'network' && isInlineEditing) {
    void finishInlineEditMode({ skipFullRefresh: true });
  }
  currentViewMode = mode;
  const isNet = mode === 'network';
  scrollEl.hidden = isNet;
  networkViewEl.hidden = !isNet;
  if (isNet) {
    focusRulerEl.hidden = true;
    networkView?.setData(currentTopology, currentTopoPercent);
  } else {
    applyColumnLayout({ save: false });
    renderFocusRuler();
  }
  syncTopologyControlsUi();
}

function computeBlockTopoWeight(el: HTMLElement, index: number, total: number): number {
  const explicit = Number.parseInt(el.getAttribute('data-topo-weight') ?? '', 10);
  if (Number.isFinite(explicit) && explicit >= 1 && explicit <= 100) {
    return explicit;
  }
  const tag = el.tagName.toLowerCase();
  const posBonus = total > 1 ? Math.round((1 - index / (total - 1)) * 22) : 22;
  if (tag === 'h1') return 100;
  if (tag === 'h2') return Math.min(96, 74 + posBonus);
  if (tag === 'h3') return Math.min(82, 58 + posBonus);
  if (tag === 'p') return Math.min(88, 56 + posBonus);
  if (tag === 'blockquote') return Math.min(86, 62 + posBonus);
  if (tag === 'li') return Math.min(78, 42 + posBonus);
  if (tag === 'table' || tag === 'pre') return Math.min(68, 36 + posBonus);
  return Math.min(72, 40 + posBonus);
}

function applyTextTopologyFilter(): void {
  const blocks = Array.from(bodyEl.querySelectorAll<HTMLElement>('[data-node-id]')).filter((el) => {
    const tag = el.tagName.toLowerCase();
    return tag !== 'hr' && !el.classList.contains('topic-kicker') && !el.hasAttribute('data-collapsible-toggle');
  });

  if (currentTopoPercent >= 100 || blocks.length === 0) {
    bodyEl.classList.remove('is-topo-active');
    bodyEl.querySelectorAll('.is-topo-filtered').forEach((el) => el.classList.remove('is-topo-filtered'));
    return;
  }

  bodyEl.classList.add('is-topo-active');
  const scored = blocks.map((el, idx) => ({
    el,
    weight: computeBlockTopoWeight(el, idx, blocks.length),
    isTitle: el.tagName.toLowerCase() === 'h1',
  }));
  scored.sort((a, b) => b.weight - a.weight);

  const keepCount = Math.max(1, Math.ceil((scored.length * currentTopoPercent) / 100));
  const keepSet = new Set<HTMLElement>();
  for (let i = 0; i < scored.length; i += 1) {
    if (i < keepCount || scored[i].isTitle) {
      keepSet.add(scored[i].el);
    }
  }

  // Always keep container parents (ul/ol/section/details) of any kept element visible.
  const ancestorKeep = new Set<HTMLElement>(keepSet);
  for (const el of keepSet) {
    let cur = el.parentElement;
    while (cur && cur !== bodyEl) {
      ancestorKeep.add(cur);
      cur = cur.parentElement;
    }
  }

  for (const { el } of scored) {
    const visible = ancestorKeep.has(el);
    el.classList.toggle('is-topo-filtered', !visible);
  }

  // Keep headings visible if any sibling content inside their topic-module is visible; hide empty modules.
  bodyEl.querySelectorAll<HTMLElement>('.topic-module, section').forEach((sec) => {
    const hasKeptContent = Array.from(sec.querySelectorAll<HTMLElement>('[data-node-id]')).some(
      (n) => keepSet.has(n),
    );
    sec.classList.toggle('is-topo-filtered', !hasKeptContent);
  });
}

function setTopologyPercent(pct: number): void {
  const clamped = Math.max(10, Math.min(100, Math.round(pct)));
  currentTopoPercent = clamped;
  syncTopologyControlsUi();
  applyTextTopologyFilter();
  if (currentViewMode === 'network') {
    networkView?.setTopPercent(clamped);
  } else {
    window.requestAnimationFrame(() => {
      applyColumnLayout({ save: false });
      renderFocusRuler();
    });
  }
}

async function triggerExtractNetworkInChat(): Promise<void> {
  if (!app.getHostCapabilities()?.message) {
    setToast('Netzwerk-Extraktion erfordert den Antigravity-Chat.');
    return;
  }
  playCue('step');
  setToast('Aussagennetzwerk-Extraktion an Agent gesendet…');
  await app.sendMessage({
    role: 'user',
    content: [
      {
        type: 'text',
        text: `Extrahiere aus den bestehenden Modulen von Gen ${currentGenerationNum} die wichtigsten, kompakten Kernaussagen (Nebensächliches weglassen), gewichte sie nach topologischer Bedeutung (1–100), vernetze ihre inhaltlichen Bezüge und speichere sie mit canvas_action(action="set_topology", openNetworkView=true).`,
      },
    ],
  });
}

async function handleRebirthRefillClick(): Promise<void> {
  const currentPhase: RebirthPhase = currentTopology?.rebirthPhase ?? 'crystallize';
  const nextPhase: RebirthPhase = currentPhase === 'crystallize' ? 'refill' : 'complete';
  const res = await app.callServerTool({
    name: 'app_ui_command',
    arguments: { command: 'set_rebirth_phase', rebirthPhase: nextPhase },
  });
  const payload = res.structuredContent as CanvasDocumentPayload | undefined;
  if (payload) {
    applyDocumentPayload(payload);
  }
  if (nextPhase === 'refill' && app.getHostCapabilities()?.message) {
    playCue('step');
    setToast('Phase 2 (KI-Auffüllung) gestartet…');
    await app.sendMessage({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Meine Zusammenfassungs-Phase (Phase 1) für Gen ${currentGenerationNum} ist abgeschlossen. Starte jetzt Phase 2 (KI-Auffüllung): Prüfe die Vorgänger-Generation (canvas_read target="predecessor"), schlage mir das nächst-bedeutsame Element vor, das wir rund um unseren Bedeutungskern in Gen ${currentGenerationNum} ergänzen sollten, und aktualisiere dabei die Topologie-Gewichtung.`,
        },
      ],
    });
  } else if (nextPhase === 'complete') {
    playCue('done');
    setToast(`Gen ${currentGenerationNum} Verdichtung als abgeschlossen markiert.`);
  }
}

btnViewText.addEventListener('click', () => setViewMode('text'));
btnViewNetwork.addEventListener('click', () => setViewMode('network'));

topoSliderEl.addEventListener('input', () => {
  setTopologyPercent(Number.parseInt(topoSliderEl.value, 10) || 100);
});

for (const btn of topoPresetBtns) {
  btn.addEventListener('click', () => {
    const val = Number.parseInt(btn.dataset.topoPreset ?? '100', 10);
    setTopologyPercent(val);
  });
}

btnExtractNetwork.addEventListener('click', () => {
  void triggerExtractNetworkInChat();
});

btnRebirthRefill.addEventListener('click', () => {
  void handleRebirthRefillClick();
});

networkView = new StatementNetworkView(networkViewEl, {
  onJumpToNodes: (nodeIds, stmt) => {
    setViewMode('text');
    if (currentTopoPercent < 100) {
      setTopologyPercent(100);
    }
    window.requestAnimationFrame(() => {
      const target = nodeIds
        .map((id) => bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`))
        .find((el): el is HTMLElement => Boolean(el));
      if (target) {
        scrollTargetIntoView(target, 'center');
        target.classList.remove('is-ref-animate');
        void target.offsetWidth;
        target.classList.add('is-ref-animate');
        window.setTimeout(() => target.classList.remove('is-ref-animate'), 1500);
        setToast(`#${stmt.rank ?? '?'} (${stmt.weight}/100) im Dokument fokussiert.`);
      }
    });
  },
  onRequestExtract: () => {
    void triggerExtractNetworkInChat();
  },
});
syncTopologyControlsUi();

// Smooth mouse-wheel horizontal scrolling across viewport-height columns in multi-column mode.
scrollEl.addEventListener(
  'wheel',
  (event) => {
    if (effectiveColumns <= 1 || event.ctrlKey || event.metaKey) return;
    if (scrollEl.scrollWidth <= scrollEl.clientWidth + 1) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
      event.preventDefault();
      scrollEl.scrollLeft += event.deltaY;
    }
  },
  { passive: false },
);

scrollEl.addEventListener(
  'scroll',
  () => {
    if (effectiveColumns <= 1 || focusRulerEl.hidden || rulerScrollRafPending) return;
    rulerScrollRafPending = true;
    window.requestAnimationFrame(() => {
      rulerScrollRafPending = false;
      syncHorizontalFocusRulerViewport();
    });
  },
  { passive: true },
);

window.addEventListener('resize', () => {
  applyColumnLayout({ save: false });
  if (activeFocusElements.length > 0 || (!searchBarEl.hidden && searchMatchMarks.length > 0)) {
    renderFocusRuler();
  }
});

if (typeof ResizeObserver !== 'undefined') {
  const rulerObserver = new ResizeObserver(() => {
    if (isFittingFontScale) return;
    const nextScrollW = scrollEl.clientWidth;
    const nextScrollH = scrollEl.clientHeight;
    const nextBodyH = bodyEl.offsetHeight;
    if (Math.abs(nextScrollW - lastObservedScrollWidth) > 2 || Math.abs(nextScrollH - lastObservedScrollHeight) > 4) {
      lastObservedScrollWidth = nextScrollW;
      lastObservedScrollHeight = nextScrollH;
      lastObservedBodyHeight = nextBodyH;
      applyColumnLayout({ save: false });
    } else if (Math.abs(nextBodyH - lastObservedBodyHeight) > 4) {
      lastObservedBodyHeight = nextBodyH;
      renderColumnHandles();
    }
    if (activeFocusElements.length > 0 || (!searchBarEl.hidden && searchMatchMarks.length > 0)) {
      renderFocusRuler();
    }
  });
  rulerObserver.observe(bodyEl);
  rulerObserver.observe(scrollEl);
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'F1') {
    event.preventDefault();
    setHelpOpen(helpOverlayEl.hidden);
    return;
  }
  if (event.key === 'Escape') {
    if (isInlineEditing) {
      event.preventDefault();
      void finishInlineEditMode();
      return;
    }
    if (!restoreOverlayEl.hidden) {
      setRestoreDialogOpen(false);
      return;
    }
    if (!helpOverlayEl.hidden) {
      setHelpOpen(false);
      return;
    }
    if (!rebirthBarEl.hidden) {
      closeRebirthBar();
      return;
    }
    if (!driveBarEl.hidden) {
      closeDriveBar();
      return;
    }
    if (!savePathBarEl.hidden) {
      closeSavePathBar();
      return;
    }
    if (!searchBarEl.hidden) {
      closeSearchBar();
      return;
    }
    dismissActiveDiff();
    dismissReferenceFocus(true, false);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (isInlineEditing && event.key === 'Enter') {
      event.preventDefault();
      void finishInlineEditMode();
      return;
    }
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      openSearchBar(false);
      return;
    }
    if (event.key.toLowerCase() === 'h') {
      event.preventDefault();
      openSearchBar(true);
      return;
    }
    if (event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (isInlineEditing) {
        void finishInlineEditMode().then(() => handleSaveFileClick(event.shiftKey));
      } else {
        void handleSaveFileClick(event.shiftKey);
      }
      return;
    }
    if (isInlineEditing && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      // Let native contentEditable text undo/redo operate while typing in Word mode.
      return;
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      applyFontScale(Math.round(effectiveFontScale * 10) / 10 + FONT_SCALE_STEP, true, 'manual');
      setToast(`Textgröße: ${Math.round(effectiveFontScale * 100)} %`);
      return;
    }
    if (event.key === '-') {
      event.preventDefault();
      applyFontScale(Math.round(effectiveFontScale * 10) / 10 - FONT_SCALE_STEP, true, 'manual');
      setToast(`Textgröße: ${Math.round(effectiveFontScale * 100)} %`);
      return;
    }
    if (event.key === '0') {
      event.preventDefault();
      applyFontScale(1.0, true, 'auto');
      setToast(
        effectiveColumns > 1
          ? `Textgröße: Auto (${Math.round(effectiveFontScale * 100)} %)`
          : 'Textgröße: 100 %',
      );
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
    if (
      document.visibilityState !== 'visible' ||
      currentDocVersion === 0 ||
      versionCheckInFlight ||
      isInlineEditing ||
      isSavingInlineEdit
    ) {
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

loadViewPrefs();
applyFontScale(fontScale, false, fontFitMode);
applyColumnLayout({ save: false });
updateDiffToggleButton();
syncClearDiffButton();

bootstrap().catch((err) => {
  setToast(`Verbindungsfehler: ${err instanceof Error ? err.message : String(err)}`);
});
