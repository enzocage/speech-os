import fs from 'node:fs';
import path from 'node:path';
import {
  defaultTreeAdapter,
  parse,
  parseFragment,
  serialize,
  serializeOuter,
  type DefaultTreeAdapterTypes,
} from 'parse5';
import { isMarkdownFileName, markdownToHtml } from '../../shared/markdown.js';

type Document = DefaultTreeAdapterTypes.Document;
type DocumentFragment = DefaultTreeAdapterTypes.DocumentFragment;
type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type TextNode = DefaultTreeAdapterTypes.TextNode;

export interface NodeRecord {
  id: string;
  tag: string;
  text: string;
  rawText: string;
  outerHtml: string;
}

export interface OutlineItem {
  id: string;
  tag: string;
  parentId: string | null;
  textPreview: string;
}

export interface DiffSegment {
  type: 'equal' | 'add' | 'del';
  text: string;
}

export interface ModifiedNodeDiff {
  id: string;
  tag: string;
  beforeText: string;
  afterText: string;
  segments: DiffSegment[];
}

export interface RemovedNodeDiff {
  id: string;
  tag: string;
  parentId: string | null;
  afterSiblingId: string | null;
  beforeSiblingId: string | null;
  text: string;
  outerHtml: string;
}

export interface TransitionDiff {
  direction: 'edit' | 'undo' | 'redo';
  addedIds: string[];
  removedNodes: RemovedNodeDiff[];
  modifiedNodes: ModifiedNodeDiff[];
  focusNodeId: string | null;
  summary: string;
}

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

export interface GenerationMeta {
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

export interface EvolutionChainState {
  activeId: string;
  generations: GenerationMeta[];
}

export interface PersistedDocState {
  docVersion: number;
  generationId?: string;
  generation?: number;
  parentId?: string | null;
  title: string;
  sourceFile: string | null;
  driveFileId?: string | null;
  driveFileName?: string | null;
  topology?: DocumentTopology | null;
  updatedAt: number;
  bodyHtml: string;
  outline: OutlineItem[];
  nodesById: Record<string, NodeRecord>;
  canUndo: boolean;
  canRedo: boolean;
  historyIndex: number;
  historyTotal: number;
  lastDiff?: TransitionDiff | null;
}

interface DocSnapshot {
  title: string;
  sourceFile: string | null;
  bodyHtml: string;
}

interface PersistedHistory {
  undoStack: DocSnapshot[];
  redoStack: DocSnapshot[];
}

export interface MutationResult {
  state: PersistedDocState;
  affectedIds: string[];
  diff: TransitionDiff | null;
  summary: string;
}

export const MAX_HISTORY = 100;

const BLOCKED_TAGS = new Set([
  'script',
  'noscript',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'style',
  'template',
]);

const ALLOWED_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'blockquote', 'pre', 'code', 'kbd', 'samp',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'figure', 'figcaption', 'hr', 'br', 'details', 'summary',
  'strong', 'em', 'b', 'i', 'u', 's', 'mark', 'small', 'sub', 'sup', 'span', 'del', 'ins', 'abbr', 'time',
  'a', 'img',
]);

const PRIMARY_ADDRESSABLE_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'figure', 'hr', 'details',
]);

const CONTAINER_FALLBACK_TAGS = new Set(['div', 'section', 'article', 'aside']);

const ALLOWED_ATTRS = new Set([
  'id', 'class', 'title', 'lang', 'dir', 'role', 'open',
  'href', 'src', 'alt', 'colspan', 'rowspan', 'scope', 'start', 'type',
  'data-node-id', 'data-block',
]);

export const DEMO_TITLE = 'Antigravity Live HTML Canvas — Interaktiver Entwurf';

export const DEMO_BODY_HTML = `<h1>Willkommen im Live HTML Canvas</h1>
<p>Dieses Dokument dient als interaktive Spielwiese für die Sprach- und Textbearbeitung direkt neben deiner Antigravity-Konversation. Du kannst scrollen, mit der Maus auf Absätze zeigen oder einzelne Blöcke anklicken und markieren.</p>

<h2>1. Warum ID-Pointer statt Grafik-Snapshots?</h2>
<p>Klassische Screen-Sharing-Ansätze schicken bei jeder Frage große Bilddaten an das Modell. Das kostet wertvolle Bandbreite, verbraucht viele Tokens und erhöht die Wartezeit spürbar.</p>
<p>Mit unserem ID-Pointer-Verfahren kennt der lokale Server den vollständigen HTML-Baum bereits. Dein Browser meldet lediglich winzige Knoten-IDs für deinen sichtbaren Ausschnitt, den aktuellen Mauszeiger und markierte Textspannen.</p>
<blockquote>Weniger Daten auf der Leitung bedeutet schnelleres Feedback bei minimalem Token-Budget.</blockquote>

<h2>2. Typische Sprachbefehle zum Ausprobieren</h2>
<p>Probiere im Voice Mode oder im Chat direkt eines der folgenden Muster aus, während du auf einen Absatz zeigst oder ihn markierst:</p>
<ul>
  <li>Klicke einen Absatz an und sage: „Bitte überarbeite diesen Absatz kürzer und prägnanter.“</li>
  <li>Fahre mit dem Mauszeiger über einen Block und sage: „Füge direkt darunter einen kurzen Hinweis ein.“</li>
  <li>Scrolle an eine beliebige Stelle und frage: „Worum geht es in dem Abschnitt, den ich gerade sehe?“</li>
</ul>

<h2>3. Sicherheit und Rückgängig-Funktion</h2>
<p>Jede Änderung am Dokument wird serverseitig bereinigt und atomar in einer lokalen Revisionshistorie gespeichert. Falls dir eine Umformulierung nicht gefällt, genügt ein einfaches „Mach das rückgängig“ oder ein Klick auf Undo in der Werkzeugleiste.</p>
<p>Sobald du bereit bist, kannst du jederzeit eine eigene lokale HTML-Datei aus deinem Workspace laden, per Stimme überarbeiten und die aktualisierte Fassung sauber wieder zurückspeichern.</p>`;

function isElement(node: ChildNode): node is Element {
  return 'tagName' in node;
}

function isTextNode(node: ChildNode): node is TextNode {
  return node.nodeName === '#text';
}

function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name.toLowerCase() === name.toLowerCase())?.value;
}

function setAttr(el: Element, name: string, value: string): void {
  const existing = el.attrs.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    existing.value = value;
  } else {
    el.attrs.push({ name, value });
  }
}

function removeAttr(el: Element, name: string): void {
  el.attrs = el.attrs.filter((a) => a.name.toLowerCase() !== name.toLowerCase());
}

function isSafeUrl(raw: string, allowDataImage: boolean): boolean {
  const trimmed = raw.trim().replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!trimmed) return true;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('mailto:')) {
    return true;
  }
  if (allowDataImage && trimmed.startsWith('data:image/')) {
    return !trimmed.startsWith('data:image/svg+xml');
  }
  return !/^[a-z0-9+.-]+:/i.test(trimmed);
}

function sanitizeNodeList(nodes: ChildNode[]): ChildNode[] {
  const result: ChildNode[] = [];
  for (const node of nodes) {
    if (isTextNode(node) || node.nodeName === '#comment') {
      if (isTextNode(node)) {
        result.push(node);
      }
      continue;
    }
    if (!isElement(node)) {
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (BLOCKED_TAGS.has(tag)) {
      continue;
    }

    node.childNodes = sanitizeNodeList(node.childNodes);

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap unknown elements safely while preserving their sanitized text/children.
      result.push(...node.childNodes);
      continue;
    }

    node.attrs = node.attrs.filter((attr) => {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) return false;
      if (name === 'href' || name === 'src') {
        return isSafeUrl(attr.value, tag === 'img' && name === 'src');
      }
      if (name.startsWith('aria-') || name.startsWith('data-')) {
        return true;
      }
      return ALLOWED_ATTRS.has(name);
    });

    if (tag === 'a') {
      setAttr(node, 'rel', 'noopener noreferrer');
    }

    result.push(node);
  }
  return result;
}

function extractRawText(node: ChildNode | Element): string {
  if ('value' in node && typeof node.value === 'string') {
    return node.value;
  }
  if (!('childNodes' in node) || !Array.isArray(node.childNodes)) {
    return '';
  }
  return node.childNodes.map((child) => extractRawText(child)).join('');
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function hasAddressableDescendant(el: Element): boolean {
  for (const child of el.childNodes) {
    if (!isElement(child)) continue;
    const tag = child.tagName.toLowerCase();
    if (PRIMARY_ADDRESSABLE_TAGS.has(tag)) return true;
    if (hasAddressableDescendant(child)) return true;
  }
  return false;
}

function hasDirectNonWhitespaceText(el: Element): boolean {
  return el.childNodes.some((c) => isTextNode(c) && c.value.trim().length > 0);
}

function isAddressableElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (PRIMARY_ADDRESSABLE_TAGS.has(tag)) {
    return true;
  }
  if (CONTAINER_FALLBACK_TAGS.has(tag)) {
    return !hasAddressableDescendant(el) && (hasDirectNonWhitespaceText(el) || getAttr(el, 'data-block') === 'true');
  }
  return false;
}

