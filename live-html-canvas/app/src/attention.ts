import type { App } from '@modelcontextprotocol/ext-apps';

export type AttentionMode = 'delta' | 'pure-pointer';

export interface TextRangePointer {
  nodeId: string;
  start: number;
  end: number;
}

export interface HoverTrailEntry {
  nodeId: string;
  at: number;
  dwellMs: number;
}

export interface AttentionSnapshot {
  docVersion: number;
  scrollPercent: number;
  activeHeadingId: string | null;
  visibleNodeIds: string[];
  primaryNodeId: string | null;
  hoveredNodeId: string | null;
  recentHoveredNodeId: string | null;
  recentHoveredAt: number | null;
  hoverTrail: HoverTrailEntry[];
  selectedNodeIds: string[];
  textRange: TextRangePointer | null;
  mode: AttentionMode;
}

export interface AttentionTrackerCallbacks {
  onStateChange?: (state: AttentionSnapshot) => void;
  onVersionMismatch?: (serverDocVersion: number) => void;
}

const HEADING_TAGS = new Set(['H1', 'H2', 'H3']);
const HOVER_DWELL_MS = 100;
const TRAIL_MIN_DWELL_MS = 250;
const TRAIL_WINDOW_MS = 20000;
const HOVER_HISTORY_MS = 8000;
const DEBOUNCE_SCROLL_HOVER_MS = 40;

export class AttentionTracker {
  private docVersion = 1;
  private mode: AttentionMode = 'delta';
  private scrollPercent = 0;
  private activeHeadingId: string | null = null;
  private visibleNodeIds: string[] = [];
  private primaryNodeId: string | null = null;
  private hoveredNodeId: string | null = null;
  private recentHoveredNodeId: string | null = null;
  private recentHoveredAt: number | null = null;
  private hoverTrail: HoverTrailEntry[] = [];
  private hoverEnteredAt: number | null = null;
  private selectedNodeIds: string[] = [];
  private textRange: TextRangePointer | null = null;

  private observer: IntersectionObserver | null = null;
  private intersectionEntries = new Map<string, IntersectionObserverEntry>();
  private hoverDwellTimer: number | null = null;
  private pendingHoverId: string | null = null;
  private rafPending = false;
  private flushTimer: number | null = null;
  private lastSentKey = '';
  private lastContextKey = '';
  private inFlight = false;
  private pendingFlush = false;
  private contextFlushPending = false;

  constructor(
    private readonly app: App,
    private readonly scrollEl: HTMLElement,
    private readonly bodyEl: HTMLElement,
    private readonly callbacks: AttentionTrackerCallbacks = {},
  ) {
    this.bindEvents();
  }

