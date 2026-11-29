/**
 * Lightweight ClickHouse Cloud Query API CLI helper (zero dependencies).
 * Usage: node clickhouse/query.mjs "SELECT count() FROM eval_items"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

function loadEnv(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[m[1]] = val;
  }
  return vars;
}

const sql = process.argv.slice(2).join(' ').trim();
if (!sql) {
  console.error('Usage: node clickhouse/query.mjs "<SQL>"');
  process.exit(2);
}

const env = loadEnv(ENV_PATH);
const key = process.env.CLICKHOUSE_CLOUD_API_KEY || env.CLICKHOUSE_CLOUD_API_KEY || '';
const secret = process.env.CLICKHOUSE_CLOUD_API_SECRET || env.CLICKHOUSE_CLOUD_API_SECRET || '';
const database = process.env.CLICKHOUSE_DATABASE || env.CLICKHOUSE_DATABASE || 'default';
if (!key || !secret) {
  console.error('Missing CLICKHOUSE_CLOUD_API_KEY / CLICKHOUSE_CLOUD_API_SECRET in .env');
  process.exit(1);
}

const auth = 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64');

async function mgmtGet(p) {
  const res = await fetch(`https://api.clickhouse.cloud/v1${p}`, {
    headers: { Authorization: auth, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Cloud API HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

const orgs = (await mgmtGet('/organizations')).result || [];
let svc = null;
for (const org of orgs) {
  const svcs = (await mgmtGet(`/organizations/${org.id}/services`)).result || [];
  svc = svcs.find((s) => s.state === 'running') || svcs[0];
  if (svc) break;
}
if (!svc) throw new Error('No ClickHouse Cloud service found');

const url = new URL(`https://queries.clickhouse.cloud/service/${svc.id}/run`);
url.searchParams.set('format', 'JSON');
url.searchParams.set('database', database);
url.searchParams.set('max_execution_time', '30');

const res = await fetch(url, {
  method: 'POST',
  headers: { Authorization: auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ sql }),
});
const text = await res.text();
if (!res.ok) throw new Error(`Query API HTTP ${res.status}: ${text.slice(0, 500)}`);

const parsed = JSON.parse(text);
console.log(JSON.stringify({ rows: parsed.rows, data: parsed.data }, null, 2));
