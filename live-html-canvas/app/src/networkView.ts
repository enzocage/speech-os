export type RebirthPhase = 'crystallize' | 'refill' | 'complete';

export interface TopologyStatement {
  id: string;
  text: string;
  weight: number;
  rank?: number;
  category?: string;
  sourceNodeIds?: string[];
  origin?: 'user' | 'ai-refill' | 'extracted';
}

export interface TopologyEdge {
  from: string;
  to: string;
  relation: string;
}

export interface DocumentTopology {
  rebirthPhase: RebirthPhase;
  updatedAt: number;
  summary?: string;
  statements: TopologyStatement[];
  edges: TopologyEdge[];
}

export interface NetworkViewCallbacks {
  onJumpToNodes: (nodeIds: string[], statement: TopologyStatement) => void;
  onRequestExtract: () => void;
}

interface PositionedNode {
  stmt: TopologyStatement;
  x: number;
  y: number;
  width: number;
  height: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function getTierInfo(weight: number): { key: 'peak' | 'pillar' | 'lever' | 'base'; label: string } {
  if (weight >= 85) return { key: 'peak', label: 'Gipfel · Kern' };
  if (weight >= 65) return { key: 'pillar', label: 'Tragender Pfeiler' };
  if (weight >= 40) return { key: 'lever', label: 'Operativer Hebel' };
  return { key: 'base', label: 'Kontext' };
}

function getOriginLabel(origin?: TopologyStatement['origin']): string {
  if (origin === 'user') return 'User-Kern';
  if (origin === 'ai-refill') return 'KI-Auffüllung';
  return 'Kernaussage';
}

export class StatementNetworkView {
  private topology: DocumentTopology | null = null;
  private topPercent = 100;
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private customOffsets = new Map<string, { dx: number; dy: number }>();
  private positioned = new Map<string, PositionedNode>();
  private cardEls = new Map<string, HTMLElement>();
  private edgePaths = new Map<string, { path: SVGPathElement; labelG: SVGGElement; edge: TopologyEdge }>();

  private readonly stageEl: HTMLDivElement;
  private readonly bandsEl: HTMLDivElement;
  private readonly svgEl: SVGSVGElement;
  private readonly cardsLayerEl: HTMLDivElement;
  private readonly detailBarEl: HTMLDivElement;
  private readonly emptyEl: HTMLDivElement;

  constructor(
    private readonly containerEl: HTMLElement,
    private readonly callbacks: NetworkViewCallbacks,
  ) {
    this.containerEl.innerHTML = '';

    this.emptyEl = document.createElement('div');
    this.emptyEl.className = 'network-empty';
    this.emptyEl.hidden = true;

    this.stageEl = document.createElement('div');
    this.stageEl.className = 'network-stage';

    this.bandsEl = document.createElement('div');
    this.bandsEl.className = 'network-elevation-bands';
    this.bandsEl.setAttribute('aria-hidden', 'true');

    this.svgEl = document.createElementNS(SVG_NS, 'svg');
    this.svgEl.setAttribute('class', 'network-edges-svg');

    this.cardsLayerEl = document.createElement('div');
    this.cardsLayerEl.className = 'network-cards-layer';

    this.stageEl.append(this.bandsEl, this.svgEl, this.cardsLayerEl);

    this.detailBarEl = document.createElement('div');
    this.detailBarEl.className = 'network-detail-bar';
    this.detailBarEl.hidden = true;

    this.containerEl.append(this.emptyEl, this.stageEl, this.detailBarEl);

    this.stageEl.addEventListener('click', (event) => {
      if ((event.target as Element | null)?.closest('.network-card')) return;
      if (this.selectedId !== null) {
        this.selectedId = null;
        this.applyFocusStyling();
        this.renderDetailBar();
      }
    });
  }

