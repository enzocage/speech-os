import fs from 'node:fs';
import path from 'node:path';

export type AttentionMode = 'delta' | 'pure-pointer';

export interface TextRangePointer {
  nodeId: string;
  start: number;
  end: number;
}

export interface HoverTrailEntry {
  nodeId: string;
  at: number;
  dwellMs?: number;
}

export interface AttentionState {
  updatedAt: number;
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

export interface AttentionUpdateInput {
  docVersion?: number;
  scrollPercent?: number;
  activeHeadingId?: string | null;
  visibleNodeIds?: string[];
  primaryNodeId?: string | null;
  hoveredNodeId?: string | null;
  recentHoveredNodeId?: string | null;
  recentHoveredAt?: number | null;
  hoverTrail?: HoverTrailEntry[];
  selectedNodeIds?: string[];
  textRange?: TextRangePointer | null;
  mode?: AttentionMode;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function sanitizeIdList(ids: unknown, limit = 60): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(item)) {
      out.push(item);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function sanitizeId(id: unknown): string | null {
  if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id)) {
    return id;
  }
  return null;
}

export class AttentionStore {
  private readonly filePath: string;
  private state: AttentionState;

  constructor(private readonly dataDir: string, initialDocVersion: number) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'attention_state.json');
    this.state = this.tryLoad(initialDocVersion);
  }

  private tryLoad(initialDocVersion: number): AttentionState {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<AttentionState>;
        if (parsed && typeof parsed.updatedAt === 'number') {
          return {
            updatedAt: parsed.updatedAt,
            docVersion: typeof parsed.docVersion === 'number' ? parsed.docVersion : initialDocVersion,
            scrollPercent: typeof parsed.scrollPercent === 'number' ? parsed.scrollPercent : 0,
            activeHeadingId: sanitizeId(parsed.activeHeadingId),
            visibleNodeIds: sanitizeIdList(parsed.visibleNodeIds),
            primaryNodeId: sanitizeId(parsed.primaryNodeId),
            hoveredNodeId: sanitizeId(parsed.hoveredNodeId),
            recentHoveredNodeId: sanitizeId(parsed.recentHoveredNodeId),
            recentHoveredAt: typeof parsed.recentHoveredAt === 'number' ? parsed.recentHoveredAt : null,
            hoverTrail: this.sanitizeTrail(parsed.hoverTrail),
            selectedNodeIds: sanitizeIdList(parsed.selectedNodeIds, 20),
            textRange: this.sanitizeRange(parsed.textRange),
            mode: parsed.mode === 'pure-pointer' ? 'pure-pointer' : 'delta',
          };
        }
      }
    } catch {
      // Fall back to clean default attention state.
    }

    return {
      updatedAt: 0,
      docVersion: initialDocVersion,
      scrollPercent: 0,
      activeHeadingId: null,
      visibleNodeIds: [],
      primaryNodeId: null,
      hoveredNodeId: null,
      recentHoveredNodeId: null,
      recentHoveredAt: null,
      hoverTrail: [],
      selectedNodeIds: [],
      textRange: null,
      mode: 'delta',
    };
  }

  private sanitizeTrail(raw: unknown): HoverTrailEntry[] {
    if (!Array.isArray(raw)) return [];
    const out: HoverTrailEntry[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const nodeId = sanitizeId(obj.nodeId);
      const at = typeof obj.at === 'number' && Number.isFinite(obj.at) ? obj.at : 0;
      const dwellMs =
        typeof obj.dwellMs === 'number' && Number.isFinite(obj.dwellMs)
          ? Math.max(0, Math.round(obj.dwellMs))
          : undefined;
      if (nodeId && at > 0) {
        out.push(dwellMs !== undefined ? { nodeId, at, dwellMs } : { nodeId, at });
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  private sanitizeRange(raw: unknown): TextRangePointer | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const nodeId = sanitizeId(obj.nodeId);
    const start = typeof obj.start === 'number' && Number.isFinite(obj.start) ? Math.max(0, Math.floor(obj.start)) : -1;
    const end = typeof obj.end === 'number' && Number.isFinite(obj.end) ? Math.max(0, Math.floor(obj.end)) : -1;
    if (!nodeId || start < 0 || end <= start) return null;
    return { nodeId, start, end };
  }

  getState(): AttentionState {
    return this.state;
  }

  update(input: AttentionUpdateInput): AttentionState {
    const next: AttentionState = {
      updatedAt: Date.now(),
      docVersion:
        typeof input.docVersion === 'number' ? input.docVersion : this.state.docVersion,
      scrollPercent:
        typeof input.scrollPercent === 'number'
          ? Math.max(0, Math.min(100, Math.round(input.scrollPercent)))
          : this.state.scrollPercent,
      activeHeadingId:
        input.activeHeadingId !== undefined
          ? sanitizeId(input.activeHeadingId)
          : this.state.activeHeadingId,
      visibleNodeIds:
        input.visibleNodeIds !== undefined
          ? sanitizeIdList(input.visibleNodeIds)
          : this.state.visibleNodeIds,
      primaryNodeId:
        input.primaryNodeId !== undefined
          ? sanitizeId(input.primaryNodeId)
          : this.state.primaryNodeId,
      hoveredNodeId:
        input.hoveredNodeId !== undefined
          ? sanitizeId(input.hoveredNodeId)
          : this.state.hoveredNodeId,
      recentHoveredNodeId:
        input.recentHoveredNodeId !== undefined
          ? sanitizeId(input.recentHoveredNodeId)
          : this.state.recentHoveredNodeId,
      recentHoveredAt:
        input.recentHoveredAt !== undefined
          ? (typeof input.recentHoveredAt === 'number' ? input.recentHoveredAt : null)
          : this.state.recentHoveredAt,
      hoverTrail:
        input.hoverTrail !== undefined
          ? this.sanitizeTrail(input.hoverTrail)
          : this.state.hoverTrail,
      selectedNodeIds:
        input.selectedNodeIds !== undefined
          ? sanitizeIdList(input.selectedNodeIds, 20)
          : this.state.selectedNodeIds,
      textRange:
        input.textRange !== undefined
          ? this.sanitizeRange(input.textRange)
          : this.state.textRange,
      mode:
        input.mode === 'pure-pointer' || input.mode === 'delta'
          ? input.mode
          : this.state.mode,
    };

    this.state = next;
    writeJsonAtomic(this.filePath, this.state);
    return this.state;
  }

  setMode(mode: AttentionMode): AttentionState {
    return this.update({ mode });
  }

  syncDocVersion(docVersion: number): AttentionState {
    if (this.state.docVersion === docVersion && this.state.updatedAt > 0) {
      return this.state;
    }
    return this.update({ docVersion });
  }
}