  private bindEvents(): void {
    this.scrollEl.addEventListener('scroll', this.handleScroll, { passive: true });
    this.bodyEl.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    this.bodyEl.addEventListener('pointerleave', this.handlePointerLeave, { passive: true });
    this.bodyEl.addEventListener('click', this.handleClick);
    document.addEventListener('selectionchange', this.handleSelectionChange);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  destroy(): void {
    this.observer?.disconnect();
    this.scrollEl.removeEventListener('scroll', this.handleScroll);
    this.bodyEl.removeEventListener('pointermove', this.handlePointerMove);
    this.bodyEl.removeEventListener('pointerleave', this.handlePointerLeave);
    this.bodyEl.removeEventListener('click', this.handleClick);
    document.removeEventListener('selectionchange', this.handleSelectionChange);
    window.removeEventListener('keydown', this.handleKeyDown);
    if (this.hoverDwellTimer !== null) window.clearTimeout(this.hoverDwellTimer);
    if (this.flushTimer !== null) window.clearTimeout(this.flushTimer);
  }

  setDocumentContext(docVersion: number, mode?: AttentionMode): void {
    this.docVersion = docVersion;
    if (mode) this.mode = mode;

    // Keep only selected IDs that still exist in the updated DOM.
    const validSelected = this.selectedNodeIds.filter((id) => this.findNodeEl(id) !== null);
    this.selectedNodeIds = validSelected;
    if (this.hoveredNodeId && !this.findNodeEl(this.hoveredNodeId)) {
      this.hoveredNodeId = null;
    }
    if (this.textRange && !this.findNodeEl(this.textRange.nodeId)) {
      this.textRange = null;
    }

    this.applySelectionClasses();
    this.observeNodes();
    this.scheduleFlush(true);
  }

  setMode(mode: AttentionMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.emitUiState();
    this.scheduleFlush(true);
  }

  getMode(): AttentionMode {
    return this.mode;
  }

  clearSelection(): void {
    if (this.selectedNodeIds.length === 0 && !this.textRange) return;
    this.selectedNodeIds = [];
    this.textRange = null;
    window.getSelection()?.removeAllRanges();
    this.applySelectionClasses();
    this.emitUiState();
    this.scheduleFlush(true);
  }

  getSnapshot(): AttentionSnapshot {
    const now = Date.now();
    const recentValid =
      this.recentHoveredNodeId &&
      this.recentHoveredAt &&
      now - this.recentHoveredAt <= HOVER_HISTORY_MS
        ? { id: this.recentHoveredNodeId, at: this.recentHoveredAt }
        : { id: null, at: null };

    const recentTrail = this.hoverTrail.filter((entry) => now - entry.at <= TRAIL_WINDOW_MS);
    return {
      docVersion: this.docVersion,
      scrollPercent: this.scrollPercent,
      activeHeadingId: this.activeHeadingId,
      visibleNodeIds: this.visibleNodeIds,
      primaryNodeId: this.primaryNodeId,
      hoveredNodeId: this.hoveredNodeId,
      recentHoveredNodeId: recentValid.id,
      recentHoveredAt: recentValid.at,
      hoverTrail: recentTrail,
      selectedNodeIds: this.selectedNodeIds,
      textRange: this.textRange,
      mode: this.mode,
    };
  }

  private findNodeEl(nodeId: string): HTMLElement | null {
    return this.bodyEl.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(nodeId)}"]`);
  }