  setData(topology: DocumentTopology | null, topPercent: number): void {
    const prevCount = this.topology?.statements.length ?? 0;
    const nextCount = topology?.statements.length ?? 0;
    if (prevCount !== nextCount) {
      this.customOffsets.clear();
    }
    this.topology = topology;
    this.topPercent = Math.max(10, Math.min(100, topPercent));
    if (this.selectedId && !topology?.statements.some((s) => s.id === this.selectedId)) {
      this.selectedId = null;
    }
    this.render();
  }

  setTopPercent(topPercent: number): void {
    const next = Math.max(10, Math.min(100, topPercent));
    if (next === this.topPercent) return;
    this.topPercent = next;
    this.render();
  }

  render(): void {
    const allStatements = this.topology?.statements ?? [];
    if (allStatements.length === 0) {
      this.stageEl.hidden = true;
      this.detailBarEl.hidden = true;
      this.emptyEl.hidden = false;
      this.emptyEl.innerHTML = '';

      const title = document.createElement('h3');
      title.textContent = 'Noch kein verdichtetes Aussagennetzwerk angelegt';
      const desc = document.createElement('p');
      desc.textContent =
        'Extrahiere die wichtigsten Kernaussagen aus diesem Dokument als topologisch gewichtetes Netzwerk (wichtige Thesen oben, unterstützende Aspekte weiter unten, inhaltlich vernetzt).';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-rebirth';
      btn.textContent = '✨ Kernaussagen-Netzwerk jetzt extrahieren';
      btn.addEventListener('click', () => this.callbacks.onRequestExtract());
      this.emptyEl.append(title, desc, btn);
      return;
    }

    this.emptyEl.hidden = false;
    this.emptyEl.hidden = true;
    this.stageEl.hidden = false;

    const sorted = allStatements.slice().sort((a, b) => b.weight - a.weight);
    const keepCount =
      this.topPercent >= 100
        ? sorted.length
        : Math.max(1, Math.ceil((sorted.length * this.topPercent) / 100));
    const visibleStatements = sorted.slice(0, keepCount);
    const visibleIds = new Set(visibleStatements.map((s) => s.id));
    const visibleEdges = (this.topology?.edges ?? []).filter(
      (e) => visibleIds.has(e.from) && visibleIds.has(e.to),
    );

    const viewportW = Math.max(720, this.containerEl.clientWidth - 28);
    const stageW = Math.max(viewportW, 840);
    const topPad = 48;
    const bottomPad = 68;
    const bandHeight = Math.max(640, Math.min(1250, 320 + visibleStatements.length * 64));
    const stageH = topPad + bandHeight + bottomPad;

    this.stageEl.style.width = `${stageW}px`;
    this.stageEl.style.minHeight = `${stageH}px`;
    this.stageEl.style.height = `${stageH}px`;

    this.renderElevationBands(topPad, bandHeight);
    this.computeLayout(visibleStatements, stageW, topPad, bandHeight);
    this.renderCards(visibleStatements);
    this.renderEdges(visibleEdges, stageW, stageH);
    this.applyFocusStyling();
    this.renderDetailBar();
  }

  private renderElevationBands(topPad: number, bandHeight: number): void {
    this.bandsEl.innerHTML = '';
    const bands = [
      { topPct: 0, heightPct: 22, label: '100–85 · Gipfel & Kernüberzeugung', cls: 'band-peak' },
      { topPct: 22, heightPct: 28, label: '84–65 · Tragende Pfeiler', cls: 'band-pillar' },
      { topPct: 50, heightPct: 28, label: '64–40 · Operative Hebel', cls: 'band-lever' },
      { topPct: 78, heightPct: 22, label: '< 40 · Kontext & Vertiefung', cls: 'band-base' },
    ];
    for (const b of bands) {
      const band = document.createElement('div');
      band.className = `network-band ${b.cls}`;
      band.style.top = `${topPad + (bandHeight * b.topPct) / 100}px`;
      band.style.height = `${(bandHeight * b.heightPct) / 100}px`;
      const lbl = document.createElement('span');
      lbl.className = 'network-band-label';
      lbl.textContent = b.label;
      band.appendChild(lbl);
      this.bandsEl.appendChild(band);
    }
  }

