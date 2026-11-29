import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'extra_images');

function getGeminiApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return '';
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = raw.trim().match(/^GEMINI_API_KEY\s*=\s*(.*)$/);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

function extractImage(data) {
  if (data?.output_image?.data) return data.output_image.data;
  const steps = Array.isArray(data?.steps) ? data.steps : Array.isArray(data?.outputs) ? data.outputs : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.type === 'image' && s?.data) return s.data;
    if (s?.type === 'model_output' && Array.isArray(s.content)) {
      const img = s.content.find((c) => c?.type === 'image' && c?.data);
      if (img) return img.data;
    }
  }
  return null;
}

const SPECS = [
  {
    filename: 'flat_clay_tile_closeup.jpg',
    title: 'Smooth Anthracite Flat Interlocking Roof Tiles (Flachziegel)',
    slotId: '8386b490-4831-4fd2-b8b1-2b2029872d15',
    tileType: 'Flat tile',
    prompt:
      'Authentic realistic smartphone field-inspection close-up photograph taken from a ladder looking at smooth dark anthracite flat interlocking German clay roof tiles (Flachziegel / Glattziegel) near a zinc gutter on a modern German house. Overcast even daylight, crisp texture, completely flat rectangular tile courses with clean straight lines, no text, no watermarks.',
  },
  {
    filename: 'red_pantile_closeup.jpg',
    title: 'Traditional Curved Red Clay Pantiles (Hohlpfanne)',
    slotId: '8386b490-4831-4fd2-b8b1-2b2029872d15',
    tileType: 'Pantile',
    prompt:
      'Authentic realistic smartphone field-inspection close-up photograph from a ladder looking at traditional S-curved terracotta red clay pantiles (Hohlpfanne) along the eave of a classic Northern German house. Natural overcast daylight, sharp focus on the sweeping S-wave clay tile profiles and slight natural weathering, no text, no watermarks.',
  },
  {
    filename: 'digital_meter_280_feedin.jpg',
    title: 'Digital Bidirectional Electricity Meter Showing OBIS 2.8.0 Feed-In Reading',
    slotId: '05b94107-b12a-45c5-9682-a538d7f8a6e4',
    ocr: '2.8.0 · 12,408.3 kWh · 1EMH0012345678',
    prompt:
      'Sharp straight-on smartphone macro photograph of a modern white German bidirectional digital eHZ electricity meter mounted inside a clean white cellar meter cabinet. Zero flash glare, crisp readable grey LCD display clearly showing "2.8.0" on the left and "12408.3 kWh" in large black digital digits, plus a printed black-and-white serial barcode label below reading "1EMH0012345678". Even cellar LED illumination, realistic field photo.',
  },
  {
    filename: 'power_of_attorney_vollmacht_sample.jpg',
    title: 'Signed German Grid Registration Power of Attorney (Vollmacht with IBAN/BIC)',
    slotId: 'c53e0089-f574-4d16-87e6-12e4046ac946',
    ocr: 'Vollmacht · IBAN DE89 3704 0044 0532 0130 00 · BIC COBADEFFXXX',
    prompt:
      'Realistic overhead smartphone scan photograph of a clean white A4 German printed form resting on a light oak wooden kitchen table. Header reads "Vollmacht zur Netzanmeldung (PV / Wärmepumpe)". Printed form fields cleanly filled in dark ink: "Kontoinhaber: Max Mustermann", "Bank: Sparkasse Musterstadt", "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", "Datum: 28.11.2026", with a realistic handwritten blue ballpoint pen signature on the signature line at the bottom. Natural indoor daylight, crisp and legible.',
  },
];

async function generateOne(spec, apiKey) {
  const outPath = path.join(OUT_DIR, spec.filename);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 20000) {
    console.log(`[cached] ${spec.filename}`);
    return { ...spec, path: outPath, status: 'cached' };
  }
  const t0 = Date.now();
  const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      model: 'gemini-nano-banana-2.1',
      input: [{ type: 'user_input', content: [{ type: 'text', text: spec.prompt }] }],
      store: false,
      response_format: {
        type: 'image',
        mime_type: 'image/jpeg',
        image_size: '1K',
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${spec.filename}: HTTP ${res.status} ${data?.error?.message || ''}`);
  }
  const b64 = extractImage(data);
  if (!b64) throw new Error(`${spec.filename}: no image returned`);
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`[generated] ${spec.filename} (${elapsed}s)`);
  return { ...spec, path: outPath, status: 'generated', elapsed_s: Number(elapsed) };
}

async function main() {
  const apiKey = getGeminiApiKey();
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY in .env');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const results = await Promise.all(SPECS.map((s) => generateOne(s, apiKey)));
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(results, null, 2));
  console.log(`Done: ${results.length} extra images ready.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
