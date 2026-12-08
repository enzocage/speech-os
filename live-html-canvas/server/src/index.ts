import fs from 'node:fs';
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
import { DomStore, MAX_HISTORY, type MutationResult } from './domStore.js';

export { AttentionStore } from './attentionStore.js';
export { DomStore } from './domStore.js';

export const APP_URI = 'ui://live-html-canvas/browser.html';
const MAX_INLINE_HTML_BYTES = 350_000;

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
) {
  const { state, affectedIds, diff, summary } = result;
  const htmlBytes = Buffer.byteLength(state.bodyHtml, 'utf8');
  const isLarge = htmlBytes > MAX_INLINE_HTML_BYTES;

  return {
    content: [{ type: 'text' as const, text: summary }],
    structuredContent: {
      docVersion: state.docVersion,
      title: state.title,
      sourceFile: state.sourceFile,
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
    },
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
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
        'Öffnet, lädt oder bearbeitet das HTML-Dokument im Side Panel in-place (open, load_html, load_file, save_file, replace_node, insert_after, insert_before, delete_node, undo, redo, reset_demo).',
      inputSchema: {
        action: z
          .enum([
            'open',
            'load_html',
            'load_file',
            'save_file',
            'replace_node',
            'insert_after',
            'insert_before',
            'delete_node',
            'undo',
            'redo',
            'reset_demo',
          ])
          .optional()
          .describe('Auszuführende Aktion (Standard: open).'),
        nodeId: z
          .string()
          .optional()
          .describe('Ziel-Knoten-ID (data-node-id, z. B. "p-4") für Node-Patches.'),
        nodeIds: z
          .array(z.string())
          .optional()
          .describe('Mehrere Knoten-IDs für gebündeltes delete_node in einem Schritt.'),
        html: z
          .string()
          .optional()
          .describe('HTML-Fragment oder vollständiges HTML-Dokument.'),
        filePath: z
          .string()
          .optional()
          .describe('Lokaler Dateipfad für load_file oder save_file.'),
        title: z
          .string()
          .optional()
          .describe('Optionaler Dokumenttitel für load_html.'),
        reason: z
          .string()
          .optional()
          .describe('Kurze Begründung/Beschreibung der Änderung.'),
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
        let mutation: MutationResult;
        switch (action) {
          case 'open':
            mutation = domStore.open();
            break;
          case 'load_html':
            if (!args.html) return errorResult('Parameter "html" fehlt für load_html.');
            mutation = domStore.loadHtml(args.html, args.title);
            break;
          case 'load_file':
            if (!args.filePath) return errorResult('Parameter "filePath" fehlt für load_file.');
            mutation = domStore.loadFile(args.filePath);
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
          case 'reset_demo':
            mutation = domStore.resetDemo();
            break;
          default:
            return errorResult(`Unbekannte Aktion: ${String(action)}`);
        }

        const att = attentionStore.syncDocVersion(mutation.state.docVersion);
        return buildCanvasPayload(mutation, att.mode);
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
        'Liest Gliederung, einzelne/mehrere Knoten oder Suchtreffer aus dem aktuellen HTML-Dokument ohne Side-Panel-Redraw.',
      inputSchema: {
        mode: z
          .enum(['outline', 'node', 'nodes', 'search'])
          .optional()
          .describe('Lesemodus (Standard: outline).'),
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
      return {
        content: [{ type: 'text' as const, text: `Revision ${state.docVersion}` }],
        structuredContent: {
          docVersion: state.docVersion,
          title: state.title,
          sourceFile: state.sourceFile,
          bodyHtml: state.bodyHtml,
          blockCount: state.outline.length,
          canUndo: state.canUndo,
          canRedo: state.canRedo,
          historyIndex: state.historyIndex,
          historyTotal: state.historyTotal,
          maxHistory: MAX_HISTORY,
          highlightIds: [],
          diff: null,
          reason: `Dokument geladen (Revision ${state.docVersion}).`,
          attentionMode: att.mode,
        },
      };
    },
  );

  registerAppTool(
    server,
    'app_ui_command',
    {
      title: 'Canvas UI Command',
      description: 'App-only endpoint for toolbar actions (undo, redo, set_mode, reload_file, save_file, reset_demo).',
      inputSchema: {
        command: z.enum(['undo', 'redo', 'set_mode', 'reload_file', 'save_file', 'reset_demo']),
        mode: z.enum(['delta', 'pure-pointer']).optional(),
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
          case 'set_mode':
            if (args.mode) {
              mode = attentionStore.setMode(args.mode).mode;
            }
            break;
          case 'reload_file': {
            const sourceFile = domStore.getState().sourceFile;
            if (!sourceFile) return errorResult('Keine geladene Datei zum Neuladen vorhanden.');
            mutation = domStore.loadFile(sourceFile);
            break;
          }
          case 'save_file': {
            const saved = domStore.saveFile();
            mutation = {
              state: domStore.getState(),
              affectedIds: [],
              diff: null,
              summary: `Gespeichert in ${path.basename(saved.filePath)}.`,
            };
            break;
          }
          case 'reset_demo':
            mutation = domStore.resetDemo();
            break;
        }

        const att = attentionStore.syncDocVersion(mutation.state.docVersion);
        return buildCanvasPayload(mutation, mode || att.mode);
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