  private computeLayout(
    statements: TopologyStatement[],
    stageW: number,
    topPad: number,
    bandHeight: number,
  ): void {
    this.positioned.clear();
    const minW = Math.min(...statements.map((s) => s.weight));
    const maxW = Math.max(...statements.map((s) => s.weight));
    const weightSpan = Math.max(15, maxW - minW);

    // Group into vertical elevation rows so cards never collide while staying strictly topologically ordered.
    const buckets: TopologyStatement[][] = [];
    const maxCols = Math.max(2, Math.min(4, Math.floor((stageW - 60) / 260)));

    for (const stmt of statements) {
      const lastBucket = buckets[buckets.length - 1];
      const normY = (maxW - stmt.weight) / weightSpan;
      if (!lastBucket) {
        buckets.push([stmt]);
      } else {
        const lastWeight = lastBucket[0].weight;
        const closeWeight = Math.abs(lastWeight - stmt.weight) <= 9;
        // Peak node(s) stay prominent (max 2 wide at top), lower tiers pack up to maxCols.
        const bucketLimit = stmt.weight >= 90 ? 2 : maxCols;
        if (closeWeight && lastBucket.length < bucketLimit && normY >= 0) {
          lastBucket.push(stmt);
        } else {
          buckets.push([stmt]);
        }
      }
    }

    const rowCount = Math.max(1, buckets.length);
    const usableH = Math.max(220, bandHeight - 110);

    buckets.forEach((row, rowIdx) => {
      const avgWeight = row.reduce((acc, s) => acc + s.weight, 0) / row.length;
      const weightRatio = (maxW - avgWeight) / weightSpan;
      const rankRatio = rowCount > 1 ? rowIdx / (rowCount - 1) : 0;
      // Blend exact weight elevation (65%) with guaranteed row separation (35%) for zero overlap + faithful altitude!
      const blendedY = weightRatio * 0.65 + rankRatio * 0.35;
      const baseY = topPad + 16 + blendedY * usableH;

      const count = row.length;
      const cardW = Math.min(
        avgWeight >= 90 ? 330 : 272,
        Math.max(210, Math.floor((stageW - 64 - (count - 1) * 28) / count)),
      );
      const totalRowW = count * cardW + (count - 1) * 28;
      const startX = Math.max(24, Math.floor((stageW - totalRowW) / 2));

      row.forEach((stmt, colIdx) => {
        const offset = this.customOffsets.get(stmt.id) ?? { dx: 0, dy: 0 };
        const estLines = Math.max(2, Math.ceil(stmt.text.length / Math.max(24, Math.floor(cardW / 7.2))));
        const estHeight = Math.min(165, 58 + estLines * 17);
        const x = Math.max(12, Math.min(stageW - cardW - 12, startX + colIdx * (cardW + 28) + offset.dx));
        const y = Math.max(topPad + 6, baseY + offset.dy);
        this.positioned.set(stmt.id, { stmt, x, y, width: cardW, height: estHeight });
      });
    });

    // Final vertical collision sweep so no two cards overlap even with varying text lengths.
    const nodes = Array.from(this.positioned.values()).sort((a, b) => a.y - b.y);
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        const overlapX = a.x < b.x + b.width + 14 && a.x + a.width + 14 > b.x;
        const minGapY = a.height + 24;
        if (overlapX && b.y < a.y + minGapY) {
          b.y = a.y + minGapY;
        }
      }
    }

