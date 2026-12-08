import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function main() {
  try {
    // Drain stdin cleanly if provided.
    fs.readFileSync(0, 'utf8');
  } catch {
    // ignore
  }

  try {
    const pluginDataDir =
      process.env.PLUGIN_DATA || path.resolve(__dirname, '..', '.live-html-canvas-data');
    const statusPath = path.join(pluginDataDir, 'agent_status.json');
    fs.mkdirSync(pluginDataDir, { recursive: true });
    const tmpPath = `${statusPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ busy: false, since: Date.now() }), 'utf8');
    fs.renameSync(tmpPath, statusPath);
  } catch {
    // Fail-open on Stop hook.
  }

  process.stdout.write('{}');
}

main();
