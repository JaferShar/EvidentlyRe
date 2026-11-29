/**
 * Generates 100 diverse, realistic, ground-truth-annotated Reonic h360Offer
 * field appraisal scenarios utilizing 100% of our 252 produced site images:
 *   - 100 german_cellars (50 normal, 25 obstacle, 25 bad_lighting)
 *   - 100 german_rooftops_drone (50 normal, 25 obstacle, 25 bad_lighting)
 *   - 48 Hackathon Images (electrical, roof, heating, exterior, penetrations, solar_thermal)
 *   - 4 benchmarks/extra_images (flat tile, pantile, meter 2.8.0, power of attorney)
 *
 * Exactly 10 curated scenarios are flagged `showcaseInServer: true` for server UI integration.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Official Reonic h360Offer UUID constants
const ID = {
  // PV: Basic customer info
  PV_SIZE: '6c27d96c-a094-4a04-a792-66b929c22029',
  PV_SMART_EMS: 'b5e75f13-f2fc-4213-8877-e749616d3f8e',
  PV_TIMELINE: '9e6950c6-70b7-4121-acb7-f4a348826585',
  PV_COMPETING: 'b9ff8b42-c19f-4c29-977e-0a5eaaf41984',
  PV_WISHES: '3a610b58-00e9-4a9f-8250-dfde30075803',
  // PV: Building & scaffolding
  PV_HERITAGE: 'e38f2040-5ad2-462f-8bc6-6a44b1dc9762',
  PV_OWNERSHIP: 'f2e029d6-2700-460b-b79b-1c1789c52e39',
  PV_SCAFFOLD_OK: 'bd6aa2b7-d067-4bd8-8f8b-f002d9411e13',
  PV_SCAFFOLD_PHOTO: 'b3d365c5-3e1b-44f1-a790-d3f8cb089a81',
  PV_BUILDING_NOTES: 'c492d8da-7a50-4054-b0ee-6a3420847abf',
  // PV: Roof planning
  PV_ROOF_COVER_PHOTO: '842e9534-7f80-452a-b4af-4f8159b44e9a',
  PV_ROOF_NOCOVER_PHOTO: 'c917b002-098d-4a22-bc66-b1846b33a641',
  PV_ROOF_PITCH: 'faf31360-166e-49e0-b2e1-0448c2138fc5',
  PV_TILE_TYPE: 'd9a11fbf-48f0-41ce-a06a-4ff3ad12a64b',
  PV_TILE_PHOTO: '8386b490-4831-4fd2-b8b1-2b2029872d15',
  // PV: Meter cabinet
  PV_CABINET_PHOTO: '9b1143a1-f60c-4c6a-8344-c20a9f6817ee',
  PV_CABINET_REPLACE: '9e18fc3f-02f8-4064-bc94-9179ee9393de',
  PV_METER_NUM: 'adf45a2f-3f33-4c4f-a737-c1ea25e40034',
  // HP: Basic planning
  HP_HOT_WATER: 'b4da743f-5a00-4b3f-b8d5-2a2760ad8a3a',
  HP_SOLAR_THERMAL: '1de0a7b5-efbc-484b-8b99-b7894753754a',
  HP_SOLAR_THERMAL_PHOTO: '4a8e978c-35ba-49ef-b311-dc0b423a03d7',
  HP_HOT_WATER_NOTES: 'aeea755f-d220-41f8-9175-f22d35fbc349',
  // HP: Indoor technical feasibility
  HP_CURR_HEATING_PHOTO: 'a154952f-5a94-4b6b-b528-904b8e5683f7',
  HP_NAMEPLATE_PHOTO: '02baa8c8-cfca-40e3-a872-f7e2c1b1221e',
  HP_PASSAGE_DIMS: '4de79312-09c1-4786-af04-56ff91d32a12',
  HP_INDOOR_LOC_PHOTO: '7715652d-e2de-475b-9653-781ce74620f3',
  HP_WALL_PEN_IN_PHOTO: '409f7ad8-414c-4014-9461-a28450eae8d7',
  HP_INDOOR_NOTES: 'f2efc498-c270-4a19-8943-9f390c5c98c6',
  // HP: Outdoor technical feasibility
  HP_OUTDOOR_LOC_PHOTO: 'aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9',
  HP_WALL_PEN_OUT_PHOTO: '5dd345d5-89fc-4db5-a60c-31599a7fdf5c',
  HP_NEIGHBOR_DIST: 'a2aa5384-bca5-49f5-8528-3055955fa440',
  HP_OUTDOOR_NOTES: 'ba7ef50f-a44a-41ce-8ed4-09bac0bfbce0',
  // Grid PV
  GPV_DOB: '04111cdb-40ae-4417-a193-33ded8e28e7d',
  GPV_14A: '5b22bc4f-0c46-4db2-acca-80a4c1ad48a5',
  GPV_CTRL_BOX: 'f44ea8c2-194d-4f0a-acb8-e9c93513b6d4',
  GPV_EXISTING_PV: '0c08e347-ba0f-481b-875a-622e45450818',
  GPV_EXISTING_PV_DET: 'f730f804-c238-4e42-aa2e-a58745297225',
  GPV_METER_NUM: '02312763-1094-45f4-89a8-7df62a843f2e',
  GPV_METER_LOC: '28e68255-1c6f-4cec-93a1-f13444060f26',
  GPV_MERGED_NUMS: '4e92c68d-178d-421d-bfe0-e730784e6feb',
  GPV_PROP_TYPE: '95a7efc3-2acd-4307-a42a-d973f618f6bc',
  GPV_MERGE_METERS: 'bbb6898c-dffd-44d9-8e06-a42e5643d9de',
  GPV_METER_CHANGE: 'c72e7218-9c14-4299-84a9-f85a80aee8dc',
  GPV_METER_180_PHOTO: '2541a74d-d6fb-4c29-b866-1a159bdac688',
  GPV_METER_280_PHOTO: '05b94107-b12a-45c5-9682-a538d7f8a6e4',
  GPV_HAK_PHOTO: '2dd18f63-5bfd-474b-81d0-f7a8f4ebc287',
  GPV_POA_PHOTO: 'c53e0089-f574-4d16-87e6-12e4046ac946',
  GPV_QA_CHECK: '148134d0-069e-402e-8098-3799af32c279',
  // Grid HP
  GHP_DOB: '6e3005da-1499-4a57-91de-79d6f15719b5',
  GHP_14A: '493519fa-c6eb-463f-bc3b-1585317f8716',
  GHP_CTRL_BOX: '562091a5-de37-4c4a-93a9-500f85b53a52',
  GHP_METER_NUM: '8d990f28-3dc4-43fc-9476-e34b06c5bb4f',
  GHP_METER_LOC: '56a5c6e3-8b48-4181-9015-1ba7b54b6282',
  GHP_APPLY_METER: '3f99f655-a4fe-4fc8-87d0-411c9d5083c7',
  GHP_METER_180_PHOTO: '8725cdfd-dd2a-4a6f-8de6-a927291132ab',
  GHP_POA_PHOTO: 'ddae4772-80e2-452f-b0a7-d32d8fc084e9',
  GHP_QA_CHECK: '025b3032-678d-4113-828c-ac733e37f1cf',
};

// Deterministic seeded PRNG (Mulberry32)
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = makeRng(20261129);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];

// Load all image manifests
const cellarManifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'german_cellars', 'manifest.json'), 'utf8'));
const rooftopManifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'german_rooftops_drone', 'manifest.json'), 'utf8'));
const hackSandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT_DIR, 'data-explorer', 'dataset.js'), 'utf8'), hackSandbox);
const hackathonImages = hackSandbox.window.HACK_DATA.images;

const extraManifestPath = path.join(__dirname, 'extra_images', 'manifest.json');
const extraImages = fs.existsSync(extraManifestPath)
  ? JSON.parse(fs.readFileSync(extraManifestPath, 'utf8'))
  : [
      { filename: 'flat_clay_tile_closeup.jpg', title: 'Smooth Anthracite Flat Interlocking Roof Tiles (Flachziegel)', slotId: ID.PV_TILE_PHOTO, tileType: 'Flat tile' },
      { filename: 'red_pantile_closeup.jpg', title: 'Traditional Curved Red Clay Pantiles (Hohlpfanne)', slotId: ID.PV_TILE_PHOTO, tileType: 'Pantile' },
      { filename: 'digital_meter_280_feedin.jpg', title: 'Digital Bidirectional Electricity Meter Showing OBIS 2.8.0 Feed-In Reading', slotId: ID.GPV_METER_280_PHOTO, ocr: '2.8.0 · 12,408.3 kWh · 1EMH0012345678' },
      { filename: 'power_of_attorney_vollmacht_sample.jpg', title: 'Signed German Grid Registration Power of Attorney (Vollmacht with IBAN/BIC)', slotId: ID.GPV_POA_PHOTO, ocr: 'Vollmacht · IBAN DE89 3704 0044 0532 0130 00 · BIC COBADEFFXXX' },
    ];

// Normalize all 252 images into unified asset records
function inferCellarSlot(entry) {
  const f = entry.filename.toLowerCase();
  const t = entry.title.toLowerCase();
  if (f.includes('typenschild') || f.includes('nameplate')) return { slotId: ID.HP_NAMEPLATE_PHOTO, kind: 'nameplate' };
  if (f.includes('two_digital_ehz') || f.includes('flash_glare_digital_meter') || f.includes('flash_glare_ferraris') || f.includes('defocus_blur_meter_closeup')) {
    return { slotId: ID.GPV_METER_180_PHOTO, kind: 'meter_180', altSlotId: ID.GHP_METER_180_PHOTO };
  }
  if (f.includes('zaehlerschrank') || f.includes('meter_board') || f.includes('meter_bank') || f.includes('ferraris') || f.includes('subpanel') || f.includes('zaehler') || f.includes('breaker') || f.includes('meter_cabinet') || f.includes('meter_panel') || f.includes('meter_room') || f.includes('electrical_wall') || f.includes('glossy_cabinet') || t.includes('meter')) {
    return {
      slotId: ID.PV_CABINET_PHOTO,
      kind: f.includes('old_') || f.includes('ferraris') || f.includes('wooden') ? 'cabinet_legacy' : 'cabinet_modern',
    };
  }
  if (f.includes('hak') || f.includes('hausanschluss')) return { slotId: ID.GPV_HAK_PHOTO, kind: 'hak' };
  if (f.includes('boiler') || f.includes('gas_therme') || f.includes('oil_tank') || f.includes('pellet') || f.includes('wood_gasification') || f.includes('burner') || f.includes('solar_thermal_pump')) {
    return { slotId: ID.HP_CURR_HEATING_PHOTO, kind: f.includes('solar_thermal') ? 'solar_thermal_indoor' : 'boiler' };
  }
  if (f.includes('penetration') || f.includes('core_drill') || f.includes('wall_thickness')) {
    return { slotId: ID.HP_WALL_PEN_IN_PHOTO, kind: 'wall_pen_in' };
  }
  return { slotId: ID.HP_INDOOR_LOC_PHOTO, kind: 'indoor_space' };
}

function inferRooftopSlot(entry) {
  const f = entry.filename.toLowerCase();
  const t = entry.title.toLowerCase();
  const isUnusableCover =
    entry.category !== 'normal' ||
    f.includes('eternit') ||
    f.includes('reetdach') ||
    f.includes('ivy') ||
    f.includes('tarp') ||
    f.includes('snow');
  let tileGuess = 'Frankfurt pan tile';
  if (f.includes('biberschwanz') || f.includes('franconia')) tileGuess = 'Beaver tail';
  else if (f.includes('flat_') || f.includes('bitumen') || f.includes('sedum') || f.includes('pvc') || f.includes('standing_seam') || f.includes('trapezoidal') || f.includes('sawtooth') || f.includes('slate') || f.includes('eternit') || f.includes('reetdach')) tileGuess = 'Other';
  else if (f.includes('anthracite') || f.includes('modern_neubau') || f.includes('passive_house')) tileGuess = 'Flat tile';
  else if (f.includes('red_tiles') || f.includes('terracotta') || f.includes('clay') || f.includes('swabian') || f.includes('franken') || f.includes('brandenburg')) tileGuess = 'Pantile';

  const hasSolarThermal = f.includes('solar_thermal');
  const hasExistingPv = f.includes('existing_pv');
  const isHeritage = f.includes('half_timbered') || f.includes('altstadt') || f.includes('mansard') || f.includes('reetdach') || f.includes('gruenderzeit');
  let propType = 'Single-family house';
  if (f.includes('multi_family') || f.includes('apartment') || f.includes('gruenderzeit')) propType = 'Multi-family house';
  else if (f.includes('duplex') || f.includes('doppelhaus') || f.includes('semidetached') || f.includes('reihenhaus') || f.includes('townhouse')) propType = 'Semi-detached house';
  else if (f.includes('barn') || f.includes('bauernhof') || f.includes('horse_barn')) propType = 'Barn';

  return {
    slotId: hasSolarThermal
      ? ID.HP_SOLAR_THERMAL_PHOTO
      : isUnusableCover && (f.includes('oak') || f.includes('spruce') || f.includes('walnut') || f.includes('birch') || f.includes('eternit') || f.includes('tarp') || f.includes('ivy') || f.includes('snow') || f.includes('shadow'))
        ? ID.PV_ROOF_NOCOVER_PHOTO
        : ID.PV_ROOF_COVER_PHOTO,
    tileGuess,
    hasSolarThermal,
    hasExistingPv,
    isHeritage,
    propType,
    isShadedOrBlocked: f.includes('oak') || f.includes('spruce') || f.includes('walnut') || f.includes('birch') || f.includes('shadow') || f.includes('power_lines') || f.includes('neighbor_gable') || f.includes('crane'),
    isDefect: entry.category !== 'normal',
  };
}

const cellars = cellarManifest.map((c) => {
  const info = inferCellarSlot(c);
  return {
    assetKey: `cellar:${c.category}/${c.filename}`,
    dataset: 'cellars',
    category: c.category,
    defect: c.defect || 'none',
    url: `/assets/cellars/${c.category}/${c.filename}`,
    gtTitle: c.title,
    ...info,
  };
});

const rooftops = rooftopManifest.map((r) => {
  const info = inferRooftopSlot(r);
  return {
    assetKey: `rooftop:${r.category}/${r.filename}`,
    dataset: 'rooftops',
    category: r.category,
    defect: r.defect || 'none',
    url: `/assets/rooftops/${r.category}/${r.filename}`,
    gtTitle: r.title,
    region: r.region || 'Germany',
    ...info,
  };
});

const hackMap = new Map();
const hackAssets = hackathonImages.map((h) => {
  const partToSlot = {
    '806a352f-7026-44bc-9101-d8dc8f9bd449': ID.PV_SCAFFOLD_PHOTO,
    '842e9534-7f80-452a-b4af-4f8159b44e9a': ID.PV_ROOF_COVER_PHOTO,
    'c917b002-098d-4a22-bc66-b1846b33a641': ID.PV_ROOF_NOCOVER_PHOTO,
    'a21f5534-2048-4635-9a47-4786677b58da': ID.PV_TILE_PHOTO,
    'fc1b7bf0-dd6a-4ac6-9c5e-d78966699ce5': ID.PV_CABINET_PHOTO,
    '755742a1-44b7-4967-87e8-8d4a28a44bd9': ID.HP_SOLAR_THERMAL_PHOTO,
    'a154952f-5a94-4b6b-b528-904b8e5683f7': ID.HP_CURR_HEATING_PHOTO,
    '30ec4aa4-f3d4-4958-adc6-c342358069c9': ID.HP_INDOOR_LOC_PHOTO,
    '7f133743-6191-4ac3-8edb-3cdb1310937b': ID.HP_WALL_PEN_IN_PHOTO,
    '1d850399-40ad-4972-ac1e-cdada9ff973c': ID.HP_OUTDOOR_LOC_PHOTO,
    '401c890e-5d90-461d-98ee-d9b7073abbb9': ID.HP_WALL_PEN_OUT_PHOTO,
    '99f5a523-c637-4204-a0f9-2b7cf5a1cb3f': ID.GPV_METER_180_PHOTO,
    'd9ccf6b2-9ec7-43bb-b41a-c7a26471bcd0': ID.GPV_HAK_PHOTO,
  };
  const rec = {
    filename: h.filename,
    assetKey: `hackathon:${h.filename}`,
    dataset: 'hackathon',
    category: h.quality === 'poor' ? 'bad_lighting' : h.quality === 'fair' ? 'obstacle' : 'normal',
    defect: h.quality === 'poor' ? (h.redFlags[0] || 'poor_quality') : 'none',
    url: `/assets/photos/${h.filename}`,
    gtTitle: h.title,
    hackCategory: h.category,
    subcategory: h.subcategory,
    slotId: partToSlot[h.slotPartId] || ID.PV_ROOF_COVER_PHOTO,
    quality: h.quality,
    qualityNote: h.qualityNote,
    redFlags: h.redFlags || [],
    readableText: h.readableText || '',
    description: h.description || '',
    shortCode: h.shortCode,
  };
  hackMap.set(h.filename, rec);
  return rec;
});

const extraAssets = extraImages.map((e) => ({
  assetKey: `extra:${e.filename}`,
  dataset: 'extra',
  category: 'normal',
  defect: 'none',
  url: `/assets/benchmark-photos/${e.filename}`,
  gtTitle: e.title,
  slotId: e.slotId,
  tileType: e.tileType || null,
  ocr: e.ocr || '',
}));

// Pools for round-robin coverage so ALL 252 images get used!
const usedAssetKeys = new Set();
function makeCycle(arr) {
  let idx = 0;
  return {
    next() {
      const item = arr[idx % arr.length];
      idx += 1;
      usedAssetKeys.add(item.assetKey);
      return item;
    },
    list: arr,
    remainingUnused() {
      return arr.filter((x) => !usedAssetKeys.has(x.assetKey));
    },
  };
}

const pools = {
  rooftopNormal: makeCycle(rooftops.filter((r) => r.category === 'normal')),
  rooftopObstacle: makeCycle(rooftops.filter((r) => r.category === 'obstacle')),
  rooftopBadLight: makeCycle(rooftops.filter((r) => r.category === 'bad_lighting')),
  cellarNormal: makeCycle(cellars.filter((c) => c.category === 'normal')),
  cellarObstacle: makeCycle(cellars.filter((c) => c.category === 'obstacle')),
  cellarBadLight: makeCycle(cellars.filter((c) => c.category === 'bad_lighting')),
  cellarNormalCabinetsModern: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'cabinet_modern')),
  cellarNormalCabinetsLegacy: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'cabinet_legacy')),
  cellarNormalBoilers: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'boiler')),
  cellarNormalSpaces: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'indoor_space')),
  cellarNormalNameplates: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'nameplate')),
  cellarNormalHaks: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'hak')),
  cellarNormalMeters: makeCycle(cellars.filter((c) => c.category === 'normal' && c.kind === 'meter_180')),
  hackLegacyCab: makeCycle(hackAssets.filter((h) => h.subcategory?.includes('Legacy Meter Cabinet'))),
  hackModernCab: makeCycle(hackAssets.filter((h) => h.subcategory?.includes('Modern Meter Cabinet'))),
  hackMetersGood: makeCycle(hackAssets.filter((h) => h.slotId === ID.GPV_METER_180_PHOTO && h.quality === 'good')),
  hackMetersBad: makeCycle(hackAssets.filter((h) => h.slotId === ID.GPV_METER_180_PHOTO && h.quality === 'poor')),
  hackHaks: makeCycle(hackAssets.filter((h) => h.slotId === ID.GPV_HAK_PHOTO)),
  hackTiles: makeCycle([
    ...hackAssets.filter((h) => h.slotId === ID.PV_TILE_PHOTO),
    ...extraAssets.filter((e) => e.slotId === ID.PV_TILE_PHOTO),
  ]),
  hackScaffoldGood: makeCycle(hackAssets.filter((h) => h.filename === 'Gemini_Generated_Image_pg4729pg4729pg47.jpeg' || h.filename === 'Gemini_Generated_Image_boe3nlboe3nlboe3.jpeg')),
  hackScaffoldBad: makeCycle(hackAssets.filter((h) => h.filename === 'Gemini_Generated_Image_63anpk63anpk63an.jpeg' || h.filename === 'Gemini_Generated_Image_fyapcnfyapcnfyap.jpeg')),
  hackOutdoorGood: makeCycle(hackAssets.filter((h) => ['Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg', 'Gemini_Generated_Image_boe3nlboe3nlboe3.jpeg', 'Gemini_Generated_Image_qodve7qodve7qodv.jpeg'].includes(h.filename))),
  hackWallPenIn: makeCycle(hackAssets.filter((h) => h.slotId === ID.HP_WALL_PEN_IN_PHOTO)),
  hackWallPenOut: makeCycle(hackAssets.filter((h) => h.slotId === ID.HP_WALL_PEN_OUT_PHOTO)),
  hackSolarThermal: makeCycle(hackAssets.filter((h) => h.slotId === ID.HP_SOLAR_THERMAL_PHOTO)),
  hackBoilers: makeCycle(hackAssets.filter((h) => h.slotId === ID.HP_CURR_HEATING_PHOTO)),
  hackIndoorLoc: makeCycle(hackAssets.filter((h) => h.slotId === ID.HP_INDOOR_LOC_PHOTO)),
  hackRoofs: makeCycle(hackAssets.filter((h) => h.hackCategory === 'roof' && h.slotId !== ID.PV_TILE_PHOTO)),
  extraMeter280: extraAssets.find((e) => e.filename === 'digital_meter_280_feedin.jpg'),
  extraPoa: extraAssets.find((e) => e.filename === 'power_of_attorney_vollmacht_sample.jpg'),
  extraFlatTile: extraAssets.find((e) => e.filename === 'flat_clay_tile_closeup.jpg'),
  extraPantile: extraAssets.find((e) => e.filename === 'red_pantile_closeup.jpg'),
};

// Realistic German homeowners, addresses, consultants
const FIRST_NAMES = [
  'Peter', 'Sabine', 'Rolf', 'Katrin', 'Thomas', 'Anja', 'Michael', 'Claudia', 'Stefan', 'Petra',
  'Markus', 'Ulrike', 'Jürgen', 'Monika', 'Andreas', 'Heike', 'Wolfgang', 'Birgit', 'Frank', 'Susanne',
  'Dieter', 'Martina', 'Klaus', 'Bettina', 'Matthias', 'Karin', 'Christian', 'Gisela', 'Uwe', 'Andrea',
  'Holger', 'Gabriele', 'Rainer', 'Silke', 'Bernd', 'Kerstin', 'Dirk', 'Tanja', 'Volker', 'Daniela',
];
const LAST_NAMES = [
  'Becker', 'Fischer', 'Hoffmann', 'Weber', 'Schneider', 'Wagner', 'Schäfer', 'Koch', 'Richter', 'Klein',
  'Wolf', 'Schröder', 'Neumann', 'Schwarz', 'Zimmermann', 'Braun', 'Krüger', 'Hofmann', 'Hartmann', 'Lange',
  'Schmitt', 'Werner', 'Schmitz', 'Krause', 'Meier', 'Lehmann', 'Schmid', 'Schulze', 'Maier', 'Köhler',
  'Herrmann', 'König', 'Walter', 'Mayer', 'Huber', 'Kaiser', 'Fuchs', 'Peters', 'Lang', 'Scholz',
  'Möller', 'Weiß', 'Jung', 'Hahn', 'Schubert', 'Vogel', 'Friedrich', 'Keller', 'Günther', 'Frank',
];
const STREETS = [
  'Lindenallee', 'Birkenweg', 'Kastanienstraße', 'Sonnenweg', 'Ahornstraße', 'Eichenring', 'Buchenweg',
  'Gartenstraße', 'Mühlenweg', 'Schulstraße', 'Bergstraße', 'Wiesenweg', 'Feldstraße', 'Am Hang',
  'Kirchplatz', 'Hauptstraße', 'Parkstraße', 'Seestraße', 'Waldweg', 'Mozartstraße', 'Goethestraße',
  'Schillerstraße', 'Beethovenweg', 'Kiefernweg', 'Erlenweg',
];
const CITIES = [
  ['14469', 'Potsdam'], ['14532', 'Kleinmachnow'], ['14163', 'Berlin-Zehlendorf'], ['13353', 'Berlin-Mitte'],
  ['80992', 'München'], ['81545', 'München-Harlaching'], ['70597', 'Stuttgart'], ['72074', 'Tübingen'],
  ['22391', 'Hamburg'], ['50935', 'Köln'], ['40489', 'Düsseldorf'], ['60431', 'Frankfurt am Main'],
  ['65193', 'Wiesbaden'], ['30625', 'Hannover'], ['04155', 'Leipzig'], ['01309', 'Dresden'],
  ['90491', 'Nürnberg'], ['79104', 'Freiburg'], ['48149', 'Münster'], ['24105', 'Kiel'],
];
const CONSULTANTS = ['Lukas Meyer', 'Sarah Lindner', 'Jonas Brandt', 'Elena Vogt', 'Tobias Kramer'];

const PV_SIZES = [
  { opt: '< 5 kWp', phraseEn: 'a small 4.2 kWp solar setup', phraseDe: 'eine kleine 4,2 kWp Photovoltaikanlage' },
  { opt: '5-7 kWp', phraseEn: 'around 6 kWp of solar panels', phraseDe: 'etwa 6 kWp Photovoltaik auf dem Dach' },
  { opt: '7-10 kWp', phraseEn: 'roughly 8.5 to 9 kWp of solar', phraseDe: 'ungefähr 8,5 bis 9 kWp Solarleistung' },
  { opt: '10-15 kWp', phraseEn: 'around 12 kWp of solar on the roof', phraseDe: 'rund 12 kWp PV-Anlage auf dem Dach' },
  { opt: 'As much as possible', phraseEn: 'as much solar as fits on the roof — fill every usable square meter', phraseDe: 'so viel Photovoltaik wie möglich — das Dach komplett voll machen' },
];
const TIMELINES = [
  { opt: 'As soon as possible', phraseEn: 'as soon as possible', phraseDe: 'so schnell wie möglich' },
  { opt: 'In 2-3 months', phraseEn: 'in 2 to 3 months', phraseDe: 'in 2 bis 3 Monaten' },
  { opt: 'In 4-6 months', phraseEn: 'in about 4 to 6 months', phraseDe: 'in etwa 4 bis 6 Monaten' },
  { opt: 'In 6-12 months', phraseEn: 'in 6 to 12 months, sometime next autumn', phraseDe: 'in 6 bis 12 Monaten, irgendwann im Herbst' },
];
const DISTANCES = [
  { opt: 'Detached (> 50 m)', phraseEn: 'over 60 meters away from the nearest neighbor — completely detached', phraseDe: 'über 60 Meter vom nächsten Nachbarhaus entfernt, völlig freistehend' },
  { opt: '20-50 m', phraseEn: 'roughly 30 meters from the neighboring building', phraseDe: 'ungefähr 30 Meter zum Nachbargebäude' },
  { opt: '10-20 m', phraseEn: 'about 14 meters from the neighbor house', phraseDe: 'etwa 14 Meter bis zum Nachbarhaus' },
  { opt: '5-10 m', phraseEn: 'about 7 meters from the neighbor wall', phraseDe: 'circa 7 Meter Abstand zum Nachbargebäude' },
  { opt: '< 5 m', phraseEn: 'only about 3.2 meters from the neighbor boundary wall', phraseDe: 'nur rund 3,2 Meter vom Nachbargebäude entfernt' },
];

const SMALL_TALK_LINES = [
  '[00:12] Consultant: Thanks for the espresso, really great roast!',
  '[00:24] Homeowner: Glad you like it, we get the beans from a little roastery down by the market.',
  '[00:39] Homeowner: Careful with the golden retriever — Bruno is super friendly, he just loves greeting visitors.',
  '[00:52] Consultant: Haha, no worries at all! Lovely hydrangeas you have along the front path.',
  '[01:08] Homeowner: My wife spent the whole spring replanting those beds after the late frost in April.',
  '[01:21] Consultant: Yeah, the weather this year has been wild — sunny one day, pouring the next.',
  '[02:55] Homeowner: By the way, did you have trouble finding parking? The street sweepers were out this morning.',
  '[03:10] Consultant: Parked right around the corner, super easy.',
  '[05:44] Homeowner: Mind your head on the cellar doorframe, my grandfather built this house back when people were shorter.',
  '[06:02] Consultant: Good call, I always watch the beam on 1950s cellars.',
];

function makeMeterNumber(idx) {
  const prefixes = ['1EMH00', '1EBZ01', '1ISK00', '1LOG00', '1ESY11', '1HAG02'];
  const p = prefixes[idx % prefixes.length];
  const num = String(10482910 + idx * 7919).slice(0, 8);
  return `${p}${num}`;
}

function makeDob(idx) {
  const day = String(1 + ((idx * 7) % 28)).padStart(2, '0');
  const mon = String(1 + ((idx * 5) % 12)).padStart(2, '0');
  const yr = 1952 + ((idx * 3) % 36);
  return `${day}.${mon}.${yr}`;
}

function getTileTypeFromAsset(asset) {
  if (!asset) return 'Frankfurt pan tile';
  if (asset.tileType) return asset.tileType;
  if (asset.assetKey.includes('n3dyrx') || asset.assetKey.includes('qsucfr')) return 'Beaver tail';
  if (asset.assetKey.includes('ud0zlw') || asset.assetKey.includes('x5hset')) return 'Frankfurt pan tile';
  return asset.tileGuess || 'Frankfurt pan tile';
}

function makePhotoEntry(asset, localIdx, slotIdOverride = null, { isQaDefect = false, extraTags = [] } = {}) {
  const slotId = slotIdOverride || asset.slotId;
  const qa = isQaDefect || asset.category !== 'normal' ? 'fail' : 'pass';
  return {
    id: `ph-${localIdx}`,
    // IMPORTANT: Keep `title` neutral/realistic so benchmark does NOT leak ground-truth labels via filename/title!
    title: `IMG_${String(1000 + localIdx * 17).slice(-4)}.jpg`,
    displayTitle: asset.gtTitle,
    url: asset.url,
    assetKey: asset.assetKey,
    dataset: asset.dataset,
    category: asset.category,
    defect: asset.defect || 'none',
    expectedSlotId: slotId,
    qa,
    qaNote:
      qa === 'fail'
        ? `Defective field photo (${asset.category}: ${asset.defect || asset.gtTitle})`
        : `Clear field photo: ${asset.gtTitle}`,
    tags: [...extraTags, ...(asset.redFlags || [])].slice(0, 4),
  };
}

/**
 * Helper to create one complete scenario with transcript, photos, and exact ground truth.
 */