    const maxBottom = nodes.reduce((acc, n) => Math.max(acc, n.y + n.height + 56), topPad + bandHeight);
    if (maxBottom > topPad + bandHeight) {
      this.stageEl.style.height = `${Math.ceil(maxBottom)}px`;
    }
  }

  private renderCards(statements: TopologyStatement[]): void {
    this.cardsLayerEl.innerHTML = '';
    this.cardEls.clear();

    for (const stmt of statements) {
      const pos = this.positioned.get(stmt.id);
      if (!pos) continue;
      const tier = getTierInfo(stmt.weight);

      const card = document.createElement('div');
      card.className = `network-card tier-${tier.key}`;
      card.dataset.stmtId = stmt.id;
      card.style.left = `${pos.x}px`;
      card.style.top = `${pos.y}px`;
      card.style.width = `${pos.width}px`;

      const header = document.createElement('div');
      header.className = 'network-card-header';

      const rankBadge = document.createElement('span');
      rankBadge.className = 'network-rank-badge';
      rankBadge.textContent = `#${stmt.rank ?? '?'}`;

      const cat = document.createElement('span');
      cat.className = 'network-card-cat';
      cat.textContent = stmt.category || getOriginLabel(stmt.origin);

      const weightPill = document.createElement('span');
      weightPill.className = 'network-weight-pill';
      weightPill.textContent = `${stmt.weight}`;
      weightPill.title = `Topologisches Gewicht: ${stmt.weight} / 100 (${tier.label})`;

      header.append(rankBadge, cat, weightPill);

      const body = document.createElement('div');
      body.className = 'network-card-text';
      body.textContent = stmt.text;

      card.append(header, body);

      card.addEventListener('pointerenter', () => {
        this.hoveredId = stmt.id;
        this.applyFocusStyling();
      });
      card.addEventListener('pointerleave', () => {
        if (this.hoveredId === stmt.id) {
          this.hoveredId = null;
          this.applyFocusStyling();
        }
      });

      this.bindCardDragAndClick(card, stmt);
      this.cardsLayerEl.appendChild(card);
      this.cardEls.set(stmt.id, card);
    }

    // Measure actual rendered card heights for crisp SVG edge anchoring.
    for (const [id, card] of this.cardEls.entries()) {
      const pos = this.positioned.get(id);
      if (pos) {
        pos.height = card.offsetHeight;
      }
    }
  }

  private bindCardDragAndClick(card: HTMLElement, stmt: TopologyStatement): void {
    card.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const pos = this.positioned.get(stmt.id);
      if (!pos) return;
      const origX = pos.x;
      const origY = pos.y;
      const existingOffset = this.customOffsets.get(stmt.id) ?? { dx: 0, dy: 0 };
      let moved = false;

      card.setPointerCapture(event.pointerId);

      const onMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        card.classList.add('is-dragging');
        pos.x = Math.max(8, origX + dx);
        pos.y = Math.max(36, origY + dy);
        card.style.left = `${pos.x}px`;
        card.style.top = `${pos.y}px`;
        this.customOffsets.set(stmt.id, {
          dx: existingOffset.dx + (pos.x - origX),
          dy: existingOffset.dy + (pos.y - origY),
        });
        this.updateEdgeGeometry();
      };

      const onUp = (upEvent: PointerEvent) => {
        card.classList.remove('is-dragging');
        if (card.hasPointerCapture(upEvent.pointerId)) {
          card.releasePointerCapture(upEvent.pointerId);
        }
        card.removeEventListener('pointermove', onMove);
        card.removeEventListener('pointerup', onUp);
        card.removeEventListener('pointercancel', onUp);
        if (!moved) {
          this.selectedId = this.selectedId === stmt.id ? null : stmt.id;
          this.applyFocusStyling();
          this.renderDetailBar();
        }
      };

      card.addEventListener('pointermove', onMove);
      card.addEventListener('pointerup', onUp);
      card.addEventListener('pointercancel', onUp);
    });

    card.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      if (stmt.sourceNodeIds && stmt.sourceNodeIds.length > 0) {
        this.callbacks.onJumpToNodes(stmt.sourceNodeIds, stmt);
      }
    });
  }

  private renderEdges(edges: TopologyEdge[], stageW: number, stageH: number): void {
    const finalH = Math.max(stageH, parseInt(this.stageEl.style.height || '0', 10) || stageH);
    this.svgEl.setAttribute('width', String(stageW));
    this.svgEl.setAttribute('height', String(finalH));
    this.svgEl.setAttribute('viewBox', `0 0 ${stageW} ${finalH}`);
    this.svgEl.innerHTML = '';
    this.edgePaths.clear();

    const defs = document.createElementNS(SVG_NS, 'defs');
    const makeMarker = (id: string, color: string) => {
      const marker = document.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', id);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '8');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '6');
      marker.setAttribute('markerHeight', '6');
      marker.setAttribute('orient', 'auto-start-reverse');
      const arrow = document.createElementNS(SVG_NS, 'path');
      arrow.setAttribute('d', 'M 0 1.5 L 9 5 L 0 8.5 z');
      arrow.setAttribute('fill', color);
      marker.appendChild(arrow);
      return marker;
    };
    defs.append(
      makeMarker('net-arrow', 'currentColor'),
      makeMarker('net-arrow-active', '#7c3aed'),
    );
    this.svgEl.appendChild(defs);

    edges.forEach((edge, idx) => {
      const key = `${edge.from}->${edge.to}:${idx}`;
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', 'network-edge-path');
      path.setAttribute('marker-end', 'url(#net-arrow)');

      const labelG = document.createElementNS(SVG_NS, 'g');
      labelG.setAttribute('class', 'network-edge-label-group');

      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('class', 'network-edge-label-bg');
      rect.setAttribute('rx', '6');
      rect.setAttribute('ry', '6');

      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('class', 'network-edge-label-text');
      text.setAttribute('text-anchor', 'middle');
      text.setAttribute('dominant-baseline', 'central');
      text.textContent = edge.relation;

      labelG.append(rect, text);
      this.svgEl.append(path, labelG);
      this.edgePaths.set(key, { path, labelG, edge });
    });

    this.updateEdgeGeometry();
  }

  private updateEdgeGeometry(): void {
    for (const { path, labelG, edge } of this.edgePaths.values()) {
      const a = this.positioned.get(edge.from);
      const b = this.positioned.get(edge.to);
      if (!a || !b) continue;

      const ax = a.x + a.width / 2;
      const ay = a.y + a.height / 2;
      const bx = b.x + b.width / 2;
      const by = b.y + b.height / 2;

      let x1 = ax;
      let y1 = ay;
      let x2 = bx;
      let y2 = by;

      const dy = by - ay;
      const dx = bx - ax;
      if (Math.abs(dy) >= Math.abs(dx) * 0.45) {
        y1 = dy >= 0 ? a.y + a.height : a.y;
        y2 = dy >= 0 ? b.y : b.y + b.height;
      } else {
        x1 = dx >= 0 ? a.x + a.width : a.x;
        x2 = dx >= 0 ? b.x : b.x + b.width;
      }

      const curveOffset = Math.min(90, Math.max(28, Math.hypot(x2 - x1, y2 - y1) * 0.28));
      const c1x = Math.abs(dy) >= Math.abs(dx) * 0.45 ? x1 : x1 + (dx >= 0 ? curveOffset : -curveOffset);
      const c1y = Math.abs(dy) >= Math.abs(dx) * 0.45 ? y1 + (dy >= 0 ? curveOffset : -curveOffset) : y1;
      const c2x = Math.abs(dy) >= Math.abs(dx) * 0.45 ? x2 : x2 - (dx >= 0 ? curveOffset : -curveOffset);
      const c2y = Math.abs(dy) >= Math.abs(dx) * 0.45 ? y2 - (dy >= 0 ? curveOffset : -curveOffset) : y2;

      path.setAttribute('d', `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`);

      const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
      const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
      const textEl = labelG.querySelector('text');
      const rectEl = labelG.querySelector('rect');
      if (textEl && rectEl) {
        textEl.setAttribute('x', midX.toFixed(1));
        textEl.setAttribute('y', midY.toFixed(1));
        const labelW = Math.max(38, edge.relation.length * 6.2 + 12);
        const labelH = 17;
        rectEl.setAttribute('x', (midX - labelW / 2).toFixed(1));
        rectEl.setAttribute('y', (midY - labelH / 2).toFixed(1));
        rectEl.setAttribute('width', labelW.toFixed(1));
        rectEl.setAttribute('height', String(labelH));
      }
    }
  }

  private applyFocusStyling(): void {
    const activeId = this.hoveredId ?? this.selectedId;
    if (!activeId) {
      this.cardEls.forEach((el) => {
        el.classList.remove('is-active', 'is-neighbor', 'is-dimmed');
      });
      this.edgePaths.forEach(({ path, labelG }) => {
        path.classList.remove('is-active', 'is-dimmed');
        path.setAttribute('marker-end', 'url(#net-arrow)');
        labelG.classList.remove('is-active', 'is-dimmed');
      });
      return;
    }

    const neighborIds = new Set<string>([activeId]);
    this.edgePaths.forEach(({ path, labelG, edge }) => {
      const touches = edge.from === activeId || edge.to === activeId;
      if (touches) {
        neighborIds.add(edge.from);
        neighborIds.add(edge.to);
        path.classList.add('is-active');
        path.classList.remove('is-dimmed');
        path.setAttribute('marker-end', 'url(#net-arrow-active)');
        labelG.classList.add('is-active');
        labelG.classList.remove('is-dimmed');
      } else {
        path.classList.remove('is-active');
        path.classList.add('is-dimmed');
        path.setAttribute('marker-end', 'url(#net-arrow)');
        labelG.classList.remove('is-active');
        labelG.classList.add('is-dimmed');
      }
    });

    this.cardEls.forEach((el, id) => {
      el.classList.toggle('is-active', id === activeId);
      el.classList.toggle('is-neighbor', id !== activeId && neighborIds.has(id));
      el.classList.toggle('is-dimmed', !neighborIds.has(id));
    });
  }

  private renderDetailBar(): void {
    if (!this.selectedId || !this.topology) {
      this.detailBarEl.hidden = true;
      return;
    }
    const stmt = this.topology.statements.find((s) => s.id === this.selectedId);
    if (!stmt) {
      this.detailBarEl.hidden = true;
      return;
    }
    const tier = getTierInfo(stmt.weight);
    const links = (this.topology.edges ?? []).filter(
      (e) => e.from === stmt.id || e.to === stmt.id,
    );

    this.detailBarEl.innerHTML = '';
    const meta = document.createElement('div');
    meta.className = 'network-detail-meta';
    meta.innerHTML = `<strong>#${stmt.rank ?? '?'} · Gewicht ${stmt.weight}/100</strong> (${tier.label}${stmt.category ? ` · ${stmt.category}` : ''} · ${links.length} Verbindungen)`;

    const text = document.createElement('div');
    text.className = 'network-detail-text';
    text.textContent = stmt.text;

    const actions = document.createElement('div');
    actions.className = 'network-detail-actions';

    if (stmt.sourceNodeIds && stmt.sourceNodeIds.length > 0) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn btn-accent';
      jumpBtn.textContent = '→ Im Dokument zeigen';
      jumpBtn.addEventListener('click', () => {
        this.callbacks.onJumpToNodes(stmt.sourceNodeIds!, stmt);
      });
      actions.appendChild(jumpBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-subtle';
    closeBtn.textContent = '×';
    closeBtn.title = 'Auswahl schließen';
    closeBtn.addEventListener('click', () => {
      this.selectedId = null;
      this.applyFocusStyling();
      this.renderDetailBar();
    });
    actions.appendChild(closeBtn);

    const left = document.createElement('div');
    left.className = 'network-detail-left';
    left.append(meta, text);

    this.detailBarEl.append(left, actions);
    this.detailBarEl.hidden = false;
  }
}