  private observeNodes(): void {
    this.observer?.disconnect();
    this.intersectionEntries.clear();

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.nodeId;
          if (!id) continue;
          if (entry.isIntersecting) {
            this.intersectionEntries.set(id, entry);
          } else {
            this.intersectionEntries.delete(id);
          }
        }
        this.recomputeViewport();
        this.scheduleFlush(false);
      },
      {
        root: this.scrollEl,
        threshold: [0, 0.25, 0.6, 1.0],
      },
    );

    const nodes = this.bodyEl.querySelectorAll<HTMLElement>('[data-node-id]');
    nodes.forEach((el) => this.observer?.observe(el));
    this.recomputeViewport();
  }

  private recomputeViewport(): void {
    const isMultiCol = this.scrollEl.classList.contains('is-multi-column');
    if (isMultiCol) {
      const maxScrollX = Math.max(0, this.scrollEl.scrollWidth - this.scrollEl.clientWidth);
      this.scrollPercent =
        maxScrollX <= 1
          ? 0
          : Math.max(0, Math.min(100, Math.round((this.scrollEl.scrollLeft / maxScrollX) * 100)));
    } else {
      const maxScrollY = Math.max(1, this.scrollEl.scrollHeight - this.scrollEl.clientHeight);
      this.scrollPercent = Math.max(
        0,
        Math.min(100, Math.round((this.scrollEl.scrollTop / maxScrollY) * 100)),
      );
    }

    const scrollRect = this.scrollEl.getBoundingClientRect();
    const readingLineY = scrollRect.top + scrollRect.height * 0.35;
    const readingLineX = scrollRect.left + scrollRect.width * 0.35;

    const allNodes = Array.from(this.bodyEl.querySelectorAll<HTMLElement>('[data-node-id]'));
    const visible: string[] = [];
    let bestPrimary: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    let latestHeading: string | null = null;

    for (const el of allNodes) {
      const id = el.dataset.nodeId;
      if (!id) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) continue;

      if (HEADING_TAGS.has(el.tagName)) {
        if (isMultiCol) {
          if (rect.left <= scrollRect.left + scrollRect.width * 0.45) {
            latestHeading = id;
          }
        } else if (rect.top <= scrollRect.top + scrollRect.height * 0.45) {
          latestHeading = id;
        }
      }

      const intersectsY = rect.bottom > scrollRect.top && rect.top < scrollRect.bottom;
      const intersectsX = rect.right > scrollRect.left + 2 && rect.left < scrollRect.right - 2;
      const isVisible = isMultiCol
        ? intersectsX && intersectsY
        : this.intersectionEntries.has(id) || intersectsY;

      if (isVisible) {
        visible.push(id);
        const centerY = rect.top + rect.height / 2;
        const dist = isMultiCol
          ? Math.hypot((rect.left + rect.width / 2 - readingLineX) * 0.65, centerY - readingLineY)
          : Math.abs(centerY - readingLineY);
        if (dist < bestDist) {
          bestDist = dist;
          bestPrimary = id;
        }
      }
    }

    this.visibleNodeIds = visible.slice(0, 60);
    this.primaryNodeId = bestPrimary;
    this.activeHeadingId = latestHeading;
    this.emitUiState();
  }

  private handleScroll = (): void => {
    this.recomputeViewport();
    this.scheduleFlush(false);
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.bodyEl.isContentEditable) return;
    if (this.rafPending) return;
    this.rafPending = true;
    window.requestAnimationFrame(() => {
      this.rafPending = false;
      const targetEl = event.target as Element | null;
      if (targetEl?.closest('[data-diff-ui], [data-diff-ghost]')) return;

      const target = targetEl?.closest<HTMLElement>('[data-node-id]');
      const nodeId = target?.dataset.nodeId ?? null;
      if (nodeId === this.pendingHoverId) return;

      this.pendingHoverId = nodeId;
      this.applyHoverVisual(nodeId);

      if (this.hoverDwellTimer !== null) {
        window.clearTimeout(this.hoverDwellTimer);
      }

      this.hoverDwellTimer = window.setTimeout(() => {
        this.hoverDwellTimer = null;
        const ts = Date.now();
        this.finalizeActiveHoverDwell(ts);

        this.hoveredNodeId = this.pendingHoverId;
        if (this.hoveredNodeId) {
          this.hoverEnteredAt = ts;
          this.recentHoveredNodeId = this.hoveredNodeId;
          this.recentHoveredAt = ts;
          const trimmed = this.hoverTrail.filter((entry) => ts - entry.at <= TRAIL_WINDOW_MS);
          const last = trimmed[trimmed.length - 1];
          if (!last || last.nodeId !== this.hoveredNodeId) {
            trimmed.push({ nodeId: this.hoveredNodeId, at: ts, dwellMs: HOVER_DWELL_MS });
          } else {
            last.at = ts;
          }
          this.hoverTrail = trimmed.slice(-8);
        } else {
          this.hoverEnteredAt = null;
        }
        this.emitUiState();
        this.scheduleFlush(false);
      }, HOVER_DWELL_MS);
    });
  };

  private finalizeActiveHoverDwell(now: number): void {
    if (!this.hoveredNodeId || !this.hoverEnteredAt) return;
    const totalDwell = Math.max(HOVER_DWELL_MS, now - this.hoverEnteredAt);
    const last = this.hoverTrail[this.hoverTrail.length - 1];
    if (last && last.nodeId === this.hoveredNodeId) {
      if (totalDwell < TRAIL_MIN_DWELL_MS) {
        // Drop brief transit sweeps across neighboring nodes.
        this.hoverTrail.pop();
      } else {
        last.dwellMs = totalDwell;
        last.at = now;
      }
    }
    this.hoverEnteredAt = null;
  }

  private handlePointerLeave = (): void => {
    if (this.hoverDwellTimer !== null) {
      window.clearTimeout(this.hoverDwellTimer);
      this.hoverDwellTimer = null;
    }
    this.pendingHoverId = null;
    this.applyHoverVisual(null);
    if (this.hoveredNodeId !== null) {
      const ts = Date.now();
      this.finalizeActiveHoverDwell(ts);
      this.recentHoveredNodeId = this.hoveredNodeId;
      this.recentHoveredAt = ts;
      this.hoveredNodeId = null;
      this.emitUiState();
      this.scheduleFlush(true);
    }
  };

  private handleClick = (event: MouseEvent): void => {
    if (this.bodyEl.isContentEditable) return;
    const targetEl = event.target as Element | null;
    if (targetEl?.closest('[data-diff-ui], [data-diff-ghost], summary, [data-collapsible-toggle], [data-module-collapse-ui]')) return;

    const selText = window.getSelection()?.toString().trim() ?? '';
    if (selText.length > 0) {
      // User just dragged to select text; keep selectionchange result intact.
      return;
    }

    const clickedNode = targetEl?.closest<HTMLElement>('[data-node-id]');
    if (!clickedNode?.dataset.nodeId) return;

    const id = clickedNode.dataset.nodeId;
    this.textRange = null;

    if (event.shiftKey) {
      if (this.selectedNodeIds.includes(id)) {
        this.selectedNodeIds = this.selectedNodeIds.filter((item) => item !== id);
      } else {
        this.selectedNodeIds = [...this.selectedNodeIds, id];
      }
    } else if (this.selectedNodeIds.length === 1 && this.selectedNodeIds[0] === id) {
      this.selectedNodeIds = [];
    } else {
      this.selectedNodeIds = [id];
    }

    this.applySelectionClasses();
    this.emitUiState();
    this.scheduleFlush(true);
  };

  private handleSelectionChange = (): void => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (this.textRange !== null) {
        this.textRange = null;
        this.emitUiState();
        this.scheduleFlush(false);
      }
      return;
    }

    const range = sel.getRangeAt(0);
    const startEl = this.resolveElement(range.startContainer)?.closest<HTMLElement>('[data-node-id]');
    const endEl = this.resolveElement(range.endContainer)?.closest<HTMLElement>('[data-node-id]');
    if (!startEl || !this.bodyEl.contains(startEl)) return;

    const startId = startEl.dataset.nodeId;
    const endId = endEl?.dataset.nodeId;
    if (!startId) return;

    if (endId && endId !== startId) {
      // Cross-node drag selection: capture every block in DOM order between startEl and endEl.
      const allNodes = Array.from(this.bodyEl.querySelectorAll<HTMLElement>('[data-node-id]'));
      const startIdx = allNodes.indexOf(startEl);
      const endIdx = allNodes.indexOf(endEl!);
      if (startIdx >= 0 && endIdx >= 0) {
        const low = Math.min(startIdx, endIdx);
        const high = Math.max(startIdx, endIdx);
        let slice = allNodes.slice(low, high + 1);

        // Drop trailing node if selection stopped at character offset 0 inside it.
        const forward = startIdx <= endIdx;
        const tailEl = forward ? endEl! : startEl;
        const tailRange = document.createRange();
        tailRange.selectNodeContents(tailEl);
        tailRange.setEnd(range.endContainer, range.endOffset);
        if (tailRange.toString().length === 0 && slice.length > 1) {
          slice = slice.filter((el) => el !== tailEl);
        }

        // Remove parent container nodes (e.g. <ul>) when descendant items are also selected.
        const filtered = slice.filter(
          (el) => !slice.some((other) => other !== el && el.contains(other)),
        );
        const nextIds = filtered
          .map((el) => el.dataset.nodeId)
          .filter((id): id is string => Boolean(id));

        if (nextIds.length > 0) {
          this.selectedNodeIds = Array.from(new Set(nextIds));
          this.textRange = null;
          this.applySelectionClasses();
          this.emitUiState();
          this.scheduleFlush(true);
          return;
        }
      }
    }

    const preStart = document.createRange();
    preStart.selectNodeContents(startEl);
    preStart.setEnd(range.startContainer, range.startOffset);
    const start = preStart.toString().length;

    const preEnd = document.createRange();
    preEnd.selectNodeContents(startEl);
    preEnd.setEnd(range.endContainer, range.endOffset);
    const end = preEnd.toString().length;

    if (end <= start) return;

    this.selectedNodeIds = [startId];
    this.textRange = { nodeId: startId, start, end };
    this.applySelectionClasses();
    this.emitUiState();
    this.scheduleFlush(true);
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.clearSelection();
    }
  };

  private resolveElement(node: Node | null): Element | null {
    if (!node) return null;
    return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  }

  private applyHoverVisual(hoveredId: string | null): void {
    const prev = this.bodyEl.querySelectorAll<HTMLElement>('[data-node-id].is-hovered');
    prev.forEach((el) => {
      if (el.dataset.nodeId !== hoveredId) {
        el.classList.remove('is-hovered');
      }
    });
    if (hoveredId) {
      this.findNodeEl(hoveredId)?.classList.add('is-hovered');
    }
  }

  private applySelectionClasses(): void {
    const selectedSet = new Set(this.selectedNodeIds);
    const nodes = this.bodyEl.querySelectorAll<HTMLElement>('[data-node-id]');
    nodes.forEach((el) => {
      const id = el.dataset.nodeId;
      el.classList.toggle('is-selected', Boolean(id && selectedSet.has(id)));
    });
  }

  private emitUiState(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  private scheduleFlush(immediate: boolean): void {
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (immediate) {
      void this.flush();
    } else {
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, DEBOUNCE_SCROLL_HOVER_MS);
    }
  }

  private async flush(): Promise<void> {
    const snap = this.getSnapshot();
    const key = JSON.stringify({
      docVersion: snap.docVersion,
      scrollPercent: snap.scrollPercent,
      activeHeadingId: snap.activeHeadingId,
      visibleNodeIds: snap.visibleNodeIds,
      primaryNodeId: snap.primaryNodeId,
      hoveredNodeId: snap.hoveredNodeId,
      selectedNodeIds: snap.selectedNodeIds,
      textRange: snap.textRange,
      mode: snap.mode,
    });

    if (key === this.lastSentKey) return;

    if (this.inFlight) {
      this.pendingFlush = true;
      return;
    }

    this.inFlight = true;
    try {
      this.lastSentKey = key;
      const res = await this.app.callServerTool({
        name: 'app_update_attention',
        arguments: snap as unknown as Record<string, unknown>,
      });
      const serverVersion = (res.structuredContent as { docVersion?: number } | undefined)?.docVersion;
      if (typeof serverVersion === 'number' && serverVersion !== this.docVersion) {
        this.callbacks.onVersionMismatch?.(serverVersion);
      }
      await this.syncHostModelContext(snap);
    } catch {
      // Keep UI responsive even if host temporarily rejects while closing.
    } finally {
      this.inFlight = false;
      if (this.pendingFlush) {
        this.pendingFlush = false;
        void this.flush();
      }
    }
  }

  private async syncHostModelContext(snap: AttentionSnapshot): Promise<void> {
    if (!this.app.getHostCapabilities()?.updateModelContext) return;

    const contextKey = JSON.stringify({
      selectedNodeIds: snap.selectedNodeIds,
      textRange: snap.textRange,
      docVersion: snap.docVersion,
    });
    if (contextKey === this.lastContextKey || this.contextFlushPending) return;
    this.lastContextKey = contextKey;

    this.contextFlushPending = true;
    try {
      if (snap.selectedNodeIds.length === 0 && !snap.textRange) {
        await this.app.updateModelContext({ content: [] });
        return;
      }

      const rangeSuffix = snap.textRange
        ? ` (Zeichen ${snap.textRange.start}–${snap.textRange.end})`
        : '';
      const idsLabel = snap.selectedNodeIds.join(', ');
      const text = `[Live HTML Canvas Fokus v${snap.docVersion}] Markiert: ${idsLabel}${rangeSuffix}`;

      await this.app.updateModelContext({
        content: [
          {
            type: 'text',
            text,
            _meta: {
              'com.google.antigravity/ui': {
                label: `Markiert: ${idsLabel}`,
              },
            },
          } as unknown as { type: 'text'; text: string },
        ],
      });
    } catch {
      // Ignore host rejections on unsupported surfaces.
    } finally {
      this.contextFlushPending = false;
    }
  }
}
