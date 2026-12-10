import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { AttentionStore } from './attentionStore.js';
import {
  DomStore,
  MAX_HISTORY,
  type EvolutionChainState,
  type MutationResult,
} from './domStore.js';

export { AttentionStore } from './attentionStore.js';
export { DomStore } from './domStore.js';
export { isMarkdownFileName, markdownToHtml } from '../../shared/markdown.js';

export const APP_URI = 'ui://live-html-canvas/browser.html';
const MAX_INLINE_HTML_BYTES = 350_000;

export interface ReferenceFocusGroup {
  index: number;
  nodeIds: string[];
  label?: string;
  quotes?: string[];
}

export interface ReferenceFocusState {
  seq: number;
  nodeIds: string[];
  quotes?: string[];
  label?: string;
  groups?: ReferenceFocusGroup[];
  updatedAt: number;
}

function readReferenceFocus(dataDir: string): ReferenceFocusState {
  try {
    const focusPath = path.join(dataDir, 'reference_focus.json');
    if (!fs.existsSync(focusPath)) {
      return { seq: 0, nodeIds: [], updatedAt: 0 };
    }
    const raw = JSON.parse(fs.readFileSync(focusPath, 'utf8')) as Partial<ReferenceFocusState>;
    const rawGroups = Array.isArray(raw.groups)
      ? raw.groups
          .filter(
            (g): g is ReferenceFocusGroup =>
              Boolean(g) &&
              typeof g.index === 'number' &&
              g.index >= 1 &&
              g.index <= 10 &&
              Array.isArray(g.nodeIds),
          )
          .map((g) => ({
            index: Math.round(g.index),
            nodeIds: g.nodeIds.filter((id): id is string => typeof id === 'string'),
            label: typeof g.label === 'string' && g.label.trim().length > 0 ? g.label : undefined,
            quotes: Array.isArray(g.quotes)
              ? g.quotes.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
              : undefined,
          }))
          .filter((g) => g.nodeIds.length > 0)
      : undefined;
    return {
      seq: typeof raw.seq === 'number' ? raw.seq : 0,
      nodeIds: Array.isArray(raw.nodeIds) ? raw.nodeIds.filter((id): id is string => typeof id === 'string') : [],
      quotes: Array.isArray(raw.quotes) ? raw.quotes.filter((q): q is string => typeof q === 'string' && q.trim().length > 0) : undefined,
      label: typeof raw.label === 'string' && raw.label.trim().length > 0 ? raw.label : undefined,
      groups: rawGroups && rawGroups.length > 0 ? rawGroups : undefined,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    };
  } catch {
    return { seq: 0, nodeIds: [], updatedAt: 0 };
  }
}