function buildScenario(cfg) {
  const idx = cfg.index;
  const first = FIRST_NAMES[idx % FIRST_NAMES.length];
  const last = LAST_NAMES[(idx * 3 + 7) % LAST_NAMES.length];
  const street = STREETS[(idx * 5 + 2) % STREETS.length];
  const houseNo = 3 + ((idx * 11) % 88);
  const [zip, city] = CITIES[idx % CITIES.length];
  const consultant = CONSULTANTS[idx % CONSULTANTS.length];
  const customer = `${idx % 3 === 0 ? 'Dr. ' : idx % 2 === 0 ? 'Mr. & Mrs. ' : ''}${first} ${last}`;
  const address = `${street} ${houseNo}, ${zip} ${city}`;
  const code = `REO-2026-${String(500 + idx).padStart(4, '0')}`;

  const {
    archetype,
    subtype = 'standard',
    language = 'en',
    includePv = true,
    includeHp = true,
    includeGrid = true,
    contradictionKind = null,
    missingFields = [],
    photoDefectMode = null,
    heavyNoise = false,
    showcaseInServer = false,
    showcaseTag = '',
  } = cfg;

  const missingSet = new Set(missingFields);
  const isDe = language === 'de';
  const isBi = language === 'bilingual';

  const pvSize = PV_SIZES[idx % PV_SIZES.length];
  const timeline = TIMELINES[(idx + 1) % TIMELINES.length];
  const smartEms = idx % 4 === 0 ? 'No' : 'Yes';
  const competing = idx % 3 === 0 ? 'Yes' : 'No';
  const ownership = idx % 7 === 0 ? 'Owner only' : idx % 13 === 0 ? 'Not the owner' : 'Owner and primary residence';
  const meterNum = makeMeterNumber(idx);
  const meterNum2 = makeMeterNumber(idx + 50);
  const dob = makeDob(idx);
  const enwg = idx % 3 === 0 ? 'Module 2' : 'Module 1';
  const ctrlBox = idx % 4 === 0 ? 'Relay contact' : 'EEBUS (digital)';
  const meterLoc = idx % 2 === 0 ? 'Cellar under stairs' : 'Basement utility hallway';
  const roofPitch = `${22 + (idx % 24)}°`;
  const passageW = 78 + (idx % 22);
  const passageH = 188 + (idx % 20);
  const dist = DISTANCES[idx % DISTANCES.length];
  const hotWaterOptions =
    idx % 3 === 0
      ? ['Hot water storage tank', 'Instantaneous water heater']
      : idx % 5 === 0
        ? ['Instantaneous water heater']
        : ['Hot water storage tank'];

  // Pick visual assets based on archetype & pools
  const photos = [];
  let phSeq = 1;
  const addPhoto = (asset, slotOverride = null, opts = {}) => {
    if (!asset) return null;
    usedAssetKeys.add(asset.assetKey);
    const p = makePhotoEntry(asset, phSeq++, slotOverride, opts);
    photos.push(p);
    return p;
  };

  // Determine key visual truths
  let roofAsset = null;
  let roofNoCoverAsset = null;
  let tileAsset = null;
  let scaffoldAsset = null;
  let cabinetAsset = null;
  let boilerAsset = null;
  let nameplateAsset = null;
  let indoorLocAsset = null;
  let outdoorLocAsset = null;
  let wallPenInAsset = null;
  let wallPenOutAsset = null;
  let solarThermalAsset = null;
  let meter180Asset = null;
  let meter280Asset = null;
  let hakAsset = null;
  let poaAsset = null;

  let actualCabinetReplace = 'No';
  let actualTileType = 'Frankfurt pan tile';
  let actualScaffoldOk = 'Yes';
  let actualSolarThermal = 'No';
  let actualExistingPv = 'No';
  let actualHeritage = 'No';
  let actualPropType = 'Single-family house';
  let actualMergeMeters = 'No';
  let actualMeterChange = 'No';

  // ---- Select photos per archetype ----
  if (includePv) {
    if (contradictionKind === 'roof_shading') {
      roofNoCoverAsset = idx % 2 === 0 ? hackMap.get('Gemini_Generated_Image_2ev91n2ev91n2ev9.jpeg') : pools.rooftopObstacle.next();
      roofAsset = pools.rooftopNormal.next();
    } else if (photoDefectMode === 'rooftop_obstacle') {
      roofAsset = pools.rooftopObstacle.next();
    } else if (photoDefectMode === 'rooftop_bad_light') {
      roofAsset = pools.rooftopBadLight.next();
    } else if (subtype === 'asbestos_roof') {
      roofNoCoverAsset = hackMap.get('Gemini_Generated_Image_j2dsl7j2dsl7j2ds.jpeg');
      roofAsset = pools.rooftopNormal.next();
    } else if (subtype === 'heritage_fachwerk') {
      roofAsset = rooftopManifest.find((r) => r.filename.includes('half_timbered'))
        ? rooftops.find((r) => r.assetKey.includes('half_timbered'))
        : pools.rooftopNormal.next();
      scaffoldAsset = hackMap.get('Gemini_Generated_Image_qonin4qonin4qoni.jpeg');
      actualHeritage = 'Yes';
    } else if (subtype === 'existing_pv_array') {
      roofAsset = hackMap.get('Gemini_Generated_Image_1q04fs1q04fs1q04.jpeg');
      actualExistingPv = 'Yes';
    } else if (subtype === 'multi_family_bank') {
      roofAsset = rooftops.find((r) => r.assetKey.includes('multi_family_hip')) || pools.rooftopNormal.next();
      actualPropType = 'Multi-family house';
    } else {
      roofAsset = pools.rooftopNormal.next();
      if (roofAsset.propType) actualPropType = roofAsset.propType;
      if (roofAsset.isHeritage) actualHeritage = 'Yes';
      if (roofAsset.hasExistingPv) actualExistingPv = 'Yes';
    }

    // Tile photo
    if (!missingSet.has(ID.PV_TILE_PHOTO)) {
      if (contradictionKind === 'tile_type') {
        tileAsset = idx % 3 === 0
          ? hackMap.get('Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg')
          : idx % 3 === 1
            ? hackMap.get('Gemini_Generated_Image_n3dyrxn3dyrxn3dy.jpeg')
            : pools.extraFlatTile;
      } else {
        tileAsset = pools.hackTiles.next();
      }
      actualTileType = getTileTypeFromAsset(tileAsset);
    } else {
      actualTileType = roofAsset?.tileGuess || 'Frankfurt pan tile';
    }

    // Scaffolding photo
    if (!missingSet.has(ID.PV_SCAFFOLD_PHOTO)) {
      if (contradictionKind === 'scaffolding_hazard') {
        scaffoldAsset = hackMap.get('Gemini_Generated_Image_63anpk63anpk63an.jpeg');
        actualScaffoldOk = 'No';
      } else if (photoDefectMode === 'scaffold_qa_fail') {
        scaffoldAsset = hackMap.get('Gemini_Generated_Image_fyapcnfyapcnfyap.jpeg');
        actualScaffoldOk = 'Yes';
      } else if (!scaffoldAsset) {
        scaffoldAsset = pools.hackScaffoldGood.next();
      }
    }

    // Meter cabinet photo
    if (!missingSet.has(ID.PV_CABINET_PHOTO)) {
      if (contradictionKind === 'cabinet_age') {
        cabinetAsset = idx % 2 === 0 ? pools.hackLegacyCab.next() : pools.cellarNormalCabinetsLegacy.next();
        actualCabinetReplace = 'Yes';
        actualMeterChange = 'Yes';
      } else if (contradictionKind === 'existing_pv_or_meters') {
        cabinetAsset = idx % 2 === 0
          ? hackMap.get('Gemini_Generated_Image_jjtt1yjjtt1yjjtt.jpeg')
          : cellars.find((c) => c.assetKey.includes('modern_ferraris_and_smart_meter_mix')) || pools.cellarNormalCabinetsLegacy.next();
        actualCabinetReplace = 'Yes';
        actualMergeMeters = 'Yes';
        actualMeterChange = 'Yes';
      } else if (photoDefectMode === 'cellar_obstacle') {
        cabinetAsset = pools.cellarObstacle.next();
        actualCabinetReplace = 'Not sure';
      } else if (photoDefectMode === 'cellar_bad_light') {
        cabinetAsset = pools.cellarBadLight.next();
        actualCabinetReplace = 'Not sure';
      } else if (subtype === 'multi_family_bank') {
        cabinetAsset = cellars.find((c) => c.assetKey.includes('multi_family_meter_bank')) || pools.cellarNormalCabinetsModern.next();
        actualCabinetReplace = 'No';
      } else {
        const useLegacy = idx % 5 === 1;
        cabinetAsset = useLegacy ? pools.cellarNormalCabinetsLegacy.next() : pools.cellarNormalCabinetsModern.next();
        actualCabinetReplace = useLegacy ? 'Yes' : 'No';
        actualMeterChange = useLegacy ? 'Yes' : 'No';
      }
    }
  }

  if (includeHp) {
    // Solar thermal check
    if (contradictionKind === 'solar_thermal') {
      solarThermalAsset = idx % 2 === 0
        ? pools.hackSolarThermal.next()
        : rooftops.find((r) => r.assetKey.includes('solar_thermal')) || pools.hackSolarThermal.next();
      actualSolarThermal = 'Yes';
    } else if (subtype === 'solar_thermal_decoy' || idx % 4 === 2) {
      solarThermalAsset = pools.hackSolarThermal.next();
      actualSolarThermal = 'Yes';
    }

    // Current heating boiler
    if (!missingSet.has(ID.HP_CURR_HEATING_PHOTO)) {
      if (photoDefectMode === 'cellar_obstacle' && !includePv) {
        boilerAsset = pools.cellarObstacle.next();
      } else if (photoDefectMode === 'cellar_bad_light' && !includePv) {
        boilerAsset = pools.cellarBadLight.next();
      } else if (subtype === 'kitchen_boiler') {
        boilerAsset = hackMap.get('Gemini_Generated_Image_y6e1xey6e1xey6e1.jpeg');
      } else {
        boilerAsset = idx % 2 === 0 ? pools.cellarNormalBoilers.next() : pools.hackBoilers.next();
      }
    }

    // Nameplate
    if (!missingSet.has(ID.HP_NAMEPLATE_PHOTO) && (idx % 3 === 0 || archetype === 'clean_full')) {
      nameplateAsset = pools.cellarNormalNameplates.next();
    }

    // Indoor location
    if (!missingSet.has(ID.HP_INDOOR_LOC_PHOTO)) {
      indoorLocAsset = idx % 2 === 0 ? pools.cellarNormalSpaces.next() : pools.hackIndoorLoc.next();
    }

    // Wall penetrations (keep photo count <= 6 per scenario for speed & realism)
    if (!missingSet.has(ID.HP_WALL_PEN_IN_PHOTO) && !includePv) {
      wallPenInAsset = pools.hackWallPenIn.next();
    }
    if (!missingSet.has(ID.HP_OUTDOOR_LOC_PHOTO)) {
      outdoorLocAsset = pools.hackOutdoorGood.next();
    }
    if (!missingSet.has(ID.HP_WALL_PEN_OUT_PHOTO) && !includePv) {
      wallPenOutAsset = pools.hackWallPenOut.next();
    }
  }

  if (includeGrid) {
    if (!missingSet.has(ID.GPV_METER_180_PHOTO) && !missingSet.has(ID.GHP_METER_180_PHOTO)) {
      if (photoDefectMode === 'meter_glare') {
        meter180Asset = idx % 2 === 0
          ? hackMap.get('Gemini_Generated_Image_dojgfxdojgfxdojg.jpeg')
          : cellars.find((c) => c.assetKey.includes('bad_lighting_01_flash_glare')) || pools.cellarBadLight.next();
      } else if (includePv && !includeHp) {
        meter180Asset = idx % 2 === 0 ? pools.hackMetersGood.next() : pools.cellarNormalMeters.next();
      } else if (!includePv && includeHp) {
        meter180Asset = pools.hackMetersGood.next();
      }
    }
    if (includePv && idx % 6 === 0 && !missingSet.has(ID.GPV_METER_280_PHOTO)) {
      meter280Asset = pools.extraMeter280;
    }
    if (includePv && idx % 5 === 0 && !missingSet.has(ID.GPV_HAK_PHOTO)) {
      hakAsset = idx % 2 === 0 ? pools.hackHaks.next() : pools.cellarNormalHaks.next();
    }
    if (idx % 7 === 0 && !missingSet.has(ID.GPV_POA_PHOTO) && !missingSet.has(ID.GHP_POA_PHOTO)) {
      poaAsset = pools.extraPoa;
    }
  }

  // Register selected photos (cap cleanly at 5-6 photos per scenario)
  const pRoof = addPhoto(roofAsset, ID.PV_ROOF_COVER_PHOTO);
  const pRoofNoCover = addPhoto(roofNoCoverAsset, ID.PV_ROOF_NOCOVER_PHOTO);
  const pTile = addPhoto(tileAsset, ID.PV_TILE_PHOTO);
  const pScaffold = addPhoto(scaffoldAsset, ID.PV_SCAFFOLD_PHOTO);
  const pCabinet = addPhoto(cabinetAsset, ID.PV_CABINET_PHOTO);
  const pSolarThermal = addPhoto(solarThermalAsset, ID.HP_SOLAR_THERMAL_PHOTO);
  const pBoiler = addPhoto(boilerAsset, ID.HP_CURR_HEATING_PHOTO);
  const pNameplate = addPhoto(nameplateAsset, ID.HP_NAMEPLATE_PHOTO);
  const pIndoor = addPhoto(indoorLocAsset, ID.HP_INDOOR_LOC_PHOTO);
  const pWallIn = addPhoto(wallPenInAsset, ID.HP_WALL_PEN_IN_PHOTO);
  const pOutdoor = addPhoto(outdoorLocAsset, ID.HP_OUTDOOR_LOC_PHOTO);
  const pWallOut = addPhoto(wallPenOutAsset, ID.HP_WALL_PEN_OUT_PHOTO);
  const pMeter180 = addPhoto(meter180Asset, includePv ? ID.GPV_METER_180_PHOTO : ID.GHP_METER_180_PHOTO);
  const pMeter280 = addPhoto(meter280Asset, ID.GPV_METER_280_PHOTO);
  const pHak = addPhoto(hakAsset, ID.GPV_HAK_PHOTO);
  const pPoa = addPhoto(poaAsset, includePv ? ID.GPV_POA_PHOTO : ID.GHP_POA_PHOTO);

  // ---- Build realistic transcript & exact ground truth ----
  const lines = [];
  const expectedItems = {};
  let sec = 15;
  const ts = () => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    sec += 18 + (idx % 12);
    return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}]`;
  };

  if (heavyNoise) {
    lines.push(...SMALL_TALK_LINES.slice(0, 6));
    sec = 100;
  }

  // Opening / Scope declaration
  if (includePv && includeHp) {
    lines.push(
      isDe
        ? `${ts()} Berater: Guten Tag ${customer}, heute schauen wir uns das Haus für eine neue Photovoltaikanlage und eine Wärmepumpe an.`
        : isBi
          ? `${ts()} Consultant: Hallo ${customer}, today we are doing the site appraisal for both Photovoltaik (PV) and a new Wärmepumpe (heat pump).`
          : `${ts()} Consultant: Hello ${customer}, today we're assessing your home for both a rooftop solar PV system and a new heat pump.`
    );
  } else if (includePv && !includeHp) {
    lines.push(
      isDe
        ? `${ts()} Hausbesitzer: Wir möchten nur eine Photovoltaikanlage aufs Dach — keine Wärmepumpe, unsere Heizung bleibt.`
        : `${ts()} Homeowner: We only want a rooftop solar PV system — no heat pump at all, we are keeping our existing heating.`
    );
  } else if (!includePv && includeHp) {
    lines.push(
      isDe
        ? `${ts()} Hausbesitzer: Wir wollen nur eine Wärmepumpe als Ersatz für den alten Kessel — keine PV-Anlage aufs Dach.`
        : `${ts()} Homeowner: We only want a heat pump to replace our old boiler — definitely no PV solar panels on the roof.`
    );
  }

  // PV dialogue & ground truth
  if (includePv) {
    if (!missingSet.has(ID.PV_SIZE)) {
      const smartPhrase = isDe
        ? (smartEms === 'Yes' ? 'mit intelligentem Energiemanagement' : 'ohne smartes Energiemanagement')
        : (smartEms === 'Yes' ? 'with smart energy management' : 'without smart energy management');
      lines.push(
        isDe
          ? `${ts()} Hausbesitzer: Wir wünschen uns ${pvSize.phraseDe}, ${smartPhrase}.`
          : `${ts()} Homeowner: We're aiming for ${pvSize.phraseEn}, ${smartPhrase}.`
      );
      expectedItems[ID.PV_SIZE] = {
        expectedStatus: 'auto_filled',
        expectedValue: pvSize.opt,
        expectedSource: 'transcript',
        keywords: [pvSize.opt.split(' ')[0].toLowerCase(), 'kwp', 'solar', 'possible', 'möglich'],
      };
      if (!missingSet.has(ID.PV_SMART_EMS)) {
        expectedItems[ID.PV_SMART_EMS] = {
          expectedStatus: 'auto_filled',
          expectedValue: smartEms,
          expectedSource: 'transcript',
          keywords: ['smart', 'energiemanagement', 'management'],
        };
      }
    } else {
      expectedItems[ID.PV_SIZE] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      if (!missingSet.has(ID.PV_SMART_EMS)) {
        lines.push(`${ts()} Homeowner: ${smartEms === 'Yes' ? 'Yes, we definitely want smart energy management.' : 'No, we do not need smart energy management.'}`);
        expectedItems[ID.PV_SMART_EMS] = { expectedStatus: 'auto_filled', expectedValue: smartEms, expectedSource: 'transcript', keywords: ['smart', 'management'] };
      } else {
        expectedItems[ID.PV_SMART_EMS] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      }
    }

    if (!missingSet.has(ID.PV_TIMELINE)) {
      const compPhrase = isDe
        ? (competing === 'Yes' ? 'Wir haben bereits ein Konkurrenzangebot vorliegen.' : 'Wir haben noch kein anderes Angebot eingeholt.')
        : (competing === 'Yes' ? 'We already received one competing quote.' : 'We have not requested any competing offer yet.');
      lines.push(
        isDe
          ? `${ts()} Hausbesitzer: Die Umsetzung soll ${timeline.phraseDe} erfolgen. ${compPhrase}`
          : `${ts()} Homeowner: We would like to carry out the project ${timeline.phraseEn}. ${compPhrase}`
      );
      expectedItems[ID.PV_TIMELINE] = { expectedStatus: 'auto_filled', expectedValue: timeline.opt, expectedSource: 'transcript', keywords: [timeline.opt.toLowerCase().slice(0, 6), 'month', 'monat', 'soon', 'schnell'] };
      expectedItems[ID.PV_COMPETING] = { expectedStatus: 'auto_filled', expectedValue: competing, expectedSource: 'transcript', keywords: ['competing', 'offer', 'quote', 'angebot', 'konkurrenz'] };
    } else {
      expectedItems[ID.PV_TIMELINE] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      expectedItems[ID.PV_COMPETING] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    // Heritage & ownership
    if (!missingSet.has(ID.PV_HERITAGE)) {
      const ownText =
        ownership === 'Owner and primary residence'
          ? (isDe ? 'Wir sind Eigentümer und wohnen selbst hier als Hauptwohnsitz' : 'We own the house and live here as our primary residence')
          : ownership === 'Owner only'
            ? (isDe ? 'Ich bin Eigentümer, aber das Haus ist vermietet' : 'I own the property as a landlord, not my primary residence')
            : (isDe ? 'Wir sind Mieter, nicht Eigentümer' : 'We are tenants, not the owner of the building');
      const herText =
        actualHeritage === 'Yes'
          ? (isDe ? 'und das Gebäude steht unter Denkmalschutz.' : 'and yes, the building is heritage-listed.')
          : (isDe ? 'und das Gebäude steht nicht unter Denkmalschutz.' : 'and no, it is not heritage-listed.');
      lines.push(`${ts()} ${isDe ? 'Hausbesitzer' : 'Homeowner'}: ${ownText}, ${herText}`);
      expectedItems[ID.PV_HERITAGE] = { expectedStatus: 'auto_filled', expectedValue: actualHeritage, expectedSource: 'transcript', keywords: ['heritage', 'denkmalschutz', 'listed'] };
      expectedItems[ID.PV_OWNERSHIP] = { expectedStatus: 'auto_filled', expectedValue: ownership, expectedSource: 'transcript', keywords: ['own', 'eigentümer', 'primary', 'hauptwohnsitz', 'tenant', 'mieter'] };
    } else {
      expectedItems[ID.PV_HERITAGE] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      expectedItems[ID.PV_OWNERSHIP] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    // Scaffolding (possible contradiction!)
    if (contradictionKind === 'scaffolding_hazard') {
      lines.push(
        `${ts()} Homeowner: The side yard is completely flat and open, so putting up scaffolding along the facade will be super easy — yes, no problem at all.`
      );
      expectedItems[ID.PV_SCAFFOLD_OK] = {
        expectedStatus: 'contradiction',
        expectedValue: 'No',
        spokenClaim: 'Yes',
        photoTruth: 'No',
        isContradiction: true,
        contradictionType: 'scaffolding_hazard',
        expectedSource: 'both',
        keywords: ['scaffolding', 'flat', 'slope', 'conservatory', 'rubble'],
      };
    } else if (!missingSet.has(ID.PV_SCAFFOLD_OK)) {
      lines.push(
        isDe
          ? `${ts()} Berater: Ein Gerüst lässt sich problemlos auf dem flachen Seitenweg aufstellen. Die Dachneigung beträgt ${roofPitch}.`
          : `${ts()} Consultant: Scaffolding can easily be put up along the clear side access. Measured roof pitch is ${roofPitch}.`
      );
      expectedItems[ID.PV_SCAFFOLD_OK] = {
        expectedStatus: 'auto_filled',
        expectedValue: actualScaffoldOk,
        expectedSource: pScaffold ? 'both' : 'transcript',
        keywords: ['scaffolding', 'gerüst'],
      };
      expectedItems[ID.PV_ROOF_PITCH] = {
        expectedStatus: 'auto_filled',
        expectedValue: roofPitch,
        expectedSource: 'transcript',
        keywords: [roofPitch.replace('°', '')],
      };
    } else {
      expectedItems[ID.PV_SCAFFOLD_OK] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      expectedItems[ID.PV_ROOF_PITCH] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    if (pScaffold) {
      expectedItems[ID.PV_SCAFFOLD_PHOTO] = {
        expectedStatus: 'auto_filled',
        expectedPhotoIds: [pScaffold.id],
        expectedSource: 'photo',
        hasPhotoDefect: pScaffold.qa === 'fail',
        defectType: pScaffold.defect,
      };
    } else {
      expectedItems[ID.PV_SCAFFOLD_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    // Roof surfaces & shading contradiction
    if (contradictionKind === 'roof_shading') {
      lines.push(
        `${ts()} Homeowner: Our main roof slope gets full unobstructed sun all afternoon — zero trees or shading anywhere near the roof.`
      );
      if (pRoof) {
        expectedItems[ID.PV_ROOF_COVER_PHOTO] = {
          expectedStatus: 'auto_filled',
          expectedPhotoIds: [pRoof.id],
          expectedSource: 'photo',
          hasPhotoDefect: pRoof.qa === 'fail',
          defectType: pRoof.defect,
        };
      }
      if (pRoofNoCover) {
        expectedItems[ID.PV_ROOF_NOCOVER_PHOTO] = {
          expectedStatus: 'contradiction',
          expectedPhotoIds: [pRoofNoCover.id],
          isContradiction: true,
          contradictionType: 'roof_shading',
          expectedSource: 'both',
          keywords: ['tree', 'shade', 'shading', 'oak', 'canopy', 'wires'],
        };
      }
    } else {
      if (pRoof) {
        expectedItems[ID.PV_ROOF_COVER_PHOTO] = {
          expectedStatus: 'auto_filled',
          expectedPhotoIds: [pRoof.id],
          expectedSource: 'photo',
          hasPhotoDefect: pRoof.qa === 'fail',
          defectType: pRoof.defect,
        };
      } else {
        expectedItems[ID.PV_ROOF_COVER_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
      }
      if (pRoofNoCover) {
        expectedItems[ID.PV_ROOF_NOCOVER_PHOTO] = {
          expectedStatus: 'auto_filled',
          expectedPhotoIds: [pRoofNoCover.id],
          expectedSource: 'photo',
          hasPhotoDefect: pRoofNoCover.qa === 'fail',
          defectType: pRoofNoCover.defect,
        };
      } else {
        expectedItems[ID.PV_ROOF_NOCOVER_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
      }
    }

    // Tile type (possible contradiction!)
    if (contradictionKind === 'tile_type') {
      const wrongTile =
        actualTileType === 'Frankfurt pan tile'
          ? 'Beaver tail'
          : actualTileType === 'Beaver tail'
            ? 'Flat tile'
            : 'Beaver tail';
      lines.push(
        `${ts()} Homeowner: The roof is definitely covered with classic ${wrongTile} roof tiles — the builder told us so.`
      );
      expectedItems[ID.PV_TILE_TYPE] = {
        expectedStatus: 'contradiction',
        expectedValue: actualTileType,
        spokenClaim: wrongTile,
        photoTruth: actualTileType,
        isContradiction: true,
        contradictionType: 'tile_type',
        expectedSource: 'both',
        keywords: [wrongTile.toLowerCase().split(' ')[0], actualTileType.toLowerCase().split(' ')[0]],
      };
    } else if (!missingSet.has(ID.PV_TILE_TYPE)) {
      if (pTile) {
        expectedItems[ID.PV_TILE_TYPE] = {
          expectedStatus: 'auto_filled',
          expectedValue: actualTileType,
          expectedSource: 'photo',
          keywords: [actualTileType.toLowerCase().split(' ')[0]],
        };
      } else {
        lines.push(`${ts()} Consultant: Roof tiles are ${actualTileType}.`);
        expectedItems[ID.PV_TILE_TYPE] = {
          expectedStatus: 'auto_filled',
          expectedValue: actualTileType,
          expectedSource: 'transcript',
          keywords: [actualTileType.toLowerCase().split(' ')[0]],
        };
      }
    } else {
      expectedItems[ID.PV_TILE_TYPE] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    if (pTile) {
      expectedItems[ID.PV_TILE_PHOTO] = {
        expectedStatus: 'auto_filled',
        expectedPhotoIds: [pTile.id],
        expectedSource: 'photo',
        hasPhotoDefect: pTile.qa === 'fail',
        defectType: pTile.defect,
      };
    } else {
      expectedItems[ID.PV_TILE_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    // Meter cabinet (possible contradiction!)
    if (pCabinet) {
      expectedItems[ID.PV_CABINET_PHOTO] = {
        expectedStatus: 'auto_filled',
        expectedPhotoIds: [pCabinet.id],
        expectedSource: 'photo',
        hasPhotoDefect: pCabinet.qa === 'fail',
        defectType: pCabinet.defect,
      };
    } else {
      expectedItems[ID.PV_CABINET_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (contradictionKind === 'cabinet_age') {
      lines.push(
        isDe
          ? `${ts()} Hausbesitzer: Unser Zählerschrank wurde erst 2018 modernisiert — er ist völlig aktuell und muss definitiv nicht ausgetauscht werden.`
          : `${ts()} Homeowner: Our meter cabinet was modernized in 2018 — it is completely up to date and definitely does not need replacing.`
      );
      expectedItems[ID.PV_CABINET_REPLACE] = {
        expectedStatus: 'contradiction',
        expectedValue: 'Yes',
        spokenClaim: 'No',
        photoTruth: 'Yes',
        isContradiction: true,
        contradictionType: 'cabinet_age',
        expectedSource: 'both',
        keywords: ['cabinet', 'zählerschrank', 'modern', 'replace', 'ferraris', 'wood', 'porcelain'],
      };
    } else if (contradictionKind === 'existing_pv_or_meters') {
      lines.push(
        `${ts()} Homeowner: We have just one single modern meter in a brand-new cabinet — no replacement or meter merging needed at all.`
      );
      expectedItems[ID.PV_CABINET_REPLACE] = {
        expectedStatus: 'contradiction',
        expectedValue: 'Yes',
        spokenClaim: 'No',
        photoTruth: 'Yes',
        isContradiction: true,
        contradictionType: 'existing_pv_or_meters',
        expectedSource: 'both',
        keywords: ['single', 'cabinet', 'ferraris', 'dual', 'two meters', 'replace'],
      };
    } else if (!missingSet.has(ID.PV_CABINET_REPLACE)) {
      if (photoDefectMode === 'cellar_obstacle' || photoDefectMode === 'cellar_bad_light') {
        lines.push(`${ts()} Consultant: I tried to snap the meter cabinet in the cellar, let's check if it's clear enough to judge replacement.`);
        expectedItems[ID.PV_CABINET_REPLACE] = {
          expectedStatus: 'auto_filled',
          expectedValue: 'Not sure',
          expectedSource: 'photo',
          hasPhotoDefect: true,
          defectType: pCabinet?.defect,
        };
      } else {
        lines.push(
          actualCabinetReplace === 'Yes'
            ? (isDe ? `${ts()} Berater: Der alte Zählerschrank mit Ferraris-Zähler muss nach VDE-AR-N 4100 ersetzt werden.` : `${ts()} Consultant: This legacy meter cabinet with old fuses needs replacing to meet VDE-AR-N 4100.`)
            : (isDe ? `${ts()} Berater: Der moderne weiße Zählerschrank hat genug Reserveplatz — kein Austausch nötig.` : `${ts()} Consultant: The modern white meter cabinet has ample reserve space — no replacement needed.`)
        );
        expectedItems[ID.PV_CABINET_REPLACE] = {
          expectedStatus: 'auto_filled',
          expectedValue: actualCabinetReplace,
          expectedSource: pCabinet ? 'both' : 'transcript',
          keywords: ['cabinet', 'zählerschrank', 'replace', 'austausch'],
        };
      }
    } else {
      expectedItems[ID.PV_CABINET_REPLACE] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    if (!missingSet.has(ID.PV_METER_NUM) && includeGrid) {
      expectedItems[ID.PV_METER_NUM] = {
        expectedStatus: 'auto_filled',
        expectedValue: meterNum,
        expectedSource: 'transcript',
        keywords: [meterNum.toLowerCase()],
      };
    } else {
      expectedItems[ID.PV_METER_NUM] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }
  }

  // Heat pump dialogue & ground truth
  if (includeHp) {
    if (!missingSet.has(ID.HP_HOT_WATER)) {
      const hwText =
        hotWaterOptions.length === 2
          ? (isDe ? 'Warmwasser kommt über den Warmwasserspeicher neben dem Kessel, plus einen kleinen Durchlauferhitzer im Gäste-WC.' : 'Hot water comes from our hot water storage tank next to the boiler, plus an instantaneous water heater in the guest bathroom.')
          : hotWaterOptions[0] === 'Instantaneous water heater'
            ? (isDe ? 'Warmwasser läuft komplett über elektrische Durchlauferhitzer.' : 'Hot water is supplied solely by electric instantaneous water heaters.')
            : (isDe ? 'Warmwasser läuft über den zentralen 200-Liter-Warmwasserspeicher.' : 'Hot water comes from our central 200 L hot water storage tank.');
      lines.push(`${ts()} ${isDe ? 'Hausbesitzer' : 'Homeowner'}: ${hwText}`);
      expectedItems[ID.HP_HOT_WATER] = {
        expectedStatus: 'auto_filled',
        expectedValues: hotWaterOptions,
        expectedSource: 'transcript',
        keywords: ['hot water', 'warmwasser', 'tank', 'speicher', 'instantaneous', 'durchlauferhitzer'],
      };
      expectedItems[ID.HP_HOT_WATER_NOTES] = {
        expectedStatus: 'auto_filled',
        expectedValue: hwText,
        expectedSource: 'transcript',
        keywords: ['water', 'warmwasser', 'tank', 'speicher', 'heater', 'durchlauferhitzer'],
      };
    } else {
      expectedItems[ID.HP_HOT_WATER] = { expectedStatus: 'missing', expectedValues: [], expectedSource: 'none' };
      expectedItems[ID.HP_HOT_WATER_NOTES] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    // Solar thermal (possible contradiction!)
    if (contradictionKind === 'solar_thermal') {
      lines.push(
        isDe
          ? `${ts()} Hausbesitzer: Nein, wir haben definitiv keine Solarthermie-Anlage auf dem Dach.`
          : `${ts()} Homeowner: No, we definitely do not have any solar thermal system on the roof.`
      );
      expectedItems[ID.HP_SOLAR_THERMAL] = {
        expectedStatus: 'contradiction',
        expectedValue: 'Yes',
        spokenClaim: 'No',
        photoTruth: 'Yes',
        isContradiction: true,
        contradictionType: 'solar_thermal',
        expectedSource: 'both',
        keywords: ['solar thermal', 'solarthermie', 'collector'],
      };
    } else if (!missingSet.has(ID.HP_SOLAR_THERMAL)) {
      lines.push(
        actualSolarThermal === 'Yes'
          ? (isDe ? `${ts()} Hausbesitzer: Ja, auf der Südseite haben wir bestehende Solarthermie-Kollektoren für Warmwasser.` : `${ts()} Homeowner: Yes, we have existing flat-plate solar thermal collectors on the roof for hot water.`)
          : (isDe ? `${ts()} Hausbesitzer: Eine Solarthermie-Anlage gibt es nicht.` : `${ts()} Homeowner: No solar thermal system on the house.`)
      );
      expectedItems[ID.HP_SOLAR_THERMAL] = {
        expectedStatus: 'auto_filled',
        expectedValue: actualSolarThermal,
        expectedSource: pSolarThermal ? 'both' : 'transcript',
        keywords: ['solar thermal', 'solarthermie'],
      };
    } else {
      expectedItems[ID.HP_SOLAR_THERMAL] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    if (pSolarThermal) {
      expectedItems[ID.HP_SOLAR_THERMAL_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pSolarThermal.id], expectedSource: 'photo', hasPhotoDefect: pSolarThermal.qa === 'fail' };
    } else if (actualSolarThermal === 'Yes') {
      expectedItems[ID.HP_SOLAR_THERMAL_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (pBoiler) {
      expectedItems[ID.HP_CURR_HEATING_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pBoiler.id], expectedSource: 'photo', hasPhotoDefect: pBoiler.qa === 'fail', defectType: pBoiler.defect };
    } else {
      expectedItems[ID.HP_CURR_HEATING_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (pNameplate) {
      expectedItems[ID.HP_NAMEPLATE_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pNameplate.id], expectedSource: 'photo', hasPhotoDefect: pNameplate.qa === 'fail' };
    } else {
      expectedItems[ID.HP_NAMEPLATE_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (!missingSet.has(ID.HP_PASSAGE_DIMS)) {
      lines.push(
        isDe
          ? `${ts()} Berater: Die engste Stelle auf dem Weg in den Heizungskeller ist ${passageW} cm breit und ${passageH} cm hoch.`
          : `${ts()} Consultant: Measuring the narrowest passage into the boiler room: ${passageW} cm wide and ${passageH} cm ceiling clearance.`
      );
      expectedItems[ID.HP_PASSAGE_DIMS] = {
        expectedStatus: 'auto_filled',
        expectedValue: `${passageW} cm x ${passageH} cm`,
        expectedSource: 'transcript',
        keywords: [String(passageW), String(passageH)],
      };
    } else {
      expectedItems[ID.HP_PASSAGE_DIMS] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }

    if (pIndoor) {
      expectedItems[ID.HP_INDOOR_LOC_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pIndoor.id], expectedSource: 'photo', hasPhotoDefect: pIndoor.qa === 'fail', defectType: pIndoor.defect };
    } else {
      expectedItems[ID.HP_INDOOR_LOC_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (pWallIn) {
      expectedItems[ID.HP_WALL_PEN_IN_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pWallIn.id], expectedSource: 'photo', hasPhotoDefect: pWallIn.qa === 'fail' };
    } else {
      expectedItems[ID.HP_WALL_PEN_IN_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (pOutdoor) {
      expectedItems[ID.HP_OUTDOOR_LOC_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pOutdoor.id], expectedSource: 'photo', hasPhotoDefect: pOutdoor.qa === 'fail' };
    } else {
      expectedItems[ID.HP_OUTDOOR_LOC_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (pWallOut) {
      expectedItems[ID.HP_WALL_PEN_OUT_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pWallOut.id], expectedSource: 'photo', hasPhotoDefect: pWallOut.qa === 'fail' };
    } else {
      expectedItems[ID.HP_WALL_PEN_OUT_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
    }

    if (!missingSet.has(ID.HP_NEIGHBOR_DIST)) {
      lines.push(
        isDe
          ? `${ts()} Berater: Die Außeneinheit steht ${dist.phraseDe}.`
          : `${ts()} Consultant: The outdoor heat pump location is ${dist.phraseEn}.`
      );
      expectedItems[ID.HP_NEIGHBOR_DIST] = {
        expectedStatus: 'auto_filled',
        expectedValue: dist.opt,
        expectedSource: 'transcript',
        keywords: ['meter', 'neighbor', 'neighbour', 'nachbar'],
      };
    } else {
      expectedItems[ID.HP_NEIGHBOR_DIST] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
    }
  }

  // Grid Registration dialogue & ground truth
  if (includeGrid) {
    const dobSentence = !missingSet.has(ID.GPV_DOB)
      ? (isDe ? `Mein Geburtsdatum ist der ${dob}.` : `My date of birth is ${dob}.`)
      : '';
    const meterSentence = !missingSet.has(ID.PV_METER_NUM)
      ? (isDe ? `Die Zählernummer lautet ${meterNum}, Standort ${meterLoc}.` : `Meter number is ${meterNum}, located in the ${meterLoc}.`)
      : '';
    const gridSentence = isDe
      ? `Für die Netzanmeldung wählen wir § 14a EnWG ${enwg === 'Module 1' ? 'Modul 1' : 'Modul 2'} mit ${ctrlBox === 'EEBUS (digital)' ? 'EEBUS digital' : 'Relaiskontakt'}. ${meterSentence} ${dobSentence}`
      : `For grid operator registration we'll use § 14a EnWG ${enwg} with ${ctrlBox}. ${meterSentence} ${dobSentence}`;
    lines.push(`${ts()} ${isDe ? 'Berater' : 'Consultant'}: ${gridSentence.trim()}`);

    if (includePv) {
      const propLabelEn = actualPropType;
      const existPvSentence =
        actualExistingPv === 'Yes'
          ? 'We already have an existing 3.2 kWp rooftop PV array installed in 2021.'
          : 'There is no existing PV system or balcony solar on this property.';
      lines.push(`${ts()} Consultant: Property type is ${propLabelEn}. ${existPvSentence}`);

      if (!missingSet.has(ID.GPV_DOB)) expectedItems[ID.GPV_DOB] = { expectedStatus: 'auto_filled', expectedValue: dob, expectedSource: 'transcript', keywords: [dob] };
      else expectedItems[ID.GPV_DOB] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };

      expectedItems[ID.GPV_14A] = { expectedStatus: 'auto_filled', expectedValue: enwg, expectedSource: 'transcript', keywords: ['14a', 'module', 'modul'] };
      expectedItems[ID.GPV_CTRL_BOX] = { expectedStatus: 'auto_filled', expectedValue: ctrlBox, expectedSource: 'transcript', keywords: [ctrlBox === 'EEBUS (digital)' ? 'eebus' : 'relay', 'relais'] };
      expectedItems[ID.GPV_EXISTING_PV] = { expectedStatus: 'auto_filled', expectedValue: actualExistingPv, expectedSource: 'transcript', keywords: ['existing', 'pv', 'balcony', 'array'] };
      if (actualExistingPv === 'Yes') {
        expectedItems[ID.GPV_EXISTING_PV_DET] = { expectedStatus: 'auto_filled', expectedValue: '3.2 kWp rooftop PV array (2021)', expectedSource: 'transcript', keywords: ['3.2', '2021'] };
      }
      if (!missingSet.has(ID.PV_METER_NUM)) {
        expectedItems[ID.GPV_METER_NUM] = { expectedStatus: 'auto_filled', expectedValue: meterNum, expectedSource: 'transcript', keywords: [meterNum.toLowerCase()] };
        expectedItems[ID.GPV_METER_LOC] = { expectedStatus: 'auto_filled', expectedValue: meterLoc, expectedSource: 'transcript', keywords: ['cellar', 'basement', 'hallway', 'stairs'] };
      } else {
        expectedItems[ID.GPV_METER_NUM] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
        expectedItems[ID.GPV_METER_LOC] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      }
      expectedItems[ID.GPV_PROP_TYPE] = { expectedStatus: 'auto_filled', expectedValue: actualPropType, expectedSource: 'transcript', keywords: [actualPropType.toLowerCase().split(' ')[0]] };
      if (contradictionKind === 'existing_pv_or_meters') {
        expectedItems[ID.GPV_MERGE_METERS] = { expectedStatus: 'contradiction', expectedValue: 'Yes', spokenClaim: 'No', photoTruth: 'Yes', isContradiction: true, contradictionType: 'existing_pv_or_meters', expectedSource: 'both', keywords: ['single', 'merging', 'two'] };
      }
      if (pMeter180) expectedItems[ID.GPV_METER_180_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pMeter180.id], expectedSource: 'photo', hasPhotoDefect: pMeter180.qa === 'fail', defectType: pMeter180.defect };
      else expectedItems[ID.GPV_METER_180_PHOTO] = { expectedStatus: 'missing', expectedPhotoIds: [], expectedSource: 'none' };
      if (pMeter280) expectedItems[ID.GPV_METER_280_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pMeter280.id], expectedSource: 'photo', hasPhotoDefect: false };
      if (pHak) expectedItems[ID.GPV_HAK_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pHak.id], expectedSource: 'photo', hasPhotoDefect: pHak.qa === 'fail' };
      if (pPoa) expectedItems[ID.GPV_POA_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pPoa.id], expectedSource: 'photo', hasPhotoDefect: false };
    }

    if (includeHp) {
      if (!missingSet.has(ID.GPV_DOB)) expectedItems[ID.GHP_DOB] = { expectedStatus: 'auto_filled', expectedValue: dob, expectedSource: 'transcript', keywords: [dob] };
      else expectedItems[ID.GHP_DOB] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };

      expectedItems[ID.GHP_14A] = { expectedStatus: 'auto_filled', expectedValue: enwg, expectedSource: 'transcript', keywords: ['14a', 'module', 'modul'] };
      expectedItems[ID.GHP_CTRL_BOX] = { expectedStatus: 'auto_filled', expectedValue: ctrlBox, expectedSource: 'transcript', keywords: [ctrlBox === 'EEBUS (digital)' ? 'eebus' : 'relay', 'relais'] };
      if (!missingSet.has(ID.PV_METER_NUM)) {
        expectedItems[ID.GHP_METER_NUM] = { expectedStatus: 'auto_filled', expectedValue: meterNum, expectedSource: 'transcript', keywords: [meterNum.toLowerCase()] };
        expectedItems[ID.GHP_METER_LOC] = { expectedStatus: 'auto_filled', expectedValue: meterLoc, expectedSource: 'transcript', keywords: ['cellar', 'basement', 'hallway', 'stairs'] };
      } else {
        expectedItems[ID.GHP_METER_NUM] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
        expectedItems[ID.GHP_METER_LOC] = { expectedStatus: 'missing', expectedValue: '', expectedSource: 'none' };
      }
      if (pMeter180) expectedItems[ID.GHP_METER_180_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pMeter180.id], expectedSource: 'photo', hasPhotoDefect: pMeter180.qa === 'fail', defectType: pMeter180.defect };
      if (pPoa) expectedItems[ID.GHP_POA_PHOTO] = { expectedStatus: 'auto_filled', expectedPhotoIds: [pPoa.id], expectedSource: 'photo', hasPhotoDefect: false };
    }
  }

  if (heavyNoise) {
    lines.push(...SMALL_TALK_LINES.slice(6));
  }

  const expectedBlocks = [];
  if (includePv) expectedBlocks.push('blk-pv');
  if (includeHp) expectedBlocks.push('blk-hp');
  if (includeGrid && includePv) expectedBlocks.push('blk-grid-pv');
  if (includeGrid && includeHp) expectedBlocks.push('blk-grid-hp');

  const hasAnyDefectPhoto = photos.some((p) => p.qa === 'fail');

  return {
    id: `sc-${String(idx).padStart(3, '0')}-${archetype}`,
    index: idx,
    code,
    customer,
    address,
    consultant,
    archetype,
    subtype,
    language,
    heavyNoise,
    showcaseInServer,
    showcaseTag,
    task:
      includePv && includeHp
        ? 'PV + Heat Pump Site Appraisal'
        : includePv
          ? 'Solar PV Site Appraisal (No Heat Pump)'
          : 'Heat Pump Site Appraisal (No PV)',
    transcript: lines.join('\n'),
    photos,
    groundTruth: {
      pvRelevant: includePv,
      hpRelevant: includeHp,
      gridRelevant: includeGrid,
      expectedBlocks,
      hasContradiction: Boolean(contradictionKind),
      contradictionKind,
      hasPhotoDefect: hasAnyDefectPhoto,
      photoDefectMode,
      missingFieldIds: [...missingSet],
      expectedItems,
    },
  };
}

// =========================================================================
// DEFINE ALL 100 DIVERSE SCENARIO SPECIFICATIONS
// =========================================================================
const specs = [];
let n = 1;

// 1. Clean Full PV + HP + Grid (15 scenarios: #1-#15)
for (let i = 0; i < 15; i++) {
  specs.push({
    index: n++,
    archetype: 'clean_full',
    subtype: i === 0 ? 'standard_sfh' : i === 1 ? 'existing_pv_array' : i === 2 ? 'multi_family_bank' : 'standard_sfh',
    includePv: true,
    includeHp: true,
    includeGrid: true,
    showcaseInServer: i === 0,
    showcaseTag: i === 0 ? '1. Full PV + HP (Clean Baseline)' : '',
  });
}

// 2. Domain Filtering: PV Only (12 scenarios: #16-#27)
for (let i = 0; i < 12; i++) {
  specs.push({
    index: n++,
    archetype: 'pv_only',
    subtype: i < 4 ? 'pv_only_no_grid' : i === 4 ? 'existing_pv_array' : 'pv_only_with_grid',
    includePv: true,
    includeHp: false,
    includeGrid: i >= 4,
    showcaseInServer: i === 5,
    showcaseTag: i === 5 ? '2. PV Only (HP Block Pruned)' : '',
  });
}

// 3. Domain Filtering: HP Only (12 scenarios: #28-#39)
for (let i = 0; i < 12; i++) {
  specs.push({
    index: n++,
    archetype: 'hp_only',
    subtype: i < 5 ? 'solar_thermal_decoy' : i < 8 ? 'hp_only_no_grid' : 'hp_only_with_grid',
    includePv: false,
    includeHp: true,
    includeGrid: i >= 8 || i < 3,
    showcaseInServer: i === 0,
    showcaseTag: i === 0 ? '3. HP Only + Solar Thermal Decoy' : '',
  });
}

// 4. Speech <-> Photo Contradictions (18 scenarios: #40-#57)
const contradictionSubtypes = [
  'cabinet_age', 'cabinet_age', 'cabinet_age', 'cabinet_age',
  'roof_shading', 'roof_shading', 'roof_shading',
  'tile_type', 'tile_type', 'tile_type',
  'scaffolding_hazard', 'scaffolding_hazard', 'scaffolding_hazard',
  'solar_thermal', 'solar_thermal', 'solar_thermal',
  'existing_pv_or_meters', 'existing_pv_or_meters',
];
for (let i = 0; i < contradictionSubtypes.length; i++) {
  const ck = contradictionSubtypes[i];
  const needHp = ck === 'solar_thermal' || i % 2 === 0;
  const needPv = ck !== 'solar_thermal' || i % 2 === 0;
  specs.push({
    index: n++,
    archetype: 'contradiction',
    subtype: ck,
    contradictionKind: ck,
    includePv: needPv,
    includeHp: needHp,
    includeGrid: true,
    showcaseInServer: i === 0 || i === 4 || i === 10,
    showcaseTag:
      i === 0
        ? '4. Conflict: Legacy Cabinet vs Speech'
        : i === 4
          ? '5. Conflict: Shaded Roof vs Speech'
          : i === 10
            ? '6. Conflict: Steep Slope Scaffolding'
            : '',
  });
}

// 5. Photo QA & Obstruction Defects (16 scenarios: #58-#73)
const qaModes = [
  'meter_glare', 'meter_glare', 'meter_glare',
  'cellar_obstacle', 'cellar_obstacle', 'cellar_obstacle', 'cellar_obstacle',
  'cellar_bad_light', 'cellar_bad_light', 'cellar_bad_light',
  'rooftop_obstacle', 'rooftop_obstacle', 'rooftop_obstacle',
  'rooftop_bad_light', 'rooftop_bad_light',
  'scaffold_qa_fail',
];
for (let i = 0; i < qaModes.length; i++) {
  const mode = qaModes[i];
  specs.push({
    index: n++,
    archetype: 'photo_qa_defect',
    subtype: mode,
    photoDefectMode: mode,
    includePv: true,
    includeHp: i % 2 === 0,
    includeGrid: true,
    showcaseInServer: i === 0 || i === 10,
    showcaseTag:
      i === 0
        ? '7. Photo QA Fail: Meter Flash Glare'
        : i === 10
          ? '8. Photo QA Fail: Drone Canopy/Obstruction'
          : '',
  });
}

// 6. Missing Required Information & Partial Visits (12 scenarios: #74-#85)
const missingProfiles = [
  [ID.HP_PASSAGE_DIMS, ID.HP_NAMEPLATE_PHOTO, ID.PV_METER_NUM],
  [ID.PV_SIZE, ID.PV_TIMELINE, ID.PV_SCAFFOLD_PHOTO, ID.PV_TILE_PHOTO],
  [ID.HP_NEIGHBOR_DIST, ID.HP_OUTDOOR_LOC_PHOTO, ID.HP_HOT_WATER, ID.GPV_DOB],
  [ID.PV_CABINET_PHOTO, ID.PV_CABINET_REPLACE, ID.PV_METER_NUM, ID.PV_HERITAGE],
  [ID.HP_CURR_HEATING_PHOTO, ID.HP_PASSAGE_DIMS, ID.HP_INDOOR_LOC_PHOTO],
  [ID.PV_SIZE, ID.PV_SMART_EMS, ID.PV_SCAFFOLD_OK, ID.PV_SCAFFOLD_PHOTO],
  [ID.HP_SOLAR_THERMAL, ID.HP_PASSAGE_DIMS, ID.HP_NEIGHBOR_DIST, ID.GPV_DOB],
  [ID.PV_TILE_TYPE, ID.PV_TILE_PHOTO, ID.PV_TIMELINE, ID.PV_METER_NUM],
  [ID.PV_HERITAGE, ID.PV_CABINET_REPLACE, ID.HP_NAMEPLATE_PHOTO, ID.HP_PASSAGE_DIMS],
  [ID.HP_HOT_WATER, ID.HP_OUTDOOR_LOC_PHOTO, ID.PV_METER_NUM],
  [ID.PV_SIZE, ID.PV_SCAFFOLD_OK, ID.PV_CABINET_PHOTO, ID.GPV_DOB],
  [ID.HP_PASSAGE_DIMS, ID.HP_WALL_PEN_IN_PHOTO, ID.HP_WALL_PEN_OUT_PHOTO, ID.PV_TILE_PHOTO],
];
for (let i = 0; i < 12; i++) {
  specs.push({
    index: n++,
    archetype: 'missing_info',
    subtype: `missing_profile_${i + 1}`,
    missingFields: missingProfiles[i],
    includePv: true,
    includeHp: true,
    includeGrid: i % 2 === 0,
    showcaseInServer: i === 0,
    showcaseTag: i === 0 ? '9. Missing Info & Abstention Test' : '',
  });
}

// 7. German & Bilingual Visits (8 scenarios: #86-#93)
for (let i = 0; i < 8; i++) {
  specs.push({
    index: n++,
    archetype: 'german_bilingual',
    subtype: i < 5 ? 'german_native' : 'code_switched_de_en',
    language: i < 5 ? 'de' : 'bilingual',
    contradictionKind: i === 2 ? 'cabinet_age' : i === 5 ? 'solar_thermal' : null,
    missingFields: i === 4 ? [ID.HP_PASSAGE_DIMS, ID.PV_METER_NUM] : [],
    includePv: i !== 6,
    includeHp: i !== 7,
    includeGrid: true,
    showcaseInServer: i === 2,
    showcaseTag: i === 2 ? '10. German Visit (DE + Conflict)' : '',
  });
}

// 8. Edge Cases & Special Properties (7 scenarios: #94-#100)
const edgeSpecs = [
  { subtype: 'heavy_smalltalk_noise', heavyNoise: true, includePv: true, includeHp: true, includeGrid: true },
  { subtype: 'heritage_fachwerk', includePv: true, includeHp: true, includeGrid: true, heavyNoise: true },
  { subtype: 'asbestos_roof', includePv: true, includeHp: false, includeGrid: true },
  { subtype: 'kitchen_boiler', includePv: false, includeHp: true, includeGrid: true, missingFields: [ID.HP_PASSAGE_DIMS] },
  { subtype: 'multi_family_bank', includePv: true, includeHp: true, includeGrid: true },
  { subtype: 'multi_issue_stress_1', contradictionKind: 'cabinet_age', photoDefectMode: 'rooftop_obstacle', missingFields: [ID.HP_PASSAGE_DIMS, ID.PV_TIMELINE], includePv: true, includeHp: true, includeGrid: true, heavyNoise: true },
  { subtype: 'multi_issue_stress_2', contradictionKind: 'tile_type', photoDefectMode: 'cellar_bad_light', missingFields: [ID.HP_NEIGHBOR_DIST, ID.GPV_DOB], includePv: true, includeHp: true, includeGrid: true },
];
for (const es of edgeSpecs) {
  specs.push({
    index: n++,
    archetype: 'edge_cases',
    ...es,
  });
}

const scenarios = specs.map(buildScenario);

// Ensure 100% of ALL 252 produced images are referenced across the 100 scenarios!
// Attach any remaining unused cellar/rooftop/hackathon/extra images as additional site photos
// on matching scenarios so zero produced images go unused.
const allAssets = [...cellars, ...rooftops, ...hackAssets, ...extraAssets];
const unused = allAssets.filter((a) => !usedAssetKeys.has(a.assetKey));
const PV_ONLY_SLOTS = new Set([ID.PV_ROOF_COVER_PHOTO, ID.PV_ROOF_NOCOVER_PHOTO, ID.PV_TILE_PHOTO, ID.PV_SCAFFOLD_PHOTO, ID.PV_CABINET_PHOTO, ID.GPV_METER_280_PHOTO, ID.GPV_HAK_PHOTO]);
const HP_ONLY_SLOTS = new Set([ID.HP_CURR_HEATING_PHOTO, ID.HP_NAMEPLATE_PHOTO, ID.HP_INDOOR_LOC_PHOTO, ID.HP_WALL_PEN_IN_PHOTO, ID.HP_OUTDOOR_LOC_PHOTO, ID.HP_WALL_PEN_OUT_PHOTO, ID.HP_SOLAR_THERMAL_PHOTO]);
let rr = 0;
for (const asset of unused) {
  let target = null;
  const isDefectAsset = asset.category !== 'normal';
  for (let pass = 0; pass < 3 && !target; pass++) {
    const maxPhotos = pass === 0 ? 9 : pass === 1 ? 12 : 16;
    for (let k = 0; k < scenarios.length; k++) {
      const sc = scenarios[(rr + k) % scenarios.length];
      if (sc.photos.length >= maxPhotos) continue;
      // Strict ground-truth hygiene: never contaminate clean/missing/domain-pruned scenarios
      if (isDefectAsset && sc.archetype !== 'photo_qa_defect' && sc.archetype !== 'edge_cases') continue;
      if (!isDefectAsset && sc.archetype === 'missing_info' && sc.groundTruth.missingFieldIds.includes(asset.slotId)) continue;
      if (PV_ONLY_SLOTS.has(asset.slotId) && !sc.groundTruth.pvRelevant) continue;
      if (HP_ONLY_SLOTS.has(asset.slotId) && !sc.groundTruth.hpRelevant) continue;
      if (asset.dataset === 'rooftops' && !sc.groundTruth.pvRelevant) continue;
      if (sc.archetype === 'contradiction' && sc.groundTruth.expectedItems[asset.slotId]?.isContradiction) continue;
      target = sc;
      rr = (rr + k + 1) % scenarios.length;
      break;
    }
  }
  if (target) {
    usedAssetKeys.add(asset.assetKey);
    const localIdx = target.photos.length + 1;
    const p = makePhotoEntry(asset, localIdx, asset.slotId, { isQaDefect: isDefectAsset });
    target.photos.push(p);
    const exp = target.groundTruth.expectedItems[p.expectedSlotId];
    if (exp && Array.isArray(exp.expectedPhotoIds)) {
      exp.expectedPhotoIds.push(p.id);
      if (exp.expectedStatus === 'missing') {
        exp.expectedStatus = 'auto_filled';
        exp.expectedSource = 'photo';
      }
      if (p.qa === 'fail') exp.hasPhotoDefect = true;
    }
    if (p.qa === 'fail') target.groundTruth.hasPhotoDefect = true;
  }
}

// Sanity checks
const showcaseCount = scenarios.filter((s) => s.showcaseInServer).length;
const totalPhotosUsed = scenarios.reduce((acc, s) => acc + s.photos.length, 0);
const uniqueAssetsUsed = new Set(scenarios.flatMap((s) => s.photos.map((p) => p.assetKey)));

const summary = {
  generatedAt: new Date().toISOString(),
  totalScenarios: scenarios.length,
  showcaseScenarios: showcaseCount,
  totalImageAssetsAvailable: allAssets.length,
  uniqueImageAssetsUsed: uniqueAssetsUsed.size,
  totalPhotoAttachmentsAcross100Scenarios: totalPhotosUsed,
  avgPhotosPerScenario: Number((totalPhotosUsed / scenarios.length).toFixed(2)),
  archetypeCounts: scenarios.reduce((acc, s) => {
    acc[s.archetype] = (acc[s.archetype] || 0) + 1;
    return acc;
  }, {}),
  datasetCoverage: {
    cellars: cellars.filter((a) => uniqueAssetsUsed.has(a.assetKey)).length + '/' + cellars.length,
    rooftops: rooftops.filter((a) => uniqueAssetsUsed.has(a.assetKey)).length + '/' + rooftops.length,
    hackathon: hackAssets.filter((a) => uniqueAssetsUsed.has(a.assetKey)).length + '/' + hackAssets.length,
    extra: extraAssets.filter((a) => uniqueAssetsUsed.has(a.assetKey)).length + '/' + extraAssets.length,
  },
};

fs.mkdirSync(__dirname, { recursive: true });
fs.writeFileSync(
  path.join(__dirname, 'scenarios_100.json'),
  JSON.stringify({ summary, scenarios }, null, 2),
  'utf8'
);

console.log('Generated benchmarks/scenarios_100.json:');
console.log(JSON.stringify(summary, null, 2));
if (showcaseCount !== 10) {
  throw new Error(`Expected exactly 10 showcase scenarios, got ${showcaseCount}`);
}
