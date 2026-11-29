/**
 * Export and load all 100 Reonic benchmark evaluations into ClickHouse Cloud.
 *
 * Supports TWO authentication modes from .env:
 *   1. Direct SQL HTTP: CLICKHOUSE_HOST + CLICKHOUSE_PASSWORD (+ optional CLICKHOUSE_USER/DATABASE)
 *   2. ClickHouse Cloud OpenAPI: CLICKHOUSE_CLOUD_API_KEY + CLICKHOUSE_CLOUD_API_SECRET
 *      (auto-discovers your running Cloud service, ensures Query API binding, and executes DDL + batched inserts)
 *
 * Step 1 (always runs locally): Builds JSONEachRow seed files under clickhouse/seed/:
 *   - eval_scenarios.jsonl (100 rows)
 *   - eval_items.jsonl     (3,076 rows, enriched with Stage-3 local quote verification)
 *   - eval_photo_qa.jsonl  (787 rows)
 *
 * Usage:
 *   node clickhouse/load_evaluations.mjs --export-only
 *   node clickhouse/load_evaluations.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeOfficialChecklist,
  flattenFillableItems,
} from '../app/reonic-checklist.js';
import {
  parseTranscriptSegments,
  verifyQuote,
  checkValueNumbersInWindow,
} from '../app/verify/quoteCheck.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const BENCH_DIR = path.join(ROOT_DIR, 'benchmarks');
const RESULTS_DIR = path.join(BENCH_DIR, 'results');
const SCENARIOS_PATH = path.join(BENCH_DIR, 'scenarios_100.json');
const CHECKLIST_PATH = path.join(ROOT_DIR, 'data_reonic_big_hack', 'checklist.example.en.json');
const TABLES_DIR = path.join(__dirname, 'tables');
const SEED_DIR = path.join(__dirname, 'seed');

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

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function checkFreetextMatch(predVal, exp) {
  const pNorm = normStr(predVal);
  if (!pNorm) return false;
  const eNorm = normStr(exp.expectedValue || '');
  if (eNorm && (pNorm.includes(eNorm) || eNorm.includes(pNorm))) return true;
  const kws = Array.isArray(exp.keywords) ? exp.keywords : [];
  if (kws.length > 0) {
    const hits = kws.filter((k) => pNorm.includes(normStr(k)));
    if (hits.length >= Math.max(1, Math.ceil(kws.length * 0.5))) return true;
  }
  const numsE = (String(exp.expectedValue || '').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.'));
  const numsP = (String(predVal || '').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.'));
  if (numsE.length > 0 && numsE.every((n) => numsP.includes(n))) return true;
  return false;
}

function checkCheckboxExact(predVals, expVals) {
  const pSet = new Set((Array.isArray(predVals) ? predVals : []).map((x) => String(x).trim()));
  const eSet = new Set((Array.isArray(expVals) ? expVals : []).map((x) => String(x).trim()));
  if (pSet.size !== eSet.size) return false;
  for (const v of pSet) {
    if (!eSet.has(v)) return false;
  }
  return true;
}

function formatClickHouseDateTime64(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(d.getTime())) return '2026-11-29 00:00:00.000';
  return d.toISOString().replace('T', ' ').replace('Z', '');
}

function buildRows() {
  const dataset = JSON.parse(fs.readFileSync(SCENARIOS_PATH, 'utf8'));
  const officialChecklist = normalizeOfficialChecklist(
    JSON.parse(fs.readFileSync(CHECKLIST_PATH, 'utf8'))
  );
  const allTemplateItems = flattenFillableItems(officialChecklist);
  const itemMetaById = new Map(allTemplateItems.map((it) => [it.id, it]));

  const scenarioRows = [];
  const itemRows = [];
  const photoQaRows = [];

  for (const sc of dataset.scenarios) {
    const resPath = path.join(RESULTS_DIR, `${sc.id}.json`);
    if (!fs.existsSync(resPath)) continue;
    const pred = JSON.parse(fs.readFileSync(resPath, 'utf8'));
    const gt = sc.groundTruth || {};
    const dom = pred.domains || {};
    const evaluatedAt = formatClickHouseDateTime64(pred.evaluatedAt);
    const parsedSegments = parseTranscriptSegments(sc.transcript || '');

    const expBlkSet = new Set(gt.expectedBlocks || []);
    const predBlkSet = new Set(pred.relevantBlockIds || []);
    const blockExact =
      expBlkSet.size === predBlkSet.size && [...expBlkSet].every((b) => predBlkSet.has(b));

    for (const pq of pred.photoQaPredictions || []) {
      if (pq.defectProb === null || pq.defectProb === undefined) continue;
      const gtDef = pq.gtIsDefect ? 1 : 0;
      const prDef = pq.predIsDefect ? 1 : 0;
      photoQaRows.push({
        scenario_id: sc.id,
        archetype: sc.archetype || '',
        evaluated_at: evaluatedAt,
        photo_id: String(pq.photoId || ''),
        asset_key: String(pq.assetKey || ''),
        dataset: String(pq.dataset || 'unknown'),
        category: String(pq.category || 'normal'),
        defect_type: String(pq.defect || 'none'),
        gt_is_defect: gtDef,
        pred_is_defect: prDef,
        defect_prob: Number(pq.defectProb || 0),
        qa_correct: gtDef === prDef ? 1 : 0,
      });
    }

    const predById = new Map((pred.results || []).map((r) => [r.itemId, r]));
    let scItemsTotal = 0;
    let scItemsCorrect = 0;
    let scContraPred = 0;

    for (const [itemId, exp] of Object.entries(gt.expectedItems || {})) {
      const meta = itemMetaById.get(itemId);
      if (!meta) continue;
      const pr = predById.get(itemId);
      if (!pr) continue;

      scItemsTotal += 1;
      const expStatus = exp.expectedStatus || 'missing';
      const predStatus = pr.status || 'missing';
      if (predStatus === 'contradiction') scContraPred += 1;

      let itemCorrect = false;
      if (expStatus === 'missing') {
        itemCorrect = predStatus === 'missing';
      } else if (meta.type === 'Radio') {
        const valMatch =
          pr.value === exp.expectedValue ||
          (expStatus === 'contradiction' &&
            (pr.recommendedValue === exp.expectedValue || pr.photoValue === exp.expectedValue));
        itemCorrect = expStatus === 'contradiction' ? predStatus === 'contradiction' && valMatch : valMatch;
      } else if (meta.type === 'Checkbox') {
        itemCorrect = checkCheckboxExact(pr.values, exp.expectedValues);
      } else if (meta.type === 'Freetext') {
        itemCorrect = predStatus !== 'missing' && checkFreetextMatch(pr.value, exp);
      } else if (meta.type === 'Image') {
        const eSet = new Set(exp.expectedPhotoIds || []);
        const pSet = new Set(pr.matchedPhotoIds || []);
        let tp = 0;
        let fp = 0;
        for (const pid of pSet) {
          if (eSet.has(pid)) tp += 1;
          else fp += 1;
        }
        itemCorrect = tp > 0 && fp === 0;
      }
      if (itemCorrect) scItemsCorrect += 1;

      const rawQuote = String(pr.evidenceQuote || pr.spokenReason || '').trim();
      const expectsTranscript = pr.source === 'transcript' || pr.source === 'both';
      const shouldCheckLocal = predStatus !== 'missing' && (expectsTranscript || rawQuote.length > 0);
      let localVerif = null;
      if (shouldCheckLocal) {
        localVerif = verifyQuote(rawQuote, parsedSegments);
        if (localVerif.verified && predStatus !== 'contradiction') {
          const itemVal = meta.type === 'Checkbox' ? pr.values : pr.value;
          const valCheck = checkValueNumbersInWindow(itemVal, localVerif.matchedText);
          if (!valCheck.ok) {
            localVerif = {
              ...localVerif,
              verified: false,
              reason: 'number_mismatch',
              details: valCheck.details,
            };
          }
        }
      }

      const expValStr =
        meta.type === 'Checkbox'
          ? (exp.expectedValues || []).join(', ')
          : meta.type === 'Image'
            ? (exp.expectedPhotoIds || []).join(', ')
            : String(exp.expectedValue || '');
      const predValStr =
        meta.type === 'Checkbox'
          ? (pr.values || []).join(', ')
          : meta.type === 'Image'
            ? (pr.matchedPhotoIds || []).join(', ')
            : String(pr.value || '');

      itemRows.push({
        scenario_id: sc.id,
        archetype: sc.archetype || '',
        subtype: sc.subtype || '',
        language: sc.language || 'en',
        heavy_noise: sc.heavyNoise ? 1 : 0,
        evaluated_at: evaluatedAt,
        item_id: itemId,
        item_title: meta.title || '',
        segment_name: meta.segmentName || '',
        field_type: meta.type || '',
        required: meta.required ? 1 : 0,
        expected_status: expStatus,
        predicted_status: predStatus,
        expected_source: exp.expectedSource || 'none',
        predicted_source: pr.source || 'none',
        is_contradiction_gt: exp.isContradiction || expStatus === 'contradiction' ? 1 : 0,
        is_contradiction_pred: predStatus === 'contradiction' ? 1 : 0,
        item_correct: itemCorrect ? 1 : 0,
        expected_value: expValStr,
        predicted_value: predValStr,
        raw_stage1_confidence: Math.max(0, Math.min(100, Math.round(Number(pr.rawStage1Confidence) || 0))),
        calibrated_confidence: Math.max(0, Math.min(100, Math.round(Number(pr.confidence) || 0))),
        pre_guardrail_confidence: Math.max(0, Math.min(100, Math.round(Number(pr.preGuardrailConfidence) || 0))),
        guardrail_capped: pr.guardrailCapped ? 1 : 0,
        contradiction_prob: Number(pr.contradictionProb || 0),
        missing_prob: Number(pr.missingProb || 0),
        option_valid: pr.groundingChecks?.optionValid === false ? 0 : 1,
        photo_ids_valid: pr.groundingChecks?.photoIdsValid === false ? 0 : 1,
        quote_grounded_legacy: pr.groundingChecks?.quoteGrounded ? 1 : 0,
        quote_overlap_legacy: Number(pr.groundingChecks?.quoteOverlap || 0),
        local_quote_checked: localVerif ? 1 : 0,
        local_quote_verified: localVerif?.verified ? 1 : 0,
        local_quote_reason: localVerif ? localVerif.reason : '',
        local_quote_score: localVerif ? Number(localVerif.score || 0) : 0,
        local_quote_details: localVerif ? String(localVerif.details || '') : '',
        evidence_quote: String(pr.evidenceQuote || ''),
        matched_photo_count: Array.isArray(pr.matchedPhotoIds) ? pr.matchedPhotoIds.length : 0,
      });
    }

    const s1Usage = pred.usage?.stage1 || {};
    const s2Usage = pred.usage?.stage2 || {};
    const s0Usage = pred.usage?.stage0 || {};

    scenarioRows.push({
      scenario_id: sc.id,
      scenario_index: Number(sc.index || 0),
      archetype: sc.archetype || '',
      subtype: sc.subtype || '',
      language: sc.language || 'en',
      heavy_noise: sc.heavyNoise ? 1 : 0,
      customer: sc.customer || '',
      code: sc.code || '',
      evaluated_at: evaluatedAt,
      stage0_ms: Math.round(Number(pred.timingsMs?.stage0Ms || 0)),
      stage1_ms: Math.round(Number(pred.timingsMs?.stage1Ms || 0)),
      stage2_ms: Math.round(Number(pred.timingsMs?.stage2Ms || 0)),
      total_ms: Math.round(Number(pred.timingsMs?.totalMs || 0)),
      stage2_questions: Number(pred.questionCountStage2 || 0),
      stage1_input_tokens: Number(s1Usage.total_input_tokens || s1Usage.input_tokens || 0),
      stage1_output_tokens: Number(s1Usage.total_output_tokens || s1Usage.output_tokens || 0),
      stage1_thought_tokens: Number(s1Usage.total_thought_tokens || 0),
      stage2_input_tokens: Number(s2Usage.total_input_tokens || s2Usage.input_tokens || 0),
      stage2_output_tokens: Number(s2Usage.total_output_tokens || 0) + Number(s0Usage.total_output_tokens || 0),
      gt_pv: gt.pvRelevant ? 1 : 0,
      pred_pv: dom.pvRelevant ? 1 : 0,
      pv_prob: Number(dom.pvProb || 0),
      gt_hp: gt.hpRelevant ? 1 : 0,
      pred_hp: dom.hpRelevant ? 1 : 0,
      hp_prob: Number(dom.hpProb || 0),
      gt_grid: gt.gridRelevant ? 1 : 0,
      pred_grid: dom.gridRelevant ? 1 : 0,
      grid_prob: Number(dom.gridProb || 0),
      block_exact_match: blockExact ? 1 : 0,
      items_total: scItemsTotal,
      items_correct: scItemsCorrect,
      item_accuracy_pct: scItemsTotal > 0 ? Number(((scItemsCorrect / scItemsTotal) * 100).toFixed(2)) : 0,
      photo_count: Array.isArray(sc.photos) ? sc.photos.length : 0,
      contradiction_count: scContraPred,
      summary: String(pred.summary || ''),
    });
  }

  return { scenarioRows, itemRows, photoQaRows };
}

function writeJsonl(filePath, rows) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
}

// =========================================================
// ClickHouse Transport 1: Direct HTTP(S) SQL interface
// =========================================================
function createDirectSqlClient({ host, port, secure, user, password, database }) {
  const cleanHost = host.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const baseUrl = `${secure ? 'https' : 'http'}://${cleanHost.includes(':') ? cleanHost : `${cleanHost}:${port}`}/`;

  async function exec(sql, { format = null, body = null } = {}) {
    const url = new URL(baseUrl);
    if (database) url.searchParams.set('database', database);
    if (body !== null) {
      url.searchParams.set('query', sql);
    } else if (format) {
      url.searchParams.set('default_format', format);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'X-ClickHouse-User': user,
        'X-ClickHouse-Key': password,
        'Content-Type': body !== null ? 'application/x-ndjson; charset=utf-8' : 'text/plain; charset=utf-8',
      },
      body: body !== null ? body : sql,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`ClickHouse HTTP ${res.status}: ${text.slice(0, 500)}`);
    return text;
  }

  return {
    label: `${baseUrl} (db=${database}, user=${user})`,
    execSql: (sql) => exec(sql),
    queryJson: async (sql) => JSON.parse(await exec(`${sql.replace(/;\s*$/, '')} FORMAT JSON`)),
    insertRows: async (table, rows) => {
      const ndjson = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
      await exec(`INSERT INTO ${table} FORMAT JSONEachRow`, { body: ndjson });
    },
  };
}

// =========================================================
// ClickHouse Transport 2: ClickHouse Cloud OpenAPI + Query API
// =========================================================
async function createCloudQueryApiClient({ apiKey, apiSecret, preferredServiceName = '', database = 'default' }) {
  const auth = 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');

  async function mgmt(method, apiPath, jsonBody = null) {
    const res = await fetch(`https://api.clickhouse.cloud/v1${apiPath}`, {
      method,
      headers: {
        Authorization: auth,
        Accept: 'application/json',
        ...(jsonBody ? { 'Content-Type': 'application/json' } : {}),
      },
      body: jsonBody ? JSON.stringify(jsonBody) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Cloud API ${method} ${apiPath} HTTP ${res.status}: ${text.slice(0, 500)}`);
    return text ? JSON.parse(text) : {};
  }

  // 1. Discover organization & running service
  const orgs = (await mgmt('GET', '/organizations')).result || [];
  if (orgs.length === 0) throw new Error('No ClickHouse Cloud organizations found for this API key');

  let chosenOrg = null;
  let chosenSvc = null;
  for (const org of orgs) {
    const svcs = (await mgmt('GET', `/organizations/${org.id}/services`)).result || [];
    for (const s of svcs) {
      if (preferredServiceName && s.name !== preferredServiceName) continue;
      if (!chosenSvc || (s.state === 'running' && chosenSvc.state !== 'running')) {
        chosenOrg = org;
        chosenSvc = s;
      }
    }
  }
  if (!chosenSvc) throw new Error('No ClickHouse Cloud service found for this API key');

  // 2. Find our API key ID & ensure Service Query Endpoint is bound to this API key
  const keysRes = await mgmt('GET', `/organizations/${chosenOrg.id}/keys`);
  const keyObj =
    (keysRes.result || []).find((k) => k.keySuffix && apiKey.endsWith(k.keySuffix)) ||
    (keysRes.result || [])[0];
  const keyId = keyObj?.id || null;

  const candidatePaths = [
    `/organizations/${chosenOrg.id}/services/${chosenSvc.id}/serviceQueryEndpoint`,
    `/organizations/${chosenOrg.id}/services/${chosenSvc.id}/query-endpoint`,
  ];

  let epPath = candidatePaths[0];
  let existingEndpoint = null;
  for (const p of candidatePaths) {
    try {
      const r = await mgmt('GET', p);
      epPath = p;
      existingEndpoint = r.result || null;
      break;
    } catch (err) {
      if (String(err.message).includes('HTTP 404') && !String(err.message).includes('Cannot GET')) {
        // Endpoint path exists, just not configured yet on this service
        epPath = p;
        existingEndpoint = null;
        break;
      }
    }
  }

  const existingKeys = Array.isArray(existingEndpoint?.openApiKeys) ? existingEndpoint.openApiKeys : [];
  const existingRoles = Array.isArray(existingEndpoint?.roles) ? existingEndpoint.roles : [];
  const needsBind =
    !existingEndpoint ||
    (keyId && !existingKeys.includes(keyId)) ||
    !existingRoles.includes('sql_console_admin');

  if (needsBind) {
    const openApiKeys = keyId ? [...new Set([...existingKeys, keyId])] : existingKeys;
    const roles = [...new Set([...existingRoles, 'sql_console_admin'])];
    const payload = {
      roles,
      openApiKeys,
      allowedOrigins: existingEndpoint?.allowedOrigins || '*',
    };
    let bound = null;
    let lastBindErr = null;
    for (const p of [epPath, ...candidatePaths.filter((x) => x !== epPath)]) {
      try {
        bound = (await mgmt('POST', p, payload)).result || null;
        epPath = p;
        break;
      } catch (err) {
        lastBindErr = err;
      }
    }
    if (!bound && lastBindErr) throw lastBindErr;
    existingEndpoint = bound || existingEndpoint;
    console.log(`[clickhouse-cloud] Bound Query API endpoint via ${epPath} on "${chosenSvc.name}" (${chosenSvc.id})`);
  }

  const queryBase =
    existingEndpoint?.url ||
    existingEndpoint?.endpoint ||
    `https://queries.clickhouse.cloud/service/${chosenSvc.id}/run`;

  async function runQueryApi(sql, { format = 'JSON', retries = 2 } = {}) {
    const url = new URL(queryBase);
    url.searchParams.set('format', format);
    if (database) url.searchParams.set('database', database);

    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sql }),
      });
      const text = await res.text();
      if (res.ok) return text;
      lastErr = new Error(`Query API HTTP ${res.status}: ${text.slice(0, 500)}`);
      if (attempt < retries && (res.status === 503 || res.status === 502 || res.status === 504 || res.status === 401)) {
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }
      throw lastErr;
    }
    throw lastErr;
  }

  return {
    label: `ClickHouse Cloud Query API -> ${chosenOrg.name}/${chosenSvc.name} (${chosenSvc.id}, db=${database})`,
    execSql: (sql) => runQueryApi(sql, { format: 'JSON' }),
    queryJson: async (sql) => JSON.parse(await runQueryApi(sql.replace(/;\s*$/, ''), { format: 'JSON' })),
    insertRows: async (table, rows) => {
      // Chunk inserts cleanly so each Query API payload stays well within HTTP body limits
      const CHUNK_SIZE = 250;
      for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
        const chunk = rows.slice(i, i + CHUNK_SIZE);
        const ndjson = chunk.map((r) => JSON.stringify(r)).join('\n');
        await runQueryApi(`INSERT INTO ${table} FORMAT JSONEachRow\n${ndjson}`, { format: 'JSON' });
      }
    },
  };
}

async function main() {
  const exportOnly = process.argv.includes('--export-only');
  const { scenarioRows, itemRows, photoQaRows } = buildRows();

  const scenariosJsonl = path.join(SEED_DIR, 'eval_scenarios.jsonl');
  const itemsJsonl = path.join(SEED_DIR, 'eval_items.jsonl');
  const photoQaJsonl = path.join(SEED_DIR, 'eval_photo_qa.jsonl');

  writeJsonl(scenariosJsonl, scenarioRows);
  writeJsonl(itemsJsonl, itemRows);
  writeJsonl(photoQaJsonl, photoQaRows);

  const localChecked = itemRows.filter((r) => r.local_quote_checked === 1);
  const localVerified = localChecked.filter((r) => r.local_quote_verified === 1).length;
  const localBreakdown = {};
  for (const r of localChecked) {
    localBreakdown[r.local_quote_reason] = (localBreakdown[r.local_quote_reason] || 0) + 1;
  }

  console.log(`[export] Wrote JSONEachRow seed files to ${SEED_DIR}:`);
  console.log(`  - eval_scenarios.jsonl : ${scenarioRows.length} rows`);
  console.log(`  - eval_items.jsonl     : ${itemRows.length} rows (local quote check: ${localVerified}/${localChecked.length} verified, breakdown=${JSON.stringify(localBreakdown)})`);
  console.log(`  - eval_photo_qa.jsonl  : ${photoQaRows.length} rows`);

  if (exportOnly) return;

  const envFile = loadEnv(ENV_PATH);
  const getVar = (k, fallback = '') => process.env[k] || envFile[k] || fallback;

  const database = getVar('CLICKHOUSE_DATABASE', 'default');
  const directHost = getVar('CLICKHOUSE_HOST');
  const directPassword = getVar('CLICKHOUSE_PASSWORD');
  const cloudApiKey = getVar('CLICKHOUSE_CLOUD_API_KEY');
  const cloudApiSecret = getVar('CLICKHOUSE_CLOUD_API_SECRET');

  let client = null;
  if (directHost && directPassword) {
    const port = getVar('CLICKHOUSE_HTTP_PORT', getVar('CLICKHOUSE_PORT', '8443'));
    const secure = String(getVar('CLICKHOUSE_SECURE', port === '8443' ? 'true' : 'false')).toLowerCase() !== 'false';
    const user = getVar('CLICKHOUSE_USER', 'default');
    client = createDirectSqlClient({ host: directHost, port, secure, user, password: directPassword, database });
  } else if (cloudApiKey && cloudApiSecret) {
    client = await createCloudQueryApiClient({
      apiKey: cloudApiKey,
      apiSecret: cloudApiSecret,
      preferredServiceName: getVar('CLICKHOUSE_SERVICE_NAME', ''),
      database,
    });
  } else {
    console.log('\n[clickhouse] No credentials found in .env (set CLICKHOUSE_CLOUD_API_KEY + CLICKHOUSE_CLOUD_API_SECRET, or CLICKHOUSE_HOST + CLICKHOUSE_PASSWORD).');
    return;
  }

  console.log(`\n[clickhouse] Connected via ${client.label}`);

  // 1. Ping
  await client.queryJson('SELECT 1 AS ok');

  // 2. Apply DDL tables
  const ddlFiles = ['eval_scenarios.sql', 'eval_items.sql', 'eval_photo_qa.sql'];
  for (const fname of ddlFiles) {
    const sql = fs.readFileSync(path.join(TABLES_DIR, fname), 'utf8');
    await client.execSql(sql);
    console.log(`[clickhouse] Applied schema: ${fname}`);
  }

  // 3. Truncate & bulk-insert all 3 tables (idempotent)
  const loads = [
    { table: 'eval_scenarios', rows: scenarioRows },
    { table: 'eval_items', rows: itemRows },
    { table: 'eval_photo_qa', rows: photoQaRows },
  ];
  for (const { table, rows } of loads) {
    await client.execSql(`TRUNCATE TABLE IF EXISTS ${table}`);
    await client.insertRows(table, rows);
    console.log(`[clickhouse] Inserted ${rows.length} rows into ${database}.${table}`);
  }

  // 4. Verify row counts & run sample analytical queries
  const counts = await client.queryJson(`
    SELECT 'eval_scenarios' AS tbl, count() AS rows FROM eval_scenarios
    UNION ALL
    SELECT 'eval_items' AS tbl, count() AS rows FROM eval_items
    UNION ALL
    SELECT 'eval_photo_qa' AS tbl, count() AS rows FROM eval_photo_qa
  `);
  console.log('\n[clickhouse] Verified table row counts:');
  for (const row of counts.data || []) {
    console.log(`  - ${row.tbl}: ${row.rows} rows`);
  }

  const byArch = await client.queryJson(`
    SELECT
      archetype,
      count() AS scenarios,
      sum(items_total) AS total_items,
      round(100.0 * sum(items_correct) / sum(items_total), 2) AS accuracy_pct,
      round(avg(total_ms) / 1000.0, 1) AS avg_latency_s
    FROM eval_scenarios
    GROUP BY archetype
    ORDER BY accuracy_pct DESC
    LIMIT 10
  `);
  console.log('\n[clickhouse] Live query — Accuracy by Archetype:');
  for (const r of byArch.data || []) {
    console.log(`  - ${r.archetype}: ${r.accuracy_pct}% (${r.total_items} items across ${r.scenarios} scenarios, avg ${r.avg_latency_s}s)`);
  }

  const quoteVerif = await client.queryJson(`
    SELECT
      local_quote_reason,
      count() AS n_quotes,
      round(100.0 * avg(item_correct), 1) AS item_acc_pct,
      round(avg(local_quote_score), 3) AS avg_f1,
      countIf(quote_grounded_legacy = 1) AS passed_legacy
    FROM eval_items
    WHERE local_quote_checked = 1
    GROUP BY local_quote_reason
    ORDER BY n_quotes DESC
  `);
  console.log('\n[clickhouse] Live query — Local Quote Verification Breakdown:');
  for (const r of quoteVerif.data || []) {
    console.log(`  - ${r.local_quote_reason}: ${r.n_quotes} quotes | item_acc=${r.item_acc_pct}% | avg_f1=${r.avg_f1} | passed_legacy=${r.passed_legacy}`);
  }
}

main().catch((err) => {
  console.error('[clickhouse] Fatal error:', err.message);
  process.exit(1);
});