function findElementByTag(node: ParentNode, tagName: string): Element | null {
  for (const child of node.childNodes) {
    if (isElement(child)) {
      if (child.tagName.toLowerCase() === tagName) return child;
      const nested = findElementByTag(child, tagName);
      if (nested) return nested;
    }
  }
  return null;
}

function extractCountersFromBody(fragment: DocumentFragment): Map<string, number> {
  const counters = new Map<string, number>();
  const walk = (parent: ParentNode) => {
    for (const child of parent.childNodes) {
      if (!isElement(child)) continue;
      const id = getAttr(child, 'data-node-id');
      if (id) {
        const match = /^([a-z0-9]+)-(\d+)$/i.exec(id);
        if (match) {
          const prefix = match[1].toLowerCase();
          const num = Number.parseInt(match[2], 10);
          counters.set(prefix, Math.max(counters.get(prefix) ?? 0, num));
        }
      }
      walk(child);
    }
  };
  walk(fragment);
  return counters;
}

function assignNodeIds(fragment: DocumentFragment, seedCounters?: Map<string, number>): void {
  const usedIds = new Set<string>();
  const counters = new Map<string, number>(seedCounters ?? []);

  // First pass: keep valid unique existing IDs and track highest counter per tag.
  const collectExisting = (parent: ParentNode) => {
    for (const child of parent.childNodes) {
      if (!isElement(child)) continue;
      if (isAddressableElement(child)) {
        const existing = getAttr(child, 'data-node-id')?.trim();
        if (existing && /^[a-zA-Z0-9_-]{1,48}$/.test(existing) && !usedIds.has(existing)) {
          usedIds.add(existing);
          const match = /^([a-z0-9]+)-(\d+)$/i.exec(existing);
          if (match) {
            const prefix = match[1].toLowerCase();
            const num = Number.parseInt(match[2], 10);
            counters.set(prefix, Math.max(counters.get(prefix) ?? 0, num));
          }
        } else {
          removeAttr(child, 'data-node-id');
        }
      } else {
        removeAttr(child, 'data-node-id');
      }
      collectExisting(child);
    }
  };
  collectExisting(fragment);

  const allocateId = (tag: string): string => {
    let next = (counters.get(tag) ?? 0) + 1;
    while (usedIds.has(`${tag}-${next}`)) {
      next += 1;
    }
    counters.set(tag, next);
    const id = `${tag}-${next}`;
    usedIds.add(id);
    return id;
  };

  // Second pass: assign IDs to any addressable elements lacking one.
  const assignMissing = (parent: ParentNode) => {
    for (const child of parent.childNodes) {
      if (!isElement(child)) continue;
      if (isAddressableElement(child)) {
        const current = getAttr(child, 'data-node-id');
        if (!current) {
          setAttr(child, 'data-node-id', allocateId(child.tagName.toLowerCase()));
        }
      }
      assignMissing(child);
    }
  };
  assignMissing(fragment);
}

function buildIndex(fragment: DocumentFragment): {
  outline: OutlineItem[];
  nodesById: Record<string, NodeRecord>;
} {
  const outline: OutlineItem[] = [];
  const nodesById: Record<string, NodeRecord> = {};

  const walk = (parent: ParentNode, currentParentId: string | null) => {
    for (const child of parent.childNodes) {
      if (!isElement(child)) continue;
      const id = getAttr(child, 'data-node-id');
      if (id) {
        const tag = child.tagName.toLowerCase();
        const rawText = extractRawText(child);
        const text = collapseWhitespace(rawText);
        const outerHtml = serializeOuter(child);
        const preview = text.length > 140 ? `${text.slice(0, 137)}...` : text;
        outline.push({ id, tag, parentId: currentParentId, textPreview: preview });
        nodesById[id] = { id, tag, text, rawText, outerHtml };
        walk(child, id);
      } else {
        walk(child, currentParentId);
      }
    }
  };

  walk(fragment, null);
  return { outline, nodesById };
}

function coalesceSegments(raw: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const seg of raw) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.type === seg.type) {
      prev.text += seg.text;
    } else {
      out.push({ type: seg.type, text: seg.text });
    }
  }
  return out;
}