function writeReferenceFocus(dataDir: string, next: ReferenceFocusState): ReferenceFocusState {
  try {
    const focusPath = path.join(dataDir, 'reference_focus.json');
    fs.mkdirSync(dataDir, { recursive: true });
    const tmpPath = `${focusPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next), 'utf8');
    fs.renameSync(tmpPath, focusPath);
  } catch {
    // Ignore focus state write errors.
  }
  return next;
}

function resolveDefaultSaveDir(sourceFile?: string | null): string {
  if (sourceFile) {
    const dir = path.dirname(sourceFile);
    if (fs.existsSync(dir)) return dir;
  }
  const desktop = path.join(os.homedir(), 'Desktop');
  if (fs.existsSync(desktop)) return desktop;
  return os.homedir();
}

function escapePsSingleQuoted(value: string): string {
  return value.replace(/'/g, "''");
}

function openNativeFileDialog(
  kind: 'open' | 'save',
  options: { initialDir: string; suggestedFileName?: string },
): Promise<{ status: 'selected'; filePath: string } | { status: 'cancelled' } | { status: 'unavailable'; error: string }> {
  if (process.platform !== 'win32') {
    return Promise.resolve({
      status: 'unavailable',
      error: `Nativer Dialog auf Plattform ${process.platform} nicht konfiguriert.`,
    });
  }

  const initDir = escapePsSingleQuoted(options.initialDir);
  const fileName = escapePsSingleQuoted(options.suggestedFileName || 'document.html');
  const script =
    kind === 'save'
      ? [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '[System.Windows.Forms.Application]::EnableVisualStyles()',
          '$owner = New-Object System.Windows.Forms.Form',
          '$owner.TopMost = $true',
          '$owner.Opacity = 0',
          '$owner.ShowInTaskbar = $false',
          '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
          '$owner.Show()',
          '$owner.Activate()',
          '$dlg = New-Object System.Windows.Forms.SaveFileDialog',
          '$dlg.AutoUpgradeEnabled = $true',
          "$dlg.Title = 'HTML-Dokument im Explorer speichern'",
          "$dlg.Filter = 'HTML-Dateien (*.html;*.htm)|*.html;*.htm|Alle Dateien (*.*)|*.*'",
          "$dlg.DefaultExt = 'html'",
          '$dlg.AddExtension = $true',
          '$dlg.OverwritePrompt = $true',
          `$dlg.InitialDirectory = '${initDir}'`,
          `$dlg.FileName = '${fileName}'`,
          '$res = $dlg.ShowDialog($owner)',
          '$owner.Close()',
          '$owner.Dispose()',
          'if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.FileName }',
        ].join('\n')
      : [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '[System.Windows.Forms.Application]::EnableVisualStyles()',
          '$owner = New-Object System.Windows.Forms.Form',
          '$owner.TopMost = $true',
          '$owner.Opacity = 0',
          '$owner.ShowInTaskbar = $false',
          '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
          '$owner.Show()',
          '$owner.Activate()',
          '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
          '$dlg.AutoUpgradeEnabled = $true',
          "$dlg.Title = 'HTML- oder Markdown-Dokument im Explorer öffnen'",
          "$dlg.Filter = 'HTML & Markdown (*.html;*.htm;*.md;*.markdown)|*.html;*.htm;*.md;*.markdown|HTML-Dateien (*.html;*.htm)|*.html;*.htm|Markdown-Dateien (*.md;*.markdown)|*.md;*.markdown|Alle Dateien (*.*)|*.*'",
          '$dlg.CheckFileExists = $true',
          `$dlg.InitialDirectory = '${initDir}'`,
          '$res = $dlg.ShowDialog($owner)',
          '$owner.Close()',
          '$owner.Dispose()',
          'if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.FileName }',
        ].join('\n');

  const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', encodedCommand],
      { encoding: 'utf8', windowsHide: true, timeout: 180_000 },
      (err, stdout) => {
        if (err) {
          resolve({ status: 'unavailable', error: err.message });
          return;
        }
        const picked = (stdout ?? '').trim().split(/\r?\n/).pop()?.trim() ?? '';
        if (!picked) {
          resolve({ status: 'cancelled' });
          return;
        }
        resolve({ status: 'selected', filePath: picked });
      },
    );
  });
}

function resolveDataDir(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=') || arg.startsWith('--data_dir=')) {
      return path.resolve(arg.slice(arg.indexOf('=') + 1));
    }
    if ((arg === '--data-dir' || arg === '--data_dir') && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
  }
  if (process.env.PLUGIN_DATA) {
    return path.resolve(process.env.PLUGIN_DATA);
  }
  return path.resolve(process.cwd(), '.live-html-canvas-data');
}

function resolveAppHtmlPath(): string {
  if (process.env.CANVAS_APP_HTML) {
    return path.resolve(process.env.CANVAS_APP_HTML);
  }
  return path.resolve(__dirname, '../../app/dist/index.html');
}

function readAppHtml(): string {
  const htmlPath = resolveAppHtmlPath();
  if (fs.existsSync(htmlPath)) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    if (html.trim().length > 0) return html;
  }
  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><title>Live HTML Canvas</title></head>
<body style="font-family:system-ui,sans-serif;padding:16px;">
  <h2>Live HTML Canvas nicht gebaut</h2>
  <p>Erwartete HTML-Datei nicht gefunden unter: ${htmlPath}</p>
</body>
</html>`;
}

function buildCanvasPayload(
  result: MutationResult,
  attentionMode: 'delta' | 'pure-pointer',
  referenceFocus?: ReferenceFocusState,
  chain?: EvolutionChainState,
  extra?: { autoOpenSplit?: boolean; autoOpenNetwork?: boolean },
) {
  const { state, affectedIds, diff, summary } = result;
  const htmlBytes = Buffer.byteLength(state.bodyHtml, 'utf8');
  const isLarge = htmlBytes > MAX_INLINE_HTML_BYTES;

  return {
    content: [{ type: 'text' as const, text: summary }],
    structuredContent: {
      docVersion: state.docVersion,
      generationId: state.generationId ?? chain?.activeId ?? 'gen-1',
      generation: state.generation ?? 1,
      parentId: state.parentId ?? null,
      chain,
      topology: state.topology ?? null,
      autoOpenSplit: extra?.autoOpenSplit,
      autoOpenNetwork: extra?.autoOpenNetwork,
      title: state.title,
      sourceFile: state.sourceFile,
      driveFileId: state.driveFileId ?? null,
      driveFileName: state.driveFileName ?? null,
      bodyHtml: isLarge ? undefined : state.bodyHtml,
      largeDocument: isLarge,
      blockCount: state.outline.length,
      canUndo: state.canUndo,
      canRedo: state.canRedo,
      historyIndex: state.historyIndex,
      historyTotal: state.historyTotal,
      maxHistory: MAX_HISTORY,
      highlightIds: affectedIds,
      diff,
      reason: summary,
      attentionMode,
      referenceFocus,
    },
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

function readAgentBusy(dataDir: string): boolean {
  try {
    const statusPath = path.join(dataDir, 'agent_status.json');
    if (!fs.existsSync(statusPath)) return false;
    const raw = JSON.parse(fs.readFileSync(statusPath, 'utf8')) as { busy?: boolean; since?: number };
    if (!raw?.busy) return false;
    // Expire stale busy flag after 90s in case a turn aborted before Stop hook ran.
    if (typeof raw.since === 'number' && Date.now() - raw.since > 90_000) return false;
    return true;
  } catch {
    return false;
  }
}

function writeAgentBusy(dataDir: string, busy: boolean): void {
  try {
    const statusPath = path.join(dataDir, 'agent_status.json');
    fs.mkdirSync(dataDir, { recursive: true });
    const tmpPath = `${statusPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ busy, since: Date.now() }), 'utf8');
    fs.renameSync(tmpPath, statusPath);
  } catch {
    // Ignore status file write errors.
  }
}

export function createCanvasServer(dataDir: string): {
  server: McpServer;
  domStore: DomStore;
  attentionStore: AttentionStore;
} {
  const domStore = new DomStore(dataDir);
  const attentionStore = new AttentionStore(dataDir, domStore.getState().docVersion);

  const server = new McpServer({
    name: 'live-html-canvas',
    version: '0.1.0',
  });

  registerAppResource(
    server,
    'Live HTML Canvas View',
    APP_URI,
    {
      description: 'Interaktiver HTML-Browser im Side Panel mit ID-Pointer-Fokus-Tracking.',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: readAppHtml(),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    }),
  );

  registerAppTool(
    server,
    'canvas_action',
    {
      title: 'Live HTML Canvas',
      description:
        'Öffnet, lädt, fokussiert, evolviert (Rebirth/Generation-Wechsel/Topologie-Netzwerk) oder bearbeitet das HTML-Dokument im Side Panel in-place (open, focus_nodes, clear_focus, rebirth_document, switch_generation, set_rebirth_phase, set_topology, load_html, load_file, save_file, set_drive_meta, replace_node, batch_replace, replace_text, insert_after, insert_before, delete_node, undo, redo, restore_version, reset_demo).',
      inputSchema: {
        action: z
          .enum([
            'open',
            'focus_nodes',
            'clear_focus',
            'rebirth_document',
            'switch_generation',
            'set_rebirth_phase',
            'set_topology',
            'load_html',
            'load_file',
            'save_file',
            'set_drive_meta',
            'replace_node',
            'batch_replace',
            'replace_text',
            'insert_after',
            'insert_before',
            'delete_node',
            'undo',
            'redo',
            'restore_version',
            'reset_demo',
          ])
          .optional()
          .describe('Auszuführende Aktion (Standard: open).'),
        rebirthPhase: z
          .enum(['crystallize', 'refill', 'complete'])
          .optional()
          .describe('Phase der topologischen Evolution: crystallize (User fasst Kern zusammen), refill (KI füllt nach Priorität auf), complete.'),
        topology: z
          .object({
            rebirthPhase: z.enum(['crystallize', 'refill', 'complete']).optional(),
            summary: z.string().optional(),
            statements: z.array(
              z.object({
                id: z.string(),
                text: z.string(),
                weight: z.number().min(1).max(100),
                category: z.string().optional(),
                sourceNodeIds: z.array(z.string()).optional(),
                origin: z.enum(['user', 'ai-refill', 'extracted']).optional(),
              }),
            ),
            edges: z
              .array(
                z.object({
                  from: z.string(),
                  to: z.string(),
                  relation: z.string(),
                }),
              )
              .optional(),
          })
          .optional()
          .describe('Gewichtetes, vernetztes Kernaussagen-Netzwerk (Topologiekarte) für set_topology.'),
        nodeWeights: z
          .record(z.number().min(1).max(100))
          .optional()
          .describe('Optionale Zuordnung data-node-id -> topologisches Gewicht (1–100) für den 10%–100%-Schieberegler im Text.'),
        openNetworkView: z
          .boolean()
          .optional()
          .describe('Wenn true, schaltet das Canvas nach set_topology direkt in die Aussagennetzwerk-Ansicht um.'),
        generationId: z
          .string()
          .optional()
          .describe('Ziel-Generation-ID (z. B. "gen-1", "gen-2") für switch_generation.'),
        generation: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('Ziel-Generationsnummer (z. B. 1, 2) für switch_generation.'),
        nodeId: z
          .string()
          .optional()
          .describe('Ziel-Knoten-ID (data-node-id, z. B. "p-4") für Node-Patches oder focus_nodes.'),
        nodeIds: z
          .array(z.string())
          .optional()
          .describe('Mehrere Knoten-IDs für gebündeltes delete_node oder focus_nodes.'),
        quotes: z
          .array(z.string())
          .optional()
          .describe('Optionale kurze Textpassagen innerhalb der fokussierten Knoten für zusätzliche Inline-Markierung bei focus_nodes.'),
        groups: z
          .array(
            z.object({
              number: z
                .number()
                .int()
                .min(1)
                .max(10)
                .optional()
                .describe('Optionale Nummer 1–10 (bestimmt Farbe und Badge; Standard: fortlaufend ab 1).'),
              nodeIds: z
                .array(z.string())
                .min(1)
                .describe('Knoten-IDs dieser Fokus-Gruppe (wichtigster Knoten zuerst).'),
              label: z
                .string()
                .optional()
                .describe('Kurzes Stichwort/Thema dieser Fokus-Gruppe.'),
              quotes: z
                .array(z.string())
                .optional()
                .describe('Optionale kurze Textpassagen innerhalb dieser Gruppe.'),
            }),
          )
          .max(10)
          .optional()
          .describe('Bis zu 10 farblich und nummerisch getrennte Fokus-Bereiche (1–10) für mehrteilige Antworten bei focus_nodes.'),
        patches: z
          .array(
            z.object({
              nodeId: z.string(),
              html: z.string(),
            }),
          )
          .optional()
          .describe('Mehrere { nodeId, html }-Patches für batch_replace in einem einzigen Aufruf.'),
        html: z
          .string()
          .optional()
          .describe('HTML-Fragment oder vollständiges HTML-Dokument.'),
        filePath: z
          .string()
          .optional()
          .describe('Lokaler Dateipfad (.html, .htm, .md, .markdown) für load_file oder save_file.'),
        driveFileId: z
          .string()
          .nullable()
          .optional()
          .describe('Optionale Google-Drive-File-ID zur Verknüpfung des aktuellen Dokuments (für load_file, load_html, set_drive_meta).'),
        driveFileName: z
          .string()
          .nullable()
          .optional()
          .describe('Optionaler Dateiname in Google Drive (für load_file, load_html, set_drive_meta).'),
        title: z
          .string()
          .optional()
          .describe('Optionaler Dokumenttitel für load_html.'),
        reason: z
          .string()
          .optional()
          .describe('Kurze Begründung/Beschreibung der Änderung.'),
        query: z
          .string()
          .optional()
          .describe('Suchbegriff für replace_text.'),
        replacement: z
          .string()
          .optional()
          .describe('Ersetzungstext für replace_text (darf leer sein).'),
        matchCase: z
          .boolean()
          .optional()
          .describe('Groß-/Kleinschreibung beachten bei replace_text (Standard: false).'),
        wholeWord: z
          .boolean()
          .optional()
          .describe('Nur ganze Wörter ersetzen bei replace_text (Standard: false).'),
        replaceAll: z
          .boolean()
          .optional()
          .describe('Alle Vorkommen ersetzen bei replace_text (Standard: true).'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Live HTML Canvas' }],
        },
      },
    },
    async (args) => {
      const action = args.action ?? 'open';
      try {
        if (action === 'focus_nodes') {
          const state = domStore.getState();
          const uniqueValidIds: string[] = [];
          const seen = new Set<string>();
          const validGroups: ReferenceFocusGroup[] = [];

          if (Array.isArray(args.groups) && args.groups.length > 0) {
            const usedNumbers = new Set<number>();
            let nextAutoNum = 1;
            for (const g of args.groups.slice(0, 10)) {
              const groupValidIds: string[] = [];
              const groupSeen = new Set<string>();
              for (const id of g.nodeIds) {
                const trimmed = id.trim();
                if (!trimmed || groupSeen.has(trimmed)) continue;
                if (state.nodesById[trimmed]) {
                  groupSeen.add(trimmed);
                  groupValidIds.push(trimmed);
                  if (!seen.has(trimmed)) {
                    seen.add(trimmed);
                    uniqueValidIds.push(trimmed);
                  }
                }
              }
              if (groupValidIds.length === 0) continue;

              let idx: number;
              if (
                typeof g.number === 'number' &&
                Number.isInteger(g.number) &&
                g.number >= 1 &&
                g.number <= 10 &&
                !usedNumbers.has(g.number)
              ) {
                idx = g.number;
              } else {
                while (usedNumbers.has(nextAutoNum) && nextAutoNum <= 10) {
                  nextAutoNum += 1;
                }
                if (nextAutoNum > 10) break;
                idx = nextAutoNum;
              }
              usedNumbers.add(idx);
              const groupQuotes = g.quotes
                ?.map((q) => q.trim())
                .filter((q) => q.length > 0);
              validGroups.push({
                index: idx,
                nodeIds: groupValidIds,
                label: g.label?.trim() || undefined,
                quotes: groupQuotes && groupQuotes.length > 0 ? groupQuotes : undefined,
              });
            }
          }

          const requestedIds = [
            ...(args.nodeIds ?? []),
            ...(args.nodeId ? [args.nodeId] : []),
          ];
          for (const id of requestedIds) {
            const trimmed = id.trim();
            if (!trimmed || seen.has(trimmed)) continue;
            if (state.nodesById[trimmed]) {
              seen.add(trimmed);
              uniqueValidIds.push(trimmed);
            }
          }
          if (uniqueValidIds.length === 0) {
            return errorResult(
              requestedIds.length === 0 && (!args.groups || args.groups.length === 0)
                ? 'Für focus_nodes ist "groups", "nodeId" oder "nodeIds" erforderlich.'
                : `Keine der angegebenen Knoten-IDs gefunden.`,
            );
          }
          const prevFocus = readReferenceFocus(dataDir);
          const quotes = args.quotes
            ?.map((q) => q.trim())
            .filter((q) => q.length > 0);
          const nextFocus = writeReferenceFocus(dataDir, {
            seq: prevFocus.seq + 1,
            nodeIds: uniqueValidIds,
            quotes: quotes && quotes.length > 0 ? quotes : undefined,
            label: args.reason?.trim() || undefined,
            groups: validGroups.length > 0 ? validGroups : undefined,
            updatedAt: Date.now(),
          });
          const summary =
            args.reason?.trim() ||
            (validGroups.length > 0
              ? `Fokussiert (${validGroups.length} Bereiche): ${validGroups
                  .map((g) => `#${g.index}${g.label ? ` ${g.label}` : ''} [${g.nodeIds.join(', ')}]`)
                  .join(' · ')}.`
              : `Fokussiert und hervorgehoben: ${uniqueValidIds.join(', ')}.`);
          const att = attentionStore.syncDocVersion(state.docVersion);
          writeAgentBusy(dataDir, false);
          return {
            content: [{ type: 'text' as const, text: summary }],
            structuredContent: {
              focusOnly: true,
              docVersion: state.docVersion,
              title: state.title,
              sourceFile: state.sourceFile,
              canUndo: state.canUndo,
              canRedo: state.canRedo,
              historyIndex: state.historyIndex,
              historyTotal: state.historyTotal,
              maxHistory: MAX_HISTORY,
              reason: summary,
              attentionMode: att.mode,
              referenceFocus: nextFocus,
            },
          };
        }

        if (action === 'clear_focus') {
          const state = domStore.getState();
          const prevFocus = readReferenceFocus(dataDir);
          const nextFocus = writeReferenceFocus(dataDir, {
            seq: prevFocus.seq + 1,
            nodeIds: [],
            updatedAt: Date.now(),
          });
          const summary = 'Text-Fokus aufgehoben.';
          const att = attentionStore.syncDocVersion(state.docVersion);
          writeAgentBusy(dataDir, false);
          return {
            content: [{ type: 'text' as const, text: summary }],
            structuredContent: {
              focusOnly: true,
              docVersion: state.docVersion,
              title: state.title,
              sourceFile: state.sourceFile,
              canUndo: state.canUndo,
              canRedo: state.canRedo,
              historyIndex: state.historyIndex,
              historyTotal: state.historyTotal,
              maxHistory: MAX_HISTORY,
              reason: summary,
              attentionMode: att.mode,
              referenceFocus: nextFocus,
            },
          };
        }

        let mutation: MutationResult;
        switch (action) {
          case 'open':
            mutation = domStore.open();
            break;
          case 'load_html':
            if (!args.html) return errorResult('Parameter "html" fehlt für load_html.');
            mutation = domStore.loadHtml(args.html, args.title);
            if (args.driveFileId !== undefined) {
              mutation = {
                ...mutation,
                state: domStore.setDriveMeta(args.driveFileId, args.driveFileName).state,
              };
            }
            break;
          case 'load_file':
            if (!args.filePath) return errorResult('Parameter "filePath" fehlt für load_file.');
            mutation = domStore.loadFile(args.filePath);
            if (args.driveFileId !== undefined) {
              mutation = {
                ...mutation,
                state: domStore.setDriveMeta(args.driveFileId, args.driveFileName).state,
              };
            }
            break;
          case 'set_drive_meta':
            mutation = domStore.setDriveMeta(args.driveFileId ?? null, args.driveFileName ?? null);
            break;
          case 'save_file': {
            const saved = domStore.saveFile(args.filePath);
            mutation = {
              state: domStore.getState(),
              affectedIds: [],
              diff: null,
              summary: `Datei gespeichert: ${saved.filePath} (${saved.bytesWritten} Bytes, Revision ${saved.docVersion}).`,
            };
            break;
          }
          case 'replace_node':
            if (!args.nodeId || !args.html) {
              return errorResult('Für replace_node sind "nodeId" und "html" erforderlich.');
            }
            mutation = domStore.replaceNode(args.nodeId, args.html, args.reason);
            break;
          case 'batch_replace':
            if (!args.patches || args.patches.length === 0) {
              return errorResult('Für batch_replace ist "patches" erforderlich.');
            }
            mutation = domStore.batchReplace(args.patches, args.reason);
            break;
          case 'replace_text':
            if (!args.query) {
              return errorResult('Für replace_text ist "query" erforderlich.');
            }
            mutation = domStore.replaceText({
              query: args.query,
              replacement: args.replacement ?? '',
              matchCase: args.matchCase,
              wholeWord: args.wholeWord,
              replaceAll: args.replaceAll ?? true,
              reason: args.reason,
            }).mutation;
            break;
          case 'insert_after':
            if (!args.nodeId || !args.html) {
              return errorResult('Für insert_after sind "nodeId" und "html" erforderlich.');
            }
            mutation = domStore.insertRelative(args.nodeId, 'after', args.html, args.reason);
            break;
          case 'insert_before':
            if (!args.nodeId || !args.html) {
              return errorResult('Für insert_before sind "nodeId" und "html" erforderlich.');
            }
            mutation = domStore.insertRelative(args.nodeId, 'before', args.html, args.reason);
            break;
          case 'delete_node': {
            const targets = args.nodeIds?.length
              ? args.nodeIds
              : args.nodeId
                ? [args.nodeId]
                : [];
            if (targets.length === 0) {
              return errorResult('Für delete_node ist "nodeId" oder "nodeIds" erforderlich.');
            }
            mutation = domStore.deleteNodes(targets, args.reason);
            break;
          }
          case 'undo':
            mutation = domStore.undo();
            break;
          case 'redo':
            mutation = domStore.redo();
            break;
          case 'restore_version':
            mutation = domStore.restoreCurrentVersion();
            break;
          case 'rebirth_document':
            mutation = domStore.rebirthDocument({
              title: args.title,
              goal: args.reason,
              initialHtml: args.html,
            });
            break;
          case 'switch_generation': {
            const target = args.generationId ?? args.generation;
            if (target === undefined) {
              return errorResult('Für switch_generation ist "generationId" oder "generation" erforderlich.');
            }
            mutation = domStore.switchGeneration(target);
            break;
          }
          case 'set_rebirth_phase': {
            if (!args.rebirthPhase) {
              return errorResult('Für set_rebirth_phase ist "rebirthPhase" erforderlich.');
            }
            mutation = domStore.setRebirthPhase(args.rebirthPhase);
            break;
          }
          case 'set_topology': {
            if (!args.topology || !Array.isArray(args.topology.statements) || args.topology.statements.length === 0) {
              return errorResult('Für set_topology ist "topology.statements" mit mindestens einer Kernaussage erforderlich.');
            }
            mutation = domStore.setTopology({
              rebirthPhase: args.topology.rebirthPhase ?? args.rebirthPhase,
              summary: args.topology.summary,
              statements: args.topology.statements,
              edges: args.topology.edges,
              nodeWeights: args.nodeWeights,
              reason: args.reason,
            });
            break;
          }
          case 'reset_demo':
            mutation = domStore.resetDemo();
            break;
          default:
            return errorResult(`Unbekannte Aktion: ${String(action)}`);
        }

        const att = attentionStore.syncDocVersion(mutation.state.docVersion);
        let referenceFocus = readReferenceFocus(dataDir);
        if (action !== 'open' && action !== 'save_file' && referenceFocus.nodeIds.length > 0) {
          referenceFocus = writeReferenceFocus(dataDir, {
            seq: referenceFocus.seq + 1,
            nodeIds: [],
            updatedAt: Date.now(),
          });
        }
        if (action !== 'open') {
          writeAgentBusy(dataDir, false);
        }
        return buildCanvasPayload(
          mutation,
          att.mode,
          referenceFocus,
          domStore.getChain(),
          action === 'rebirth_document'
            ? { autoOpenSplit: true }
            : action === 'set_topology' && args.openNetworkView
              ? { autoOpenNetwork: true }
              : undefined,
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'canvas_read',
    {
      title: 'Read Live HTML Canvas',
      description:
        'Liest Gliederung, einzelne/mehrere Knoten, Suchtreffer oder die Evolutions-Kette aus dem aktiven Dokument oder einer Vorgänger-Generation (target="predecessor" oder generationId) ohne Side-Panel-Redraw.',
      inputSchema: {
        mode: z
          .enum(['outline', 'node', 'nodes', 'search', 'chain', 'topology'])
          .optional()
          .describe('Lesemodus (Standard: outline; "chain" liefert alle Generationen, "topology" das gewichtete Aussagennetzwerk).'),
        target: z
          .enum(['active', 'predecessor'])
          .optional()
          .describe('Ziel-Dokument: "active" (Standard) oder "predecessor" (Vorgänger-Generation im Rebirth-Dialog).'),
        generationId: z
          .string()
          .optional()
          .describe('Optionale explizite Generation-ID (z. B. "gen-1"), um eine beliebige Generation zu lesen.'),
        topPercent: z
          .number()
          .min(1)
          .max(100)
          .optional()
          .describe('Optionaler Prozentfilter (z. B. 10, 50, 90, 100) für mode="topology" — liefert nur die obersten X % der wichtigsten Aussagen.'),
        nodeId: z.string().optional().describe('Einzelne Knoten-ID für mode="node".'),
        nodeIds: z
          .array(z.string())
          .optional()
          .describe('Liste von Knoten-IDs für mode="nodes".'),
        query: z.string().optional().describe('Suchbegriff für mode="search".'),
      },
      annotations: {
        readOnlyHint: true,
      },
    },
    async (args) => {
      try {
        const res = domStore.read({
          mode: args.mode ?? 'outline',
          target: args.target,
          generationId: args.generationId,
          topPercent: args.topPercent,
          nodeId: args.nodeId,
          nodeIds: args.nodeIds,
          query: args.query,
        });
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(res, null, 2) }],
          structuredContent: res,
        };
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerAppTool(
    server,
    'app_update_attention',
    {
      title: 'Update Attention Pointers',
      description: 'App-only endpoint accepting compact ID pointers for viewport, hover, and selection.',
      inputSchema: {
        docVersion: z.number().int().optional(),
        scrollPercent: z.number().optional(),
        activeHeadingId: z.string().nullable().optional(),
        visibleNodeIds: z.array(z.string()).optional(),
        primaryNodeId: z.string().nullable().optional(),
        hoveredNodeId: z.string().nullable().optional(),
        recentHoveredNodeId: z.string().nullable().optional(),
        recentHoveredAt: z.number().nullable().optional(),
        hoverTrail: z
          .array(
            z.object({
              nodeId: z.string(),
              at: z.number(),
              dwellMs: z.number().optional(),
            }),
          )
          .optional(),
        selectedNodeIds: z.array(z.string()).optional(),
        textRange: z
          .object({
            nodeId: z.string(),
            start: z.number().int(),
            end: z.number().int(),
          })
          .nullable()
          .optional(),
        mode: z.enum(['delta', 'pure-pointer']).optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const next = attentionStore.update({
        ...args,
        docVersion: domStore.getState().docVersion,
      });
      return {
        content: [{ type: 'text' as const, text: 'ok' }],
        structuredContent: {
          ok: true,
          updatedAt: next.updatedAt,
          mode: next.mode,
          docVersion: next.docVersion,
        },
      };
    },
  );

  registerAppTool(
    server,
    'app_get_document',
    {
      title: 'Get Canvas Document',
      description: 'App-only endpoint returning the full normalized HTML state for initial mount or large docs.',
      inputSchema: {},
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async () => {
      const state = domStore.getState();
      const att = attentionStore.syncDocVersion(state.docVersion);
      const lastDiff = state.lastDiff ?? null;
      const highlightIds = lastDiff
        ? lastDiff.addedIds.length > 0
          ? lastDiff.addedIds
          : lastDiff.modifiedNodes.map((m) => m.id)
        : [];
      return {
        content: [{ type: 'text' as const, text: `Revision ${state.docVersion}` }],
        structuredContent: {
          docVersion: state.docVersion,
          generationId: state.generationId ?? 'gen-1',
          generation: state.generation ?? 1,
          parentId: state.parentId ?? null,
          chain: domStore.getChain(),
          topology: state.topology ?? null,
          title: state.title,
          sourceFile: state.sourceFile,
          driveFileId: state.driveFileId ?? null,
          driveFileName: state.driveFileName ?? null,
          bodyHtml: state.bodyHtml,
          blockCount: state.outline.length,
          canUndo: state.canUndo,
          canRedo: state.canRedo,
          historyIndex: state.historyIndex,
          historyTotal: state.historyTotal,
          maxHistory: MAX_HISTORY,
          highlightIds,
          diff: lastDiff,
          reason: lastDiff?.summary ?? `Dokument geladen (Revision ${state.docVersion}).`,
          attentionMode: att.mode,
          referenceFocus: readReferenceFocus(dataDir),
        },
      };
    },
  );

  registerAppTool(
    server,
    'app_check_version',
    {
      title: 'Check Canvas Version',
      description: 'Lightweight app-only read check returning the current server docVersion and referenceFocus.',
      inputSchema: {},
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async () => {
      const state = domStore.getState();
      const agentBusy = readAgentBusy(dataDir);
      const referenceFocus = readReferenceFocus(dataDir);
      return {
        content: [{ type: 'text' as const, text: String(state.docVersion) }],
        structuredContent: {
          docVersion: state.docVersion,
          agentBusy,
          referenceFocus,
        },
      };
    },
  );

  registerAppTool(
    server,
    'app_ui_command',
    {
      title: 'Canvas UI Command',
      description: 'App-only endpoint for toolbar actions (undo, redo, restore_version, set_mode, rebirth_document, switch_generation, get_generation_doc, save_inline_edit, load_html, load_file, load_file_dialog, reload_file, save_file, save_file_dialog, export_html, stage_drive_export, replace_text, reset_demo, clear_focus).',
      inputSchema: {
        command: z.enum([
          'undo',
          'redo',
          'restore_version',
          'set_mode',
          'rebirth_document',
          'switch_generation',
          'get_generation_doc',
          'set_rebirth_phase',
          'save_inline_edit',
          'load_html',
          'load_file',
          'load_file_dialog',
          'reload_file',
          'save_file',
          'save_file_dialog',
          'export_html',
          'stage_drive_export',
          'replace_text',
          'reset_demo',
          'clear_focus',
        ]),
        mode: z.enum(['delta', 'pure-pointer']).optional(),
        generationId: z.string().optional(),
        generation: z.number().int().min(1).optional(),
        rebirthPhase: z.enum(['crystallize', 'refill', 'complete']).optional(),
        goal: z.string().optional(),
        html: z.string().optional(),
        title: z.string().optional(),
        filePath: z.string().optional(),
        fileName: z.string().optional(),
        shellHtml: z.string().optional(),
        query: z.string().optional(),
        replacement: z.string().optional(),
        matchCase: z.boolean().optional(),
        wholeWord: z.boolean().optional(),
        replaceAll: z.boolean().optional(),
        occurrenceIndex: z.number().int().min(0).optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        let mutation: MutationResult = domStore.open();
        let mode = attentionStore.getState().mode;

        switch (args.command) {
          case 'undo':
            mutation = domStore.undo();
            break;
          case 'redo':
            mutation = domStore.redo();
            break;
          case 'restore_version':
            mutation = domStore.restoreCurrentVersion();
            break;
          case 'set_mode':
            if (args.mode) {
              mode = attentionStore.setMode(args.mode).mode;
            }
            break;
          case 'rebirth_document': {
            mutation = domStore.rebirthDocument({
              title: args.title,
              goal: args.goal,
              initialHtml: args.html,
            });
            break;
          }
          case 'switch_generation': {
            const target = args.generationId ?? args.generation;
            if (target === undefined) {
              return errorResult('Parameter "generationId" oder "generation" fehlt für switch_generation.');
            }
            mutation = domStore.switchGeneration(target);
            break;
          }
          case 'get_generation_doc': {
            const targetId = args.generationId || domStore.getState().parentId;
            if (!targetId) {
              return errorResult('Keine Vorgänger- oder Ziel-Generation angegeben.');
            }
            const genState = domStore.getGenerationState(targetId);
            if (!genState) {
              return errorResult(`Generation „${targetId}“ nicht gefunden.`);
            }
            return {
              content: [{ type: 'text' as const, text: `Gen ${genState.generation ?? 1}: ${genState.title}` }],
              structuredContent: {
                generationId: genState.generationId ?? targetId,
                generation: genState.generation ?? 1,
                parentId: genState.parentId ?? null,
                title: genState.title,
                bodyHtml: genState.bodyHtml,
                blockCount: genState.outline.length,
                docVersion: genState.docVersion,
              },
            };
          }
          case 'set_rebirth_phase': {
            if (!args.rebirthPhase) return errorResult('Parameter "rebirthPhase" fehlt.');
            mutation = domStore.setRebirthPhase(args.rebirthPhase);
            break;
          }
          case 'save_inline_edit': {
            if (!args.html) return errorResult('Parameter "html" fehlt für save_inline_edit.');
            mutation = domStore.applyInlineEdit(args.html);
            break;
          }
          case 'load_html': {
            if (!args.html) return errorResult('Parameter "html" fehlt für load_html.');
            mutation = domStore.loadHtml(args.html, args.title, null);
            break;
          }
          case 'load_file': {
            if (!args.filePath) return errorResult('Parameter "filePath" fehlt für load_file.');
            mutation = domStore.loadFile(args.filePath);
            break;
          }
          case 'load_file_dialog': {
            const state = domStore.getState();
            const picked = await openNativeFileDialog('open', {
              initialDir: resolveDefaultSaveDir(state.sourceFile),
            });
            if (picked.status === 'cancelled') {
              return {
                content: [{ type: 'text' as const, text: 'Öffnen abgebrochen.' }],
                structuredContent: {
                  dialogCancelled: true,
                  docVersion: state.docVersion,
                },
              };
            }
            if (picked.status === 'unavailable') {
              return {
                content: [{ type: 'text' as const, text: picked.error }],
                structuredContent: {
                  dialogUnavailable: true,
                  defaultSavePath: path.join(
                    resolveDefaultSaveDir(state.sourceFile),
                    domStore.exportHtml().suggestedFileName,
                  ),
                  docVersion: state.docVersion,
                },
              };
            }
            mutation = domStore.loadFile(picked.filePath);
            break;
          }
          case 'reload_file': {
            const sourceFile = domStore.getState().sourceFile;
            if (!sourceFile) return errorResult('Keine geladene Datei zum Neuladen vorhanden.');
            mutation = domStore.loadFile(sourceFile);
            break;
          }
          case 'save_file': {
            const saved = domStore.saveFile(args.filePath);
            mutation = {
              state: domStore.getState(),
              affectedIds: [],
              diff: null,
              summary: `Gespeichert: ${saved.filePath} (${saved.bytesWritten} Bytes).`,
            };
            break;
          }
          case 'save_file_dialog': {
            const state = domStore.getState();
            const suggested = domStore.exportHtml().suggestedFileName;
            const initialDir = resolveDefaultSaveDir(state.sourceFile);
            const picked = await openNativeFileDialog('save', {
              initialDir,
              suggestedFileName: suggested,
            });
            if (picked.status === 'cancelled') {
              return {
                content: [{ type: 'text' as const, text: 'Speichern abgebrochen.' }],
                structuredContent: {
                  dialogCancelled: true,
                  docVersion: state.docVersion,
                },
              };
            }
            if (picked.status === 'unavailable') {
              return {
                content: [{ type: 'text' as const, text: picked.error }],
                structuredContent: {
                  dialogUnavailable: true,
                  defaultSavePath: path.join(initialDir, suggested),
                  docVersion: state.docVersion,
                },
              };
            }
            const saved = domStore.saveFile(picked.filePath);
            mutation = {
              state: domStore.getState(),
              affectedIds: [],
              diff: null,
              summary: `Gespeichert: ${saved.filePath} (${saved.bytesWritten} Bytes).`,
            };
            break;
          }
          case 'export_html': {
            const exported = domStore.exportHtml(args.shellHtml);
            return {
              content: [{ type: 'text' as const, text: `Export bereit: ${exported.suggestedFileName}` }],
              structuredContent: {
                exportedHtml: exported.html,
                suggestedFileName: exported.suggestedFileName,
                docVersion: exported.docVersion,
              },
            };
          }
          case 'stage_drive_export': {
            const staged = domStore.stageDriveExport(args.fileName);
            return {
              content: [{ type: 'text' as const, text: `Drive-Export vorbereitet: ${staged.stagedPath}` }],
              structuredContent: staged,
            };
          }
          case 'replace_text': {
            if (!args.query) return errorResult('Parameter "query" fehlt für replace_text.');
            const res = domStore.replaceText({
              query: args.query,
              replacement: args.replacement ?? '',
              matchCase: args.matchCase,
              wholeWord: args.wholeWord,
              replaceAll: args.replaceAll ?? true,
              occurrenceIndex: args.occurrenceIndex,
            });
            mutation = res.mutation;
            break;
          }
          case 'reset_demo':
            mutation = domStore.resetDemo();
            break;
          case 'clear_focus': {
            const state = domStore.getState();
            const prevFocus = readReferenceFocus(dataDir);
            const nextFocus = writeReferenceFocus(dataDir, {
              seq: prevFocus.seq + 1,
              nodeIds: [],
              updatedAt: Date.now(),
            });
            const att = attentionStore.syncDocVersion(state.docVersion);
            return {
              content: [{ type: 'text' as const, text: 'Text-Fokus aufgehoben.' }],
              structuredContent: {
                focusOnly: true,
                docVersion: state.docVersion,
                title: state.title,
                sourceFile: state.sourceFile,
                canUndo: state.canUndo,
                canRedo: state.canRedo,
                historyIndex: state.historyIndex,
                historyTotal: state.historyTotal,
                maxHistory: MAX_HISTORY,
                reason: 'Text-Fokus aufgehoben.',
                attentionMode: mode || att.mode,
                referenceFocus: nextFocus,
              },
            };
          }
        }

        const att = attentionStore.syncDocVersion(mutation.state.docVersion);
        let referenceFocus = readReferenceFocus(dataDir);
        if (args.command === 'restore_version' && referenceFocus.nodeIds.length > 0) {
          referenceFocus = writeReferenceFocus(dataDir, {
            seq: referenceFocus.seq + 1,
            nodeIds: [],
            updatedAt: Date.now(),
          });
        }
        return buildCanvasPayload(
          mutation,
          mode || att.mode,
          referenceFocus,
          domStore.getChain(),
          args.command === 'rebirth_document' ? { autoOpenSplit: true } : undefined,
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  return { server, domStore, attentionStore };
}

async function main() {
  const dataDir = resolveDataDir(process.argv.slice(2));
  const { server } = createCanvasServer(dataDir);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module;

if (isEntrypoint || process.argv[1]?.endsWith('server.cjs') || process.argv[1]?.endsWith('index.ts')) {
  main().catch((err) => {
    console.error('[live-html-canvas] Fatal startup error:', err);
    process.exit(1);
  });
}