export function computeWordDiff(beforeText: string, afterText: string): DiffSegment[] {
  if (beforeText === afterText) {
    return beforeText ? [{ type: 'equal', text: beforeText }] : [];
  }
  const a = beforeText.match(/\s+|\S+/g) ?? [];
  const b = afterText.match(/\s+|\S+/g) ?? [];

  if (a.length === 0) return [{ type: 'add', text: afterText }];
  if (b.length === 0) return [{ type: 'del', text: beforeText }];

  // Trim common prefix and suffix first for speed and clean boundaries.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const segments: DiffSegment[] = [];

  if (prefix > 0) {
    segments.push({ type: 'equal', text: a.slice(0, prefix).join('') });
  }

  const m = midA.length;
  const n = midB.length;

  if (m === 0 && n === 0) {
    // Identical after trimming
  } else if (m === 0) {
    segments.push({ type: 'add', text: midB.join('') });
  } else if (n === 0) {
    segments.push({ type: 'del', text: midA.join('') });
  } else if (m * n <= 250_000) {
    const stride = n + 1;
    const dp = new Int32Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        segments.push({ type: 'equal', text: midA[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        segments.push({ type: 'del', text: midA[i] });
        i += 1;
      } else {
        segments.push({ type: 'add', text: midB[j] });
        j += 1;
      }
    }
    while (i < m) {
      segments.push({ type: 'del', text: midA[i] });
      i += 1;
    }
    while (j < n) {
      segments.push({ type: 'add', text: midB[j] });
      j += 1;
    }
  } else {
    segments.push({ type: 'del', text: midA.join('') });
    segments.push({ type: 'add', text: midB.join('') });
  }

  if (suffix > 0) {
    segments.push({ type: 'equal', text: a.slice(a.length - suffix).join('') });
  }

  return coalesceSegments(segments);
}

function computeTransitionDiff(
  fromState: PersistedDocState,
  toState: PersistedDocState,
  direction: 'edit' | 'undo' | 'redo',
  summary: string,
): TransitionDiff {
  const rawAddedSet = new Set<string>();
  for (const item of toState.outline) {
    if (!fromState.nodesById[item.id]) {
      rawAddedSet.add(item.id);
    }
  }
  const addedIds = toState.outline
    .filter((item) => rawAddedSet.has(item.id) && (!item.parentId || !rawAddedSet.has(item.parentId)))
    .map((item) => item.id);

  const rawRemovedSet = new Set<string>();
  for (const item of fromState.outline) {
    if (!toState.nodesById[item.id]) {
      rawRemovedSet.add(item.id);
    }
  }

  const removedNodes: RemovedNodeDiff[] = [];
  for (let idx = 0; idx < fromState.outline.length; idx += 1) {
    const item = fromState.outline[idx];
    if (!rawRemovedSet.has(item.id)) continue;
    if (item.parentId && rawRemovedSet.has(item.parentId)) continue;

    let afterSiblingId: string | null = null;
    for (let k = idx - 1; k >= 0; k -= 1) {
      const cand = fromState.outline[k];
      if (cand.parentId === item.parentId && toState.nodesById[cand.id]) {
        afterSiblingId = cand.id;
        break;
      }
    }

    let beforeSiblingId: string | null = null;
    for (let k = idx + 1; k < fromState.outline.length; k += 1) {
      const cand = fromState.outline[k];
      if (cand.parentId === item.parentId && toState.nodesById[cand.id]) {
        beforeSiblingId = cand.id;
        break;
      }
    }

    const rec = fromState.nodesById[item.id];
    removedNodes.push({
      id: item.id,
      tag: item.tag,
      parentId: item.parentId && toState.nodesById[item.parentId] ? item.parentId : null,
      afterSiblingId,
      beforeSiblingId,
      text: rec.text,
      outerHtml: rec.outerHtml,
    });
  }

  // Skip container nodes (e.g. ul/ol) if a direct/nested descendant also changed in both states.
  const changedChildParents = new Set<string>();
  const modifiedCandidates: OutlineItem[] = [];
  for (const item of toState.outline) {
    const prev = fromState.nodesById[item.id];
    const next = toState.nodesById[item.id];
    if (!prev || !next) continue;
    if (prev.outerHtml !== next.outerHtml) {
      modifiedCandidates.push(item);
      if (item.parentId) {
        changedChildParents.add(item.parentId);
      }
    }
  }
  for (const addedId of rawAddedSet) {
    const item = toState.outline.find((o) => o.id === addedId);
    if (item?.parentId) changedChildParents.add(item.parentId);
  }
  for (const remId of rawRemovedSet) {
    const item = fromState.outline.find((o) => o.id === remId);
    if (item?.parentId) changedChildParents.add(item.parentId);
  }

  const modifiedNodes: ModifiedNodeDiff[] = [];
  for (const item of modifiedCandidates) {
    if (changedChildParents.has(item.id) && (item.tag === 'ul' || item.tag === 'ol')) {
      continue;
    }
    const prev = fromState.nodesById[item.id];
    const next = toState.nodesById[item.id];
    if (prev.text === next.text && prev.outerHtml === next.outerHtml) continue;
    modifiedNodes.push({
      id: item.id,
      tag: item.tag,
      beforeText: prev.text,
      afterText: next.text,
      segments: computeWordDiff(prev.text, next.text),
    });
  }

  const focusNodeId =
    modifiedNodes[0]?.id ??
    addedIds[0] ??
    (removedNodes[0] ? `__ghost__${removedNodes[0].id}` : null);

  return {
    direction,
    addedIds,
    removedNodes,
    modifiedNodes,
    focusNodeId,
    summary,
  };
}

function findNodeLocation(
  parent: ParentNode,
  targetId: string,
): { parent: ParentNode; index: number; element: Element } | null {
  for (let i = 0; i < parent.childNodes.length; i += 1) {
    const child = parent.childNodes[i];
    if (!isElement(child)) continue;
    if (getAttr(child, 'data-node-id') === targetId) {
      return { parent, index: i, element: child };
    }
    const nested = findNodeLocation(child, targetId);
    if (nested) return nested;
  }
  return null;
}

function collectTopLevelIds(nodes: ChildNode[]): string[] {
  const ids: string[] = [];
  const collect = (node: ChildNode) => {
    if (!isElement(node)) return;
    const id = getAttr(node, 'data-node-id');
    if (id) {
      ids.push(id);
      return;
    }
    for (const child of node.childNodes) {
      collect(child);
    }
  };
  for (const node of nodes) {
    collect(node);
  }
  return ids;
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function stripNodeIds(fragment: DocumentFragment): void {
  const walk = (parent: ParentNode) => {
    for (const child of parent.childNodes) {
      if (!isElement(child)) continue;
      removeAttr(child, 'data-node-id');
      walk(child);
    }
  };
  walk(fragment);
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export class DomStore {
  private readonly statePath: string;
  private readonly historyPath: string;
  private readonly chainPath: string;
  private readonly generationsDir: string;
  private state: PersistedDocState;
  private history: PersistedHistory;
  private chain: EvolutionChainState;
  private lastStateMtimeMs = 0;

  constructor(private readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.statePath = path.join(dataDir, 'state.json');
    this.historyPath = path.join(dataDir, 'history.json');
    this.chainPath = path.join(dataDir, 'chain.json');
    this.generationsDir = path.join(dataDir, 'generations');

    const loaded = this.tryLoadFromDisk();
    if (loaded) {
      this.state = loaded.state;
      this.history = loaded.history;
      this.lastStateMtimeMs = loaded.mtimeMs;
      this.chain = this.tryLoadChainFromDisk() ?? this.initDefaultChain();
      this.applyActiveChainMetaToState();
      if (!fs.existsSync(this.chainPath)) {
        this.persistGenerationSnapshot(this.chain.activeId, this.state, this.history);
        writeJsonAtomic(this.chainPath, this.chain);
      }
    } else {
      this.history = { undoStack: [], redoStack: [] };
      this.state = this.buildNormalizedState(DEMO_BODY_HTML, DEMO_TITLE, null, 1);
      this.chain = this.initDefaultChain();
      this.applyActiveChainMetaToState();
      this.persist(null);
    }
  }

  private initDefaultChain(): EvolutionChainState {
    const now = Date.now();
    return {
      activeId: 'gen-1',
      generations: [
        {
          id: 'gen-1',
          generation: 1,
          parentId: null,
          title: this.state.title,
          createdAt: now,
          updatedAt: now,
          docVersion: this.state.docVersion,
          blockCount: this.state.outline.length,
        },
      ],
    };
  }

  private tryLoadChainFromDisk(): EvolutionChainState | null {
    try {
      if (!fs.existsSync(this.chainPath)) return null;
      const raw = JSON.parse(fs.readFileSync(this.chainPath, 'utf8')) as Partial<EvolutionChainState>;
      if (!raw || typeof raw.activeId !== 'string' || !Array.isArray(raw.generations) || raw.generations.length === 0) {
        return null;
      }
      const valid = raw.generations.filter(
        (g): g is GenerationMeta =>
          Boolean(g) &&
          typeof g.id === 'string' &&
          typeof g.generation === 'number' &&
          typeof g.title === 'string',
      );
      if (valid.length === 0) return null;
      const activeExists = valid.some((g) => g.id === raw.activeId);
      return {
        activeId: activeExists ? raw.activeId : valid[valid.length - 1].id,
        generations: valid,
      };
    } catch {
      return null;
    }
  }

  private generationPaths(genId: string): { statePath: string; historyPath: string } {
    const safeId = genId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(this.generationsDir, safeId);
    return {
      statePath: path.join(dir, 'state.json'),
      historyPath: path.join(dir, 'history.json'),
    };
  }

  private persistGenerationSnapshot(
    genId: string,
    state: PersistedDocState,
    history: PersistedHistory,
  ): void {
    const paths = this.generationPaths(genId);
    writeJsonAtomic(paths.statePath, state);
    writeJsonAtomic(paths.historyPath, history);
  }

  private loadGenerationSnapshot(
    genId: string,
  ): { state: PersistedDocState; history: PersistedHistory } | null {
    try {
      const paths = this.generationPaths(genId);
      if (!fs.existsSync(paths.statePath)) return null;
      const rawState = JSON.parse(fs.readFileSync(paths.statePath, 'utf8')) as PersistedDocState;
      if (!rawState || typeof rawState.bodyHtml !== 'string') return null;
      let history: PersistedHistory = { undoStack: [], redoStack: [] };
      if (fs.existsSync(paths.historyPath)) {
        const parsedHistory = JSON.parse(fs.readFileSync(paths.historyPath, 'utf8')) as PersistedHistory;
        if (Array.isArray(parsedHistory.undoStack) && Array.isArray(parsedHistory.redoStack)) {
          history = parsedHistory;
        }
      }
      const normalized = this.buildNormalizedState(
        rawState.bodyHtml,
        rawState.title || DEMO_TITLE,
        rawState.sourceFile ?? null,
        typeof rawState.docVersion === 'number' ? rawState.docVersion : 1,
        history,
        rawState.lastDiff ?? null,
      );
      const meta = this.chain.generations.find((g) => g.id === genId);
      normalized.generationId = genId;
      normalized.generation = meta?.generation ?? rawState.generation ?? 1;
      normalized.parentId = meta ? meta.parentId : (rawState.parentId ?? null);
      normalized.driveFileId = rawState.driveFileId ?? null;
      normalized.driveFileName = rawState.driveFileName ?? null;
      normalized.topology = rawState.topology ?? null;
      return { state: normalized, history };
    } catch {
      return null;
    }
  }

  private applyActiveChainMetaToState(): void {
    const activeMeta = this.chain.generations.find((g) => g.id === this.chain.activeId);
    if (!activeMeta) return;
    this.state.generationId = activeMeta.id;
    this.state.generation = activeMeta.generation;
    this.state.parentId = activeMeta.parentId;
  }

  private nextMonotonicDocVersion(): number {
    let maxVer = this.state.docVersion;
    for (const g of this.chain.generations) {
      if (g.docVersion > maxVer) maxVer = g.docVersion;
    }
    return maxVer + 1;
  }

  private tryLoadFromDisk(): { state: PersistedDocState; history: PersistedHistory; mtimeMs: number } | null {
    try {
      if (!fs.existsSync(this.statePath)) return null;
      const stat = fs.statSync(this.statePath);
      const rawState = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as PersistedDocState;
      if (!rawState || typeof rawState.bodyHtml !== 'string' || typeof rawState.docVersion !== 'number') {
        return null;
      }
      let history: PersistedHistory = { undoStack: [], redoStack: [] };
      if (fs.existsSync(this.historyPath)) {
        const parsedHistory = JSON.parse(fs.readFileSync(this.historyPath, 'utf8')) as PersistedHistory;
        if (Array.isArray(parsedHistory.undoStack) && Array.isArray(parsedHistory.redoStack)) {
          history = parsedHistory;
        }
      }
      // Rebuild index defensively in case state.json was edited manually.
      const normalized = this.buildNormalizedState(
        rawState.bodyHtml,
        rawState.title || DEMO_TITLE,
        rawState.sourceFile ?? null,
        rawState.docVersion,
        history,
        rawState.lastDiff ?? null,
      );
      normalized.driveFileId = rawState.driveFileId ?? null;
      normalized.driveFileName = rawState.driveFileName ?? null;
      normalized.topology = rawState.topology ?? null;
      return { state: normalized, history, mtimeMs: stat.mtimeMs };
    } catch {
      return null;
    }
  }

  private syncFromDiskIfChanged(): void {
    try {
      if (!fs.existsSync(this.statePath)) return;
      const stat = fs.statSync(this.statePath);
      if (stat.mtimeMs !== this.lastStateMtimeMs) {
        const reloaded = this.tryLoadFromDisk();
        if (reloaded) {
          this.state = reloaded.state;
          this.history = reloaded.history;
          this.lastStateMtimeMs = reloaded.mtimeMs;
          const loadedChain = this.tryLoadChainFromDisk();
          if (loadedChain) {
            this.chain = loadedChain;
          }
          this.applyActiveChainMetaToState();
        }
      }
    } catch {
      // Keep current in-memory state on transient stat error.
    }
  }

  private buildNormalizedState(
    rawHtml: string,
    title: string,
    sourceFile: string | null,
    docVersion: number,
    history: PersistedHistory = this.history,
    lastDiff: TransitionDiff | null = null,
  ): PersistedDocState {
    const fragment = parseFragment(rawHtml);
    fragment.childNodes = sanitizeNodeList(fragment.childNodes);
    assignNodeIds(fragment);
    const bodyHtml = serialize(fragment);
    const { outline, nodesById } = buildIndex(fragment);

    return {
      docVersion,
      title,
      sourceFile,
      topology: this.state?.topology ?? null,
      updatedAt: Date.now(),
      bodyHtml,
      outline,
      nodesById,
      canUndo: history.undoStack.length > 0,
      canRedo: history.redoStack.length > 0,
      historyIndex: history.undoStack.length,
      historyTotal: history.undoStack.length + history.redoStack.length,
      lastDiff,
    };
  }

  private pushUndoSnapshot(): void {
    this.history.undoStack.push({
      title: this.state.title,
      sourceFile: this.state.sourceFile,
      bodyHtml: this.state.bodyHtml,
    });
    if (this.history.undoStack.length > MAX_HISTORY) {
      this.history.undoStack.shift();
    }
    this.history.redoStack = [];
  }

  private persist(lastDiff: TransitionDiff | null = null): void {
    this.state.canUndo = this.history.undoStack.length > 0;
    this.state.canRedo = this.history.redoStack.length > 0;
    this.state.historyIndex = this.history.undoStack.length;
    this.state.historyTotal = this.history.undoStack.length + this.history.redoStack.length;
    this.state.lastDiff = lastDiff;
    this.applyActiveChainMetaToState();

    const activeMeta = this.chain.generations.find((g) => g.id === this.chain.activeId);
    if (activeMeta) {
      activeMeta.title = this.state.title;
      activeMeta.updatedAt = this.state.updatedAt;
      activeMeta.docVersion = this.state.docVersion;
      activeMeta.blockCount = this.state.outline.length;
    }

    writeJsonAtomic(this.statePath, this.state);
    writeJsonAtomic(this.historyPath, this.history);
    this.persistGenerationSnapshot(this.chain.activeId, this.state, this.history);
    writeJsonAtomic(this.chainPath, this.chain);
    try {
      this.lastStateMtimeMs = fs.statSync(this.statePath).mtimeMs;
    } catch {
      // ignore
    }
  }

  getChain(): EvolutionChainState {
    this.syncFromDiskIfChanged();
    return {
      activeId: this.chain.activeId,
      generations: this.chain.generations.map((g) => ({ ...g })),
    };
  }

  getGenerationState(genId: string): PersistedDocState | null {
    this.syncFromDiskIfChanged();
    if (genId === this.chain.activeId) {
      return this.state;
    }
    return this.loadGenerationSnapshot(genId)?.state ?? null;
  }

  getPredecessorState(forGenId?: string): PersistedDocState | null {
    this.syncFromDiskIfChanged();
    const targetId = forGenId ?? this.chain.activeId;
    const meta = this.chain.generations.find((g) => g.id === targetId);
    if (!meta?.parentId) return null;
    return this.getGenerationState(meta.parentId);
  }

  rebirthDocument(options?: {
    title?: string;
    goal?: string;
    initialHtml?: string;
  }): MutationResult {
    this.syncFromDiskIfChanged();
    // Ensure current active generation is persisted cleanly before creating its successor.
    this.persistGenerationSnapshot(this.chain.activeId, this.state, this.history);

    const parentMeta = this.chain.generations.find((g) => g.id === this.chain.activeId);
    const parentId = parentMeta?.id ?? this.chain.activeId;
    const parentGen = parentMeta?.generation ?? 1;
    const parentTitle = this.state.title;

    const maxGen = this.chain.generations.reduce((acc, g) => Math.max(acc, g.generation), 0);
    const nextGen = maxGen + 1;
    let nextId = `gen-${nextGen}`;
    let suffix = 1;
    while (this.chain.generations.some((g) => g.id === nextId)) {
      suffix += 1;
      nextId = `gen-${nextGen}-${suffix}`;
    }

    const baseTitle = parentTitle.replace(/\s*—\s*Gen\s*\d+(?:\s*\(Rebirth\))?$/i, '').trim() || parentTitle;
    const nextTitle = options?.title?.trim() || `${baseTitle} — Gen ${nextGen}`;
    const goalText = options?.goal?.trim();

    const starterHtml =
      options?.initialHtml?.trim() ||
      `<h1>${escapeHtmlText(nextTitle)}</h1>
<p><strong>Rebirth von Grund auf</strong> — im Dialog mit <em>Gen ${parentGen} („${escapeHtmlText(parentTitle)}“)</em>. Keine blinde Kopie: Wir kristallisieren das Konzept neu rund um deine eigenen Kernerkenntnisse.</p>
<hr class="topic-divider">
<section class="topic-module topic-indigo">
<div class="topic-kicker">Gen ${nextGen} · Kernerkenntnisse</div>
<h2>1. Was ist der wahre Kern?</h2>
<p>${goalText ? escapeHtmlText(goalText) : `Starte den Frage-Antwort-Dialog mit Gemini Live: Welche 2–3 zentralen Erkenntnisse aus Gen ${parentGen} willst du als Fundament für Gen ${nextGen} setzen?`}</p>
</section>
<hr class="topic-divider">
<section class="topic-module topic-emerald">
<div class="topic-kicker">Gen ${nextGen} · Neuaufbau im Dialog</div>
<h2>2. Bewusste Neuausrichtung</h2>
<ul>
<li><strong>Übernehmen:</strong> Welche geprüften Zahlen, Fakten oder Bausteine aus Gen ${parentGen} entlehnen wir gezielt?</li>
<li><strong>Weglassen / Vereinfachen:</strong> Was war in Gen ${parentGen} zu komplex oder unnötig?</li>
<li><strong>Schärfen:</strong> Welche konkrete Entscheidung oder Frage soll Gen ${nextGen} klarer beantworten?</li>
</ul>
</section>`;

    const nextDocVersion = this.nextMonotonicDocVersion();
    const now = Date.now();
    this.history = { undoStack: [], redoStack: [] };
    this.state = this.buildNormalizedState(starterHtml, nextTitle, null, nextDocVersion, this.history, null);
    this.state.generationId = nextId;
    this.state.generation = nextGen;
    this.state.parentId = parentId;
    this.state.topology = {
      rebirthPhase: 'crystallize',
      updatedAt: now,
      summary: goalText || undefined,
      statements: [],
      edges: [],
    };

    this.chain.generations.push({
      id: nextId,
      generation: nextGen,
      parentId,
      title: this.state.title,
      createdAt: now,
      updatedAt: now,
      docVersion: nextDocVersion,
      blockCount: this.state.outline.length,
      rebirthGoal: goalText,
    });
    this.chain.activeId = nextId;

    const summary = `Rebirth initiiert: Gen ${nextGen} („${this.state.title}“) neu von Grund auf erstellt (Vorgänger: Gen ${parentGen}, Revision ${nextDocVersion}).`;
    this.persist(null);

    return {
      state: this.state,
      affectedIds: this.state.outline.slice(0, 3).map((item) => item.id),
      diff: null,
      summary,
    };
  }

  switchGeneration(target: string | number): MutationResult {
    this.syncFromDiskIfChanged();
    const targetMeta =
      typeof target === 'number'
        ? this.chain.generations.find((g) => g.generation === target)
        : this.chain.generations.find((g) => g.id === target || `gen-${g.generation}` === target);

    if (!targetMeta) {
      throw new Error(`Dokument-Generation „${String(target)}“ wurde in der Kette nicht gefunden.`);
    }

    if (targetMeta.id === this.chain.activeId) {
      return {
        state: this.state,
        affectedIds: [],
        diff: null,
        summary: `Gen ${targetMeta.generation} („${this.state.title}“) ist bereits aktiv.`,
      };
    }

    // Save current generation before switching.
    this.persistGenerationSnapshot(this.chain.activeId, this.state, this.history);

    const loaded = this.loadGenerationSnapshot(targetMeta.id);
    if (!loaded) {
      throw new Error(`Gespeicherter Stand für Gen ${targetMeta.generation} (${targetMeta.id}) nicht gefunden.`);
    }

    const nextDocVersion = this.nextMonotonicDocVersion();
    this.history = loaded.history;
    this.state = {
      ...loaded.state,
      docVersion: nextDocVersion,
      updatedAt: Date.now(),
    };
    this.chain.activeId = targetMeta.id;
    const summary = `Gewechselt zu Gen ${targetMeta.generation} („${this.state.title}“, ${this.state.outline.length} Blöcke).`;
    this.persist(null);

    return {
      state: this.state,
      affectedIds: [],
      diff: null,
      summary,
    };
  }

  readFromState(
    targetState: PersistedDocState,
    opts: {
      mode: 'outline' | 'node' | 'nodes' | 'search';
      nodeId?: string;
      nodeIds?: string[];
      query?: string;
    },
  ): {
    docVersion: number;
    generationId?: string;
    generation?: number;
    title: string;
    sourceFile: string | null;
    outline?: OutlineItem[];
    nodes?: NodeRecord[];
    missingIds?: string[];
  } {
    if (opts.mode === 'outline') {
      return {
        docVersion: targetState.docVersion,
        generationId: targetState.generationId,
        generation: targetState.generation,
        title: targetState.title,
        sourceFile: targetState.sourceFile,
        outline: targetState.outline,
      };
    }

    if (opts.mode === 'node') {
      if (!opts.nodeId) {
        throw new Error('Für mode="node" ist nodeId erforderlich.');
      }
      const record = targetState.nodesById[opts.nodeId];
      return {
        docVersion: targetState.docVersion,
        generationId: targetState.generationId,
        generation: targetState.generation,
        title: targetState.title,
        sourceFile: targetState.sourceFile,
        nodes: record ? [record] : [],
        missingIds: record ? [] : [opts.nodeId],
      };
    }

    if (opts.mode === 'nodes') {
      const requested = opts.nodeIds ?? [];
      const found: NodeRecord[] = [];
      const missingIds: string[] = [];
      for (const id of requested) {
        const rec = targetState.nodesById[id];
        if (rec) found.push(rec);
        else missingIds.push(id);
      }
      return {
        docVersion: targetState.docVersion,
        generationId: targetState.generationId,
        generation: targetState.generation,
        title: targetState.title,
        sourceFile: targetState.sourceFile,
        nodes: found,
        missingIds,
      };
    }

    const q = (opts.query ?? '').trim().toLowerCase();
    if (!q) {
      throw new Error('Für mode="search" ist query erforderlich.');
    }
    const matches = Object.values(targetState.nodesById).filter((node) =>
      node.text.toLowerCase().includes(q),
    );
    return {
      docVersion: targetState.docVersion,
      generationId: targetState.generationId,
      generation: targetState.generation,
      title: targetState.title,
      sourceFile: targetState.sourceFile,
      nodes: matches.slice(0, 20),
    };
  }

  getState(): PersistedDocState {
    this.syncFromDiskIfChanged();
    return this.state;
  }

  open(): MutationResult {
    this.syncFromDiskIfChanged();
    return {
      state: this.state,
      affectedIds: [],
      diff: null,
      summary: `Live HTML Canvas geöffnet (Revision ${this.state.docVersion}, ${this.state.outline.length} Blöcke).`,
    };
  }

  loadHtml(inputHtml: string, title?: string, sourceFile?: string | null): MutationResult {
    this.syncFromDiskIfChanged();
    const trimmed = inputHtml.trim();
    if (!trimmed) {
      throw new Error('Das übergebene HTML ist leer.');
    }

    let extractedTitle = title?.trim() || '';
    let bodyContent = trimmed;

    if (/<html[\s>]|<body[\s>]|<!doctype/i.test(trimmed)) {
      const doc: Document = parse(trimmed);
      if (!extractedTitle) {
        const titleEl = findElementByTag(doc, 'title');
        if (titleEl) {
          extractedTitle = collapseWhitespace(extractRawText(titleEl));
        }
      }
      const bodyEl = findElementByTag(doc, 'body');
      if (bodyEl) {
        bodyContent = serialize(bodyEl);
      }
    }

    if (!extractedTitle) {
      extractedTitle = sourceFile ? path.basename(sourceFile) : 'HTML-Dokument';
    }

    const prevState = this.state;
    this.pushUndoSnapshot();
    this.state = this.buildNormalizedState(
      bodyContent,
      extractedTitle,
      sourceFile === undefined ? null : sourceFile,
      this.state.docVersion + 1,
    );
    const summary = `Dokument „${this.state.title}“ geladen (${this.state.outline.length} adressierbare Blöcke, Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);

    return {
      state: this.state,
      affectedIds: this.state.outline.slice(0, 3).map((item) => item.id),
      diff,
      summary,
    };
  }

  applyInlineEdit(rawBodyHtml: string, reason?: string): MutationResult {
    this.syncFromDiskIfChanged();
    const trimmed = rawBodyHtml.trim();
    if (!trimmed) {
      throw new Error('Der bearbeitete Dokumentinhalt darf nicht leer sein.');
    }

    const prevState = this.state;
    const candidate = this.buildNormalizedState(
      trimmed,
      prevState.title,
      prevState.sourceFile,
      prevState.docVersion + 1,
    );
    candidate.driveFileId = prevState.driveFileId ?? null;
    candidate.driveFileName = prevState.driveFileName ?? null;
    candidate.topology = prevState.topology ?? null;

    if (candidate.bodyHtml === prevState.bodyHtml) {
      return {
        state: prevState,
        affectedIds: [],
        diff: null,
        summary: 'Keine Textänderung erkannt.',
      };
    }

    this.pushUndoSnapshot();
    this.state = candidate;
    const summary =
      reason?.trim() ||
      `Direkt im Canvas bearbeitet (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    const affectedIds =
      diff.modifiedNodes.length > 0
        ? diff.modifiedNodes.map((m) => m.id)
        : diff.addedIds;
    this.persist(diff);

    return {
      state: this.state,
      affectedIds,
      diff,
      summary,
    };
  }

  loadFile(filePath: string): MutationResult {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Datei nicht gefunden: ${resolved}`);
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    if (isMarkdownFileName(resolved)) {
      const { html, title } = markdownToHtml(raw, resolved);
      // Leave sourceFile unset so subsequent HTML saves do not overwrite the source .md file.
      return this.loadHtml(html, title, null);
    }
    return this.loadHtml(raw, undefined, resolved);
  }

  exportHtml(existingShellHtml?: string): { html: string; suggestedFileName: string; docVersion: number } {
    this.syncFromDiskIfChanged();
    const fragment = parseFragment(this.state.bodyHtml);
    stripNodeIds(fragment);
    const cleanBody = serialize(fragment);
    const safeTitle = escapeHtmlText(this.state.title);
    let outputHtml = `<!DOCTYPE html>\n<html lang="de">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${safeTitle}</title>\n</head>\n<body>\n${cleanBody}\n</body>\n</html>\n`;

    if (existingShellHtml) {
      const bodyMatch = /(<body[^>]*>)[\s\S]*?(<\/body>)/i.exec(existingShellHtml);
      if (bodyMatch) {
        outputHtml = existingShellHtml.replace(
          bodyMatch[0],
          `${bodyMatch[1]}\n${cleanBody}\n${bodyMatch[2]}`,
        );
      }
    }

    let suggestedFileName = 'document.html';
    if (this.state.sourceFile) {
      suggestedFileName = path.basename(this.state.sourceFile);
    } else if (this.state.title) {
      const slug = this.state.title
        .toLowerCase()
        .replace(/[^a-z0-9äöüß._-]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
      if (slug) {
        suggestedFileName = slug.endsWith('.html') || slug.endsWith('.htm') ? slug : `${slug}.html`;
      }
    }

    return {
      html: outputHtml,
      suggestedFileName,
      docVersion: this.state.docVersion,
    };
  }

  setDriveMeta(driveFileId: string | null, driveFileName?: string | null): MutationResult {
    this.syncFromDiskIfChanged();
    this.state = {
      ...this.state,
      driveFileId: driveFileId ? driveFileId.trim() : null,
      driveFileName: driveFileName ? driveFileName.trim() : driveFileId ? this.state.driveFileName ?? null : null,
      updatedAt: Date.now(),
    };
    this.persist();
    const summary = this.state.driveFileId
      ? `Mit Google Drive verknüpft: ${this.state.driveFileName || this.state.driveFileId} (${this.state.driveFileId}).`
      : 'Google-Drive-Verknüpfung entfernt.';
    return {
      state: this.state,
      affectedIds: [],
      diff: null,
      summary,
    };
  }

  stageDriveExport(customFileName?: string): {
    stagedPath: string;
    suggestedFileName: string;
    bytesWritten: number;
    docVersion: number;
    driveFileId: string | null;
    driveFileName: string | null;
  } {
    const exported = this.exportHtml();
    const rawName = (customFileName?.trim() || this.state.driveFileName || exported.suggestedFileName).replace(/[\\/:*?"<>|]+/g, '-');
    const finalName = rawName.endsWith('.html') || rawName.endsWith('.htm') ? rawName : `${rawName}.html`;
    const stagingDir = path.join(this.dataDir, 'drive_export');
    fs.mkdirSync(stagingDir, { recursive: true });
    const stagedPath = path.join(stagingDir, finalName);
    fs.writeFileSync(stagedPath, exported.html, 'utf8');
    return {
      stagedPath,
      suggestedFileName: finalName,
      bytesWritten: Buffer.byteLength(exported.html, 'utf8'),
      docVersion: exported.docVersion,
      driveFileId: this.state.driveFileId ?? null,
      driveFileName: this.state.driveFileName ?? null,
    };
  }

  saveFile(targetPath?: string): { filePath: string; bytesWritten: number; docVersion: number } {
    const destination = targetPath ? path.resolve(targetPath) : this.state.sourceFile;
    if (!destination) {
      throw new Error('Kein Zielpfad angegeben und kein sourceFile geladen.');
    }

    const existing = fs.existsSync(destination) ? fs.readFileSync(destination, 'utf8') : undefined;
    const { html: outputHtml } = this.exportHtml(existing);

    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, outputHtml, 'utf8');

    if (this.state.sourceFile !== destination) {
      this.state = { ...this.state, sourceFile: destination, updatedAt: Date.now() };
      this.persist();
    }

    return {
      filePath: destination,
      bytesWritten: Buffer.byteLength(outputHtml, 'utf8'),
      docVersion: this.state.docVersion,
    };
  }

  replaceText(options: {
    query: string;
    replacement: string;
    matchCase?: boolean;
    wholeWord?: boolean;
    replaceAll?: boolean;
    occurrenceIndex?: number;
    reason?: string;
  }): { mutation: MutationResult; replacedCount: number } {
    this.syncFromDiskIfChanged();
    const query = options.query;
    if (!query) {
      throw new Error('Suchbegriff darf nicht leer sein.');
    }

    const matchCase = options.matchCase ?? false;
    const wholeWord = options.wholeWord ?? false;
    const replaceAll = options.replaceAll ?? true;
    const targetOccurrence = Math.max(0, options.occurrenceIndex ?? 0);
    const replacement = options.replacement ?? '';

    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, matchCase ? 'gu' : 'giu');
    const isWordChar = (ch: string | undefined): boolean => Boolean(ch && /[\p{L}\p{N}_]/u.test(ch));

    const fragment = parseFragment(this.state.bodyHtml);
    let globalMatchIdx = 0;
    let replacedCount = 0;
    const affectedIds: string[] = [];
    const affectedSet = new Set<string>();

    const walk = (node: ParentNode, currentBlockId: string | null): void => {
      for (const child of node.childNodes) {
        if (isTextNode(child)) {
          const text = child.value;
          if (!text) continue;
          regex.lastIndex = 0;
          let out = '';
          let lastPos = 0;
          let nodeChanged = false;
          let m: RegExpExecArray | null;

          while ((m = regex.exec(text)) !== null) {
            const start = m.index;
            const end = start + m[0].length;
            if (wholeWord) {
              const prevChar = start > 0 ? text[start - 1] : undefined;
              const nextChar = end < text.length ? text[end] : undefined;
              if (isWordChar(prevChar) || isWordChar(nextChar)) {
                continue;
              }
            }

            const shouldReplace = replaceAll || globalMatchIdx === targetOccurrence;
            globalMatchIdx += 1;

            if (shouldReplace) {
              out += text.slice(lastPos, start) + replacement;
              lastPos = end;
              replacedCount += 1;
              nodeChanged = true;
            }
          }

          if (nodeChanged) {
            out += text.slice(lastPos);
            child.value = out;
            if (currentBlockId && !affectedSet.has(currentBlockId)) {
              affectedSet.add(currentBlockId);
              affectedIds.push(currentBlockId);
            }
          }
        } else if (isElement(child)) {
          const nodeId = getAttr(child, 'data-node-id') || currentBlockId;
          walk(child, nodeId);
        }
      }
    };

    walk(fragment, null);

    if (replacedCount === 0) {
      return {
        mutation: {
          state: this.state,
          affectedIds: [],
          diff: null,
          summary: `Kein Treffer für „${query}“ gefunden.`,
        },
        replacedCount: 0,
      };
    }

    const prevState = this.state;
    this.pushUndoSnapshot();
    const serializedBody = serialize(fragment);
    this.state = this.buildNormalizedState(
      serializedBody,
      this.state.title,
      this.state.sourceFile,
      this.state.docVersion + 1,
    );

    const summary =
      options.reason?.trim() ||
      `„${query}“ ${replacedCount}× durch „${replacement}“ ersetzt (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);

    return {
      mutation: {
        state: this.state,
        affectedIds,
        diff,
        summary,
      },
      replacedCount,
    };
  }

  private parseSanitizedPatchFragment(rawHtml: string, fallbackTag: string, seedCounters: Map<string, number>, preserveId?: string): ChildNode[] {
    let trimmed = rawHtml.trim();
    if (!trimmed) {
      throw new Error('Das Patch-HTML darf nicht leer sein.');
    }

    const frag = parseFragment(trimmed);
    frag.childNodes = sanitizeNodeList(frag.childNodes);

    const hasElement = frag.childNodes.some((n) => isElement(n));
    if (!hasElement) {
      // Wrap plain text safely in the target tag (or <p> if target was non-text wrapper).
      const wrapperTag = PRIMARY_ADDRESSABLE_TAGS.has(fallbackTag) && fallbackTag !== 'hr' ? fallbackTag : 'p';
      const wrapped = parseFragment(`<${wrapperTag}>${escapeHtmlText(collapseWhitespace(trimmed))}</${wrapperTag}>`);
      frag.childNodes = sanitizeNodeList(wrapped.childNodes);
    }

    // Remove caller-supplied data-node-id attributes first so IDs stay server-controlled.
    stripNodeIds(frag);

    const elementChildren = frag.childNodes.filter((n): n is Element => isElement(n));
    if (
      preserveId &&
      elementChildren.length === 1 &&
      elementChildren[0].tagName.toLowerCase() === fallbackTag &&
      isAddressableElement(elementChildren[0])
    ) {
      setAttr(elementChildren[0], 'data-node-id', preserveId);
    }

    assignNodeIds(frag, seedCounters);
    return frag.childNodes;
  }

  replaceNode(nodeId: string, html: string, reason?: string): MutationResult {
    this.syncFromDiskIfChanged();
    const docFrag = parseFragment(this.state.bodyHtml);
    const location = findNodeLocation(docFrag, nodeId);
    if (!location) {
      throw new Error(`Knoten „${nodeId}“ wurde im Dokument nicht gefunden.`);
    }

    const prevState = this.state;
    const targetTag = location.element.tagName.toLowerCase();
    const counters = extractCountersFromBody(docFrag);
    const newNodes = this.parseSanitizedPatchFragment(html, targetTag, counters, nodeId);
    const affectedIds = collectTopLevelIds(newNodes);

    this.pushUndoSnapshot();
    location.parent.childNodes.splice(location.index, 1, ...newNodes);
    for (const inserted of newNodes) {
      if ('parentNode' in inserted) {
        (inserted as { parentNode: ParentNode | null }).parentNode = location.parent;
      }
    }

    assignNodeIds(docFrag, counters);
    const nextHtml = serialize(docFrag);
    this.state = this.buildNormalizedState(
      nextHtml,
      this.state.title,
      this.state.sourceFile,
      this.state.docVersion + 1,
    );
    this.persist();

    const idLabel = affectedIds.length > 0 ? affectedIds.join(', ') : nodeId;
    const summary = reason
      ? `${reason} (Knoten ${idLabel}, Revision ${this.state.docVersion}).`
      : `Knoten ${nodeId} aktualisiert → ${idLabel} (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds,
      diff,
      summary,
    };
  }

  batchReplace(patches: Array<{ nodeId: string; html: string }>, reason?: string): MutationResult {
    this.syncFromDiskIfChanged();
    if (patches.length === 0) {
      throw new Error('Mindestens ein Patch ist für batch_replace erforderlich.');
    }
    const prevState = this.state;
    const docFrag = parseFragment(this.state.bodyHtml);
    const counters = extractCountersFromBody(docFrag);
    const allAffected: string[] = [];

    this.pushUndoSnapshot();
    for (const patch of patches) {
      const location = findNodeLocation(docFrag, patch.nodeId);
      if (!location) {
        throw new Error(`Knoten „${patch.nodeId}“ wurde im Dokument nicht gefunden.`);
      }
      const targetTag = location.element.tagName.toLowerCase();
      const newNodes = this.parseSanitizedPatchFragment(patch.html, targetTag, counters, patch.nodeId);
      allAffected.push(...collectTopLevelIds(newNodes));
      location.parent.childNodes.splice(location.index, 1, ...newNodes);
      for (const inserted of newNodes) {
        if ('parentNode' in inserted) {
          (inserted as { parentNode: ParentNode | null }).parentNode = location.parent;
        }
      }
    }

    assignNodeIds(docFrag, counters);
    const nextHtml = serialize(docFrag);
    this.state = this.buildNormalizedState(
      nextHtml,
      this.state.title,
      this.state.sourceFile,
      this.state.docVersion + 1,
    );

    const idLabel = allAffected.join(', ');
    const summary = reason
      ? `${reason} (${idLabel}, Revision ${this.state.docVersion}).`
      : `${patches.length} Knoten aktualisiert (${idLabel}, Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds: allAffected,
      diff,
      summary,
    };
  }

  insertRelative(nodeId: string, position: 'before' | 'after', html: string, reason?: string): MutationResult {
    this.syncFromDiskIfChanged();
    const docFrag = parseFragment(this.state.bodyHtml);
    const location = findNodeLocation(docFrag, nodeId);
    if (!location) {
      throw new Error(`Anker-Knoten „${nodeId}“ wurde im Dokument nicht gefunden.`);
    }

    const prevState = this.state;
    const counters = extractCountersFromBody(docFrag);
    const newNodes = this.parseSanitizedPatchFragment(html, 'p', counters);
    const affectedIds = collectTopLevelIds(newNodes);

    this.pushUndoSnapshot();
    const insertIdx = position === 'after' ? location.index + 1 : location.index;
    const spacer: TextNode = defaultTreeAdapter.createTextNode('\n');
    const nodesToInsert =
      position === 'after' ? [spacer, ...newNodes] : [...newNodes, spacer];

    location.parent.childNodes.splice(insertIdx, 0, ...nodesToInsert);
    for (const inserted of nodesToInsert) {
      if ('parentNode' in inserted) {
        (inserted as { parentNode: ParentNode | null }).parentNode = location.parent;
      }
    }

    assignNodeIds(docFrag, counters);
    const nextHtml = serialize(docFrag);
    this.state = this.buildNormalizedState(
      nextHtml,
      this.state.title,
      this.state.sourceFile,
      this.state.docVersion + 1,
    );
    this.persist();

    const dirLabel = position === 'after' ? 'nach' : 'vor';
    const idLabel = affectedIds.join(', ') || 'Block';
    const summary = reason
      ? `${reason} (${idLabel} ${dirLabel} ${nodeId} eingefügt, Revision ${this.state.docVersion}).`
      : `Neuer Block ${idLabel} ${dirLabel} ${nodeId} eingefügt (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds,
      diff,
      summary,
    };
  }

  deleteNode(nodeId: string, reason?: string): MutationResult {
    return this.deleteNodes([nodeId], reason);
  }

  deleteNodes(nodeIds: string[], reason?: string): MutationResult {
    this.syncFromDiskIfChanged();
    const uniqueIds = Array.from(new Set(nodeIds.filter((id) => Boolean(id))));
    if (uniqueIds.length === 0) {
      throw new Error('Mindestens eine Knoten-ID ist zum Löschen erforderlich.');
    }

    const prevState = this.state;
    const docFrag = parseFragment(this.state.bodyHtml);
    const removedIds: string[] = [];

    for (const id of uniqueIds) {
      const location = findNodeLocation(docFrag, id);
      if (location) {
        location.parent.childNodes.splice(location.index, 1);
        removedIds.push(id);
      }
    }

    if (removedIds.length === 0) {
      throw new Error(`Keiner der angegebenen Knoten (${uniqueIds.join(', ')}) wurde gefunden.`);
    }

    this.pushUndoSnapshot();
    const nextHtml = serialize(docFrag);
    this.state = this.buildNormalizedState(
      nextHtml,
      this.state.title,
      this.state.sourceFile,
      this.state.docVersion + 1,
    );
    this.persist();

    const label = removedIds.join(', ');
    const summary = reason
      ? `${reason} (${label} entfernt, Revision ${this.state.docVersion}).`
      : `Knoten ${label} entfernt (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds: [],
      diff,
      summary,
    };
  }

  undo(): MutationResult {
    this.syncFromDiskIfChanged();
    const prev = this.history.undoStack.pop();
    if (!prev) {
      return {
        state: this.state,
        affectedIds: [],
        diff: null,
        summary: 'Nichts zum Rückgängigmachen vorhanden.',
      };
    }

    const prevState = this.state;
    this.history.redoStack.push({
      title: this.state.title,
      sourceFile: this.state.sourceFile,
      bodyHtml: this.state.bodyHtml,
    });

    this.state = this.buildNormalizedState(
      prev.bodyHtml,
      prev.title,
      prev.sourceFile,
      this.state.docVersion + 1,
    );
    const summary = `Schritt ${this.history.undoStack.length}/${this.history.undoStack.length + this.history.redoStack.length}: Rückgängig (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'undo', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds: diff.addedIds.length > 0 ? diff.addedIds : diff.modifiedNodes.map((m) => m.id),
      diff,
      summary,
    };
  }

  redo(): MutationResult {
    this.syncFromDiskIfChanged();
    const next = this.history.redoStack.pop();
    if (!next) {
      return {
        state: this.state,
        affectedIds: [],
        diff: null,
        summary: 'Nichts zum Wiederherstellen vorhanden.',
      };
    }

    const prevState = this.state;
    this.history.undoStack.push({
      title: this.state.title,
      sourceFile: this.state.sourceFile,
      bodyHtml: this.state.bodyHtml,
    });

    this.state = this.buildNormalizedState(
      next.bodyHtml,
      next.title,
      next.sourceFile,
      this.state.docVersion + 1,
    );
    const summary = `Schritt ${this.history.undoStack.length}/${this.history.undoStack.length + this.history.redoStack.length}: Vorwärts (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'redo', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds: diff.addedIds.length > 0 ? diff.addedIds : diff.modifiedNodes.map((m) => m.id),
      diff,
      summary,
    };
  }

  restoreCurrentVersion(): MutationResult {
    this.syncFromDiskIfChanged();
    if (this.history.redoStack.length === 0) {
      return {
        state: this.state,
        affectedIds: [],
        diff: null,
        summary: 'Du befindest dich bereits auf der neuesten Version.',
      };
    }

    const restoredSnapshot: DocSnapshot = {
      title: this.state.title,
      sourceFile: this.state.sourceFile,
      bodyHtml: this.state.bodyHtml,
    };
    const prevDriveFileId = this.state.driveFileId ?? null;
    const prevDriveFileName = this.state.driveFileName ?? null;

    // Preserve the entire timeline (including the previous latest version) in undoStack,
    // then append the restored old state as the new current head version at the end of the queue.
    const timelineForward = this.history.redoStack.slice().reverse();
    this.history.undoStack.push(restoredSnapshot, ...timelineForward);
    while (this.history.undoStack.length > MAX_HISTORY) {
      this.history.undoStack.shift();
    }
    this.history.redoStack = [];

    this.state = {
      ...this.buildNormalizedState(
        restoredSnapshot.bodyHtml,
        restoredSnapshot.title,
        restoredSnapshot.sourceFile,
        this.state.docVersion + 1,
      ),
      driveFileId: prevDriveFileId,
      driveFileName: prevDriveFileName,
    };

    const total = this.history.undoStack.length;
    const summary = `Alter Stand als neue Zwischenversion übernommen (Schritt ${total}/${total}, Revision ${this.state.docVersion}).`;
    this.persist(null);
    return {
      state: this.state,
      affectedIds: [],
      diff: null,
      summary,
    };
  }

  resetDemo(): MutationResult {
    this.syncFromDiskIfChanged();
    const prevState = this.state;
    this.pushUndoSnapshot();
    this.state = this.buildNormalizedState(
      DEMO_BODY_HTML,
      DEMO_TITLE,
      null,
      this.state.docVersion + 1,
    );
    const summary = `Demo-Dokument wiederhergestellt (Revision ${this.state.docVersion}).`;
    const diff = computeTransitionDiff(prevState, this.state, 'edit', summary);
    this.persist(diff);
    return {
      state: this.state,
      affectedIds: this.state.outline.slice(0, 2).map((n) => n.id),
      diff,
      summary,
    };
  }

  setRebirthPhase(phase: RebirthPhase): MutationResult {
    this.syncFromDiskIfChanged();
    const existing = this.state.topology;
    const nextTopology: DocumentTopology = {
      rebirthPhase: phase,
      updatedAt: Date.now(),
      summary: existing?.summary,
      statements: existing?.statements ?? [],
      edges: existing?.edges ?? [],
    };
    this.state = {
      ...this.state,
      docVersion: this.nextMonotonicDocVersion(),
      updatedAt: Date.now(),
      topology: nextTopology,
    };
    this.persist(this.state.lastDiff ?? null);
    const phaseLabel =
      phase === 'crystallize'
        ? 'Phase 1: User-Kristallisation'
        : phase === 'refill'
          ? 'Phase 2: KI-Auffüllung rund um den Kern'
          : 'Abgeschlossen';
    return {
      state: this.state,
      affectedIds: [],
      diff: null,
      summary: `Rebirth-Phase gesetzt: ${phaseLabel} (Revision ${this.state.docVersion}).`,
    };
  }

  setTopology(input: {
    rebirthPhase?: RebirthPhase;
    summary?: string;
    statements: TopologyStatement[];
    edges?: TopologyEdge[];
    nodeWeights?: Record<string, number>;
    reason?: string;
  }): MutationResult {
    this.syncFromDiskIfChanged();
    const validIds = new Set<string>();
    const normalizedStatements: TopologyStatement[] = [];
    for (let i = 0; i < input.statements.length; i += 1) {
      const raw = input.statements[i];
      const text = collapseWhitespace(raw.text ?? '');
      if (!text) continue;
      const id = (raw.id?.trim() || `s-${i + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      if (validIds.has(id)) continue;
      validIds.add(id);
      const clampedWeight = Math.max(1, Math.min(100, Math.round(raw.weight)));
      const sourceNodeIds = Array.isArray(raw.sourceNodeIds)
        ? raw.sourceNodeIds.filter((nid) => typeof nid === 'string' && nid.trim().length > 0)
        : undefined;
      normalizedStatements.push({
        id,
        text,
        weight: clampedWeight,
        category: raw.category?.trim() || undefined,
        sourceNodeIds: sourceNodeIds && sourceNodeIds.length > 0 ? sourceNodeIds : undefined,
        origin: raw.origin ?? 'extracted',
      });
    }

    normalizedStatements.sort((a, b) => b.weight - a.weight);
    normalizedStatements.forEach((s, idx) => {
      s.rank = idx + 1;
    });

    const normalizedEdges: TopologyEdge[] = [];
    const seenEdges = new Set<string>();
    for (const edge of input.edges ?? []) {
      const from = edge.from?.trim();
      const to = edge.to?.trim();
      if (!from || !to || from === to || !validIds.has(from) || !validIds.has(to)) continue;
      const key = `${from}->${to}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      normalizedEdges.push({
        from,
        to,
        relation: collapseWhitespace(edge.relation || 'verknüpft mit').slice(0, 48),
      });
    }

    // Apply optional nodeWeights (and derived max weight from statements.sourceNodeIds) onto DOM nodes.
    const weightByNodeId = new Map<string, number>();
    for (const stmt of normalizedStatements) {
      for (const nid of stmt.sourceNodeIds ?? []) {
        const prev = weightByNodeId.get(nid) ?? 0;
        if (stmt.weight > prev) weightByNodeId.set(nid, stmt.weight);
      }
    }
    if (input.nodeWeights) {
      for (const [nid, w] of Object.entries(input.nodeWeights)) {
        if (typeof w === 'number' && Number.isFinite(w)) {
          weightByNodeId.set(nid, Math.max(1, Math.min(100, Math.round(w))));
        }
      }
    }

    let nextBodyHtml = this.state.bodyHtml;
    if (weightByNodeId.size > 0) {
      const frag = parseFragment(this.state.bodyHtml);
      const applyWeights = (parent: ParentNode) => {
        for (const child of parent.childNodes) {
          if (!isElement(child)) continue;
          const nid = getAttr(child, 'data-node-id');
          if (nid && weightByNodeId.has(nid)) {
            setAttr(child, 'data-topo-weight', String(weightByNodeId.get(nid)));
          }
          applyWeights(child);
        }
      };
      applyWeights(frag);
      nextBodyHtml = serialize(frag);
    }

    const nextTopology: DocumentTopology = {
      rebirthPhase: input.rebirthPhase ?? this.state.topology?.rebirthPhase ?? 'complete',
      updatedAt: Date.now(),
      summary: input.summary?.trim() || this.state.topology?.summary,
      statements: normalizedStatements,
      edges: normalizedEdges,
    };

    const prevDriveFileId = this.state.driveFileId ?? null;
    const prevDriveFileName = this.state.driveFileName ?? null;
    const rebuilt = this.buildNormalizedState(
      nextBodyHtml,
      this.state.title,
      this.state.sourceFile,
      this.nextMonotonicDocVersion(),
    );
    rebuilt.driveFileId = prevDriveFileId;
    rebuilt.driveFileName = prevDriveFileName;
    rebuilt.topology = nextTopology;
    this.state = rebuilt;
    this.persist(null);

    const summary =
      input.reason?.trim() ||
      `Topologie & Aussagennetzwerk aktualisiert (${normalizedStatements.length} Kernaussagen, ${normalizedEdges.length} Verbindungen, Revision ${this.state.docVersion}).`;
    return {
      state: this.state,
      affectedIds: [],
      diff: null,
      summary,
    };
  }

  read(opts: {
    mode: 'outline' | 'node' | 'nodes' | 'search' | 'chain' | 'topology';
    nodeId?: string;
    nodeIds?: string[];
    query?: string;
    generationId?: string;
    target?: 'active' | 'predecessor';
    topPercent?: number;
  }): {
    docVersion: number;
    generationId?: string;
    generation?: number;
    title: string;
    sourceFile: string | null;
    outline?: OutlineItem[];
    nodes?: NodeRecord[];
    missingIds?: string[];
    chain?: EvolutionChainState;
    topology?: DocumentTopology | null;
    topPercent?: number;
  } {
    this.syncFromDiskIfChanged();
    if (opts.mode === 'chain') {
      return {
        docVersion: this.state.docVersion,
        generationId: this.state.generationId,
        generation: this.state.generation,
        title: this.state.title,
        sourceFile: this.state.sourceFile,
        chain: this.getChain(),
      };
    }

    let targetState: PersistedDocState | null = this.state;
    if (opts.generationId) {
      targetState = this.getGenerationState(opts.generationId);
      if (!targetState) {
        throw new Error(`Dokument-Generation „${opts.generationId}“ wurde nicht gefunden.`);
      }
    } else if (opts.target === 'predecessor') {
      targetState = this.getPredecessorState();
      if (!targetState) {
        throw new Error('Für die aktuelle Generation existiert noch kein Vorgänger-Dokument (starte zuerst ein Rebirth).');
      }
    }

    if (opts.mode === 'topology') {
      const rawTopo = targetState.topology ?? null;
      if (!rawTopo) {
        return {
          docVersion: targetState.docVersion,
          generationId: targetState.generationId,
          generation: targetState.generation,
          title: targetState.title,
          sourceFile: targetState.sourceFile,
          topology: null,
          topPercent: opts.topPercent,
        };
      }
      const pct = typeof opts.topPercent === 'number'
        ? Math.max(1, Math.min(100, Math.round(opts.topPercent)))
        : 100;
      if (pct >= 100 || rawTopo.statements.length === 0) {
        return {
          docVersion: targetState.docVersion,
          generationId: targetState.generationId,
          generation: targetState.generation,
          title: targetState.title,
          sourceFile: targetState.sourceFile,
          topology: rawTopo,
          topPercent: pct,
        };
      }
      const keepCount = Math.max(1, Math.ceil((rawTopo.statements.length * pct) / 100));
      const kept = rawTopo.statements.slice(0, keepCount);
      const keptIds = new Set(kept.map((s) => s.id));
      const keptEdges = rawTopo.edges.filter((e) => keptIds.has(e.from) && keptIds.has(e.to));
      return {
        docVersion: targetState.docVersion,
        generationId: targetState.generationId,
        generation: targetState.generation,
        title: targetState.title,
        sourceFile: targetState.sourceFile,
        topology: {
          ...rawTopo,
          statements: kept,
          edges: keptEdges,
        },
        topPercent: pct,
      };
    }

    return this.readFromState(targetState, {
      mode: opts.mode,
      nodeId: opts.nodeId,
      nodeIds: opts.nodeIds,
      query: opts.query,
    });
  }
}
