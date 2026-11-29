// Mock appraisal data for Reonic Desktop Appraisal Workbench (/desktop)
// ZERO custom checklists: every appraisal instantiates Reonic's official checklist.example.en.json
// (type: h360Offer) directly, removing only segments that are not relevant to the visit
// (e.g. Hoffmann is Heat Pump only -> PV segments removed) and overlaying prefilled answers by official UUID.

import { filterRelevantBlocks } from "./reonic-checklist.js";
import { SHOWCASE_DESKTOP_APPRAISALS } from "./benchmark-scenarios-10.js";

export const PIPELINE_STAGES = [
  {
    id: "sources",
    num: "01",
    label: "Input Sources",
    short: "Audio & Photos",
    desc: "Timestamped ~30-min dialogues, raw unlabeled field JPEGs & official h360Offer template.",
  },
  {
    id: "extraction",
    num: "02",
    label: "Multimodal Extraction",
    short: "NLP + Vision/OCR",
    desc: "Task 1 Transcript NLP (speaker roles & noise filtering) + Task 2 Photo Routing, OCR & QA.",
  },
  {
    id: "fusion",
    num: "03",
    label: "Fusion, Rules & QA",
    short: "Auto-Fill · Rules · Flags",
    desc: "Task 3 Cross-Modal Fusion & Sync + Task 4 Conditional Visibility + Task 5 Gaps, Conflicts & Retakes.",
  },
  {
    id: "review",
    num: "04",
    label: "Review & Sign-Off",
    short: "HITL · Locked h360Offer",
    desc: "Task 6 Consultant Review with evidence provenance, N/A control & on-device signature locking.",
  },
];

// Clean replacement photo pool when consultant "Retakes / Replaces" a poor-QA image in demo
export const RETAKE_REPLACEMENTS = {
  "1.8.0": {
    url: "/assets/photos/Gemini_Generated_Image_7fn4l17fn4l17fn4.jpeg",
    title: "Digital Meter 1.8.0 Macro (Retake)",
    qa: "pass",
    qaNote: "Crisp focus, zero glare — OBIS 1.8.0 clearly legible",
    ocr: "1.8.0 · 48,312.7 kWh",
    tags: ["Digital eHZ", "OBIS 1.8.0", "Sharp Focus"],
  },
  scaffolding: {
    url: "/assets/photos/Gemini_Generated_Image_pg4729pg4729pg47.jpeg",
    title: "Side Facade & Flat Walkway (Retake)",
    qa: "pass",
    qaNote: "Clear daylight facade overview, unobstructed ground",
    ocr: "",
    tags: ["Flat Concrete Path", "Unobstructed Eave"],
  },
  hak: {
    url: "/assets/photos/Gemini_Generated_Image_g9h527g9h527g9h5.jpeg",
    title: "Open 3-Phase HAK Service Box (Retake)",
    qa: "pass",
    qaNote: "Even lighting, 3-phase NH blade fuses clearly visible",
    ocr: "3-Phase NH · CE",
    tags: ["3-Phase HAK", "NH Fuses"],
  },
};

export const CROSS_BLOCK_REGISTRY = {
  meter_number: {
    label: "Meter number",
    blocks: ["PV", "Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
  meter_location: {
    label: "Meter location",
    blocks: ["Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
  customer_dob: {
    label: "Customer's date of birth",
    blocks: ["Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
  enwg_14a: {
    label: "Reduced grid fees (§ 14a EnWG)",
    blocks: ["Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
  control_box: {
    label: "Connection to control box",
    blocks: ["Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
  meter_180_photo: {
    label: "Photo of meter 1.8.0",
    blocks: ["Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
  poa_photo: {
    label: "Power of attorney (IBAN/BIC)",
    blocks: ["Step 1 - Grid operator registration (PV system)", "Step 1 - Grid operator registration (Heat pump)"],
  },
};

/**
 * Build desktop workbench `blocks` directly from Reonic's official normalized
 * `checklist.example.en.json`, completely removing whole blocks that are not
 * mentioned or hinted at in the appraisal (never removing individual segments
 * inside a kept block) and overlaying prefilled values / preserved edits by UUID.
 */
export function instantiateOfficialBlocksForAppraisal(
  officialTemplate,
  {
    transcriptText = "",
    task = "",
    briefText = "",
    photos = [],
    prefill = {},
    lockedSegmentNames = [],
    lockAll = false,
    defaultSigner = "Sarah Lindner",
    defaultCustomer = "Customer",
    defaultSignedAt = "Nov 26 · 11:46",
    overrideRelevantBlockIds = null,
    overrideRemovedBlocks = null,
    existingLookup = null,
    existingLockedSegments = null,
  } = {}
) {
  let blocksToUse;
  let relevantBlockIds;
  let removedBlocks;
  let relevantSegmentIds;

  if (Array.isArray(overrideRelevantBlockIds)) {
    const keepBlockSet = new Set(overrideRelevantBlockIds);
    blocksToUse = (officialTemplate.blocks || []).filter((blk) => keepBlockSet.has(blk.id));
    if (blocksToUse.length === 0 && (officialTemplate.blocks || []).length > 0) {
      blocksToUse = [...officialTemplate.blocks];
    }
    relevantBlockIds = blocksToUse.map((b) => b.id);
    removedBlocks = Array.isArray(overrideRemovedBlocks) ? [...overrideRemovedBlocks] : [];
    relevantSegmentIds = blocksToUse.flatMap((b) => (b.segments || []).map((s) => s.id));
  } else {
    const filtered = filterRelevantBlocks(
      officialTemplate,
      { transcript: transcriptText, task, briefText, photos }
    );
    blocksToUse = filtered.blocks;
    relevantBlockIds = filtered.relevantBlockIds;
    removedBlocks = filtered.removedBlocks;
    relevantSegmentIds = filtered.relevantSegmentIds;
  }

  const lockedNameSet = new Set(Array.isArray(lockedSegmentNames) ? lockedSegmentNames : []);

  const blocks = blocksToUse.map((blk) => ({
    id: blk.id,
    name: blk.name,
    officialName: blk.officialName || blk.name,
    badge: blk.badge,
    domain: blk.domain,
    color: blk.color,
    softBg: blk.softBg,
    segments: blk.segments.map((seg) => {
      const isLocked = Boolean(
        lockAll ||
          lockedNameSet.has(seg.name) ||
          (existingLockedSegments && existingLockedSegments.has(seg.id))
      );

      const items = seg.items.map((tplItem) => {
        const pre = prefill[tplItem.id] || null;
        const prev = typeof existingLookup === "function" ? existingLookup(tplItem.id) : null;

        if (tplItem.displayOnly || tplItem.type === "Title" || tplItem.type === "Description") {
          return { ...structuredClone(tplItem) };
        }

        if (tplItem.type === "Signature") {
          const isCust = tplItem.signingPersonType === "Customer";
          const signed = Boolean(prev?.signed ?? pre?.signed ?? isLocked);
          return {
            ...structuredClone(tplItem),
            signed,
            signedBy:
              prev?.signedBy ||
              pre?.signedBy ||
              (signed ? (isCust ? defaultCustomer : defaultSigner) : ""),
            signedAt: prev?.signedAt || pre?.signedAt || (signed ? defaultSignedAt : ""),
          };
        }

        if (tplItem.type === "Image") {
          const itemPhotos = prev?.photos
            ? structuredClone(prev.photos)
            : pre?.photos
              ? structuredClone(pre.photos)
              : [];
          return {
            ...structuredClone(tplItem),
            photos: itemPhotos,
            na: Boolean(prev?.na ?? pre?.na ?? (lockAll && itemPhotos.length === 0)),
            source:
              prev?.source ||
              pre?.source ||
              (itemPhotos.length > 0 ? "Photo Routing" : tplItem.required ? "Missing Required Slot" : "Optional Slot"),
            confidence: prev?.confidence ?? pre?.confidence ?? (itemPhotos.length > 0 ? 95 : null),
            conflict: prev?.conflict
              ? structuredClone(prev.conflict)
              : pre?.conflict
                ? structuredClone(pre.conflict)
                : undefined,
            evidence: prev?.evidence
              ? structuredClone(prev.evidence)
              : pre?.evidence
                ? structuredClone(pre.evidence)
                : undefined,
            retakePoolKey: prev?.retakePoolKey || pre?.retakePoolKey || undefined,
            gapPrompt:
              prev?.gapPrompt ||
              pre?.gapPrompt ||
              (tplItem.required && itemPhotos.length === 0
                ? "No field photo matched this required slot yet — upload or mark N/A."
                : undefined),
          };
        }

        if (tplItem.type === "Checkbox") {
          const vals = Array.isArray(prev?.value)
            ? [...prev.value]
            : Array.isArray(pre?.value)
              ? [...pre.value]
              : [];
          return {
            ...structuredClone(tplItem),
            value: vals,
            na: Boolean(prev?.na ?? pre?.na ?? false),
            source: prev?.source || pre?.source || (vals.length > 0 ? "Transcript NLP" : "Unfilled"),
            confidence: prev?.confidence ?? pre?.confidence ?? (vals.length > 0 ? 94 : null),
            conflict: prev?.conflict
              ? structuredClone(prev.conflict)
              : pre?.conflict
                ? structuredClone(pre.conflict)
                : undefined,
            evidence: prev?.evidence
              ? structuredClone(prev.evidence)
              : pre?.evidence
                ? structuredClone(pre.evidence)
                : undefined,
          };
        }

        // Radio or Freetext
        const val = prev?.value !== undefined ? prev.value : pre?.value !== undefined ? pre.value : "";
        const isNa = Boolean(prev?.na ?? pre?.na ?? (lockAll && !val));
        return {
          ...structuredClone(tplItem),
          value: val,
          na: isNa,
          source:
            prev?.source ||
            pre?.source ||
            (isNa ? "Marked N/A" : val ? "Transcript NLP" : tplItem.required ? "Missing Required" : "Unfilled"),
          confidence: prev?.confidence ?? pre?.confidence ?? (val ? 94 : null),
          conflict: prev?.conflict
            ? structuredClone(prev.conflict)
            : pre?.conflict
              ? structuredClone(pre.conflict)
              : undefined,
          evidence: prev?.evidence
            ? structuredClone(prev.evidence)
            : pre?.evidence
              ? structuredClone(pre.evidence)
              : undefined,
          gapPrompt: prev?.gapPrompt || pre?.gapPrompt || undefined,
        };
      });

      return {
        id: seg.id,
        name: seg.name,
        domain: seg.domain,
        locked: isLocked,
        items,
      };
    }),
  }));

  return { blocks, relevantBlockIds, removedBlocks, relevantSegmentIds };
}

// 10 curated showcase appraisals (selected from the 100-scenario benchmark suite)
export const INITIAL_APPRAISALS = SHOWCASE_DESKTOP_APPRAISALS;

export const LEGACY_DEMO_APPRAISALS = [
  // =========================================================================
  // 1. BECKER — Full PV + HP + Grid (All 9 official segments active)
  // =========================================================================
  {
    id: "app-becker-2026",
    code: "REO-2026-0418",
    customer: "Peter & Mrs. Becker",
    address: "Lindenallee 14, 14469 Potsdam",
    consultant: "Lukas Meyer",
    visitedAt: "28.11.2026",
    templateType: "h360Offer",
    scope: ["PV", "Heat Pump", "Grid (PV)", "Grid (HP)"],
    scopeSummary: "10.8 kWp PV + 10 kWh Battery + 19 kW Heat Pump",
    propertySummary: "Detached 1958 SFH · 250 m² · 2 occupants · Vaillant 24 kW gas boiler",
    quoteValue: "€79,000 gross / €62,000 net",
    timeline: "4–6 months",
    lockedSegmentNames: ["PV: Roof planning"],
    pipelineMetrics: {
      audioDuration: "31:20",
      transcriptTurns: 318,
      noiseFilteredPct: 62,
      rawPhotos: 14,
      slottedPhotos: 13,
      ocrExtractions: 4,
      qaRetakes: 1,
      crossBlockSyncedFields: 6,
      aiAutofillPct: 86,
      avgConfidence: 91,
    },
    transcript: [
      { id: "tr-1", time: "01:14", speaker: "Consultant", role: "consultant", noise: true, text: "Thanks for the coffee, lovely garden you have out back." },
      { id: "tr-2", time: "02:35", speaker: "Homeowner", role: "homeowner", noise: false, text: "We definitely want both — a heat pump to replace the 2004 Vaillant gas boiler and around 10 to 12 kWp of solar on the east-west roof." },
      { id: "tr-3", time: "04:18", speaker: "Consultant", role: "consultant", noise: false, text: "Would you like smart energy management to couple the PV battery and heat pump under § 14a EnWG Module 1?" },
      { id: "tr-4", time: "04:31", speaker: "Homeowner", role: "homeowner", noise: false, text: "Yes, smart management with EEBUS makes total sense. Timeline-wise, early next year — say 4 to 6 months, not before Christmas." },
      { id: "tr-5", time: "07:05", speaker: "Homeowner", role: "homeowner", noise: false, text: "It's our own house, primary residence, not heritage-listed. We haven't requested any competing quote yet." },
      { id: "tr-6", time: "11:42", speaker: "Homeowner", role: "homeowner", noise: false, text: "The meter cabinet under the cellar stairs was updated around 2015, so I think it's fine as-is — no replacement needed." },
      { id: "tr-7", time: "12:19", speaker: "Consultant", role: "consultant", noise: false, text: "Hold on, looking inside it now — there's still a dark wooden backboard, eight porcelain Diazed fuses, and an old spinning Ferraris meter alongside the digital one. We'll need to replace the cabinet and merge the two meters." },
      { id: "tr-8", time: "15:08", speaker: "Consultant", role: "consultant", noise: true, text: "Careful on the last cellar step, the light switch is just around the corner." },
      { id: "tr-9", time: "17:44", speaker: "Homeowner", role: "homeowner", noise: false, text: "Hot water comes from the storage tank next to the boiler, and we have a small under-sink heater in the guest WC. No solar thermal on the roof." },
      { id: "tr-10", time: "21:10", speaker: "Consultant", role: "consultant", noise: false, text: "Measuring the cellar stair passage: narrowest point is 84 cm wide and 196 cm ceiling clearance — tight turn at the bottom but the indoor unit fits." },
      { id: "tr-11", time: "24:55", speaker: "Homeowner", role: "homeowner", noise: false, text: "Outdoor unit can go right on the flat lawn beside the blank side wall, about 7 meters from the neighbor's house. My date of birth is 14.03.1961." },
      { id: "tr-12", time: "28:30", speaker: "Consultant", role: "consultant", noise: false, text: "Great, meter numbers are 1EMH0008492715 and 1ISK0041928301. I'll send the Power of Attorney form right after so you can sign IBAN details." },
    ],
    prefill: {
      // PV: Basic customer information
      "6c27d96c-a094-4a04-a792-66b929c22029": {
        value: "10-15 kWp",
        source: "Transcript NLP",
        confidence: 96,
        evidence: { quote: "around 10 to 12 kWp of solar on the east-west roof.", timestamp: "02:35", speaker: "Homeowner" },
      },
      "b5e75f13-f2fc-4213-8877-e749616d3f8e": {
        value: "Yes",
        source: "Transcript NLP",
        confidence: 98,
        evidence: { quote: "Yes, smart management with EEBUS makes total sense.", timestamp: "04:31", speaker: "Homeowner" },
      },
      "9e6950c6-70b7-4121-acb7-f4a348826585": {
        value: "In 4-6 months",
        source: "Transcript NLP",
        confidence: 95,
        evidence: { quote: "early next year — say 4 to 6 months, not before Christmas.", timestamp: "04:31", speaker: "Homeowner" },
      },
      "b9ff8b42-c19f-4c29-977e-0a5eaaf41984": {
        value: "No",
        source: "Transcript NLP",
        confidence: 94,
        evidence: { quote: "We haven't requested any competing quote yet.", timestamp: "07:05", speaker: "Homeowner" },
      },
      "3a610b58-00e9-4a9f-8250-dfde30075803": {
        value: "10 kWh battery with emergency backup capability; schedule installation after New Year.",
        source: "Transcript NLP",
        confidence: 89,
        evidence: { quote: "10 kWh battery backup requested for cellar freezer & heating circuit.", timestamp: "02:35", speaker: "Homeowner" },
      },
      // PV: Building and scaffolding
      "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": {
        value: "No",
        source: "Transcript NLP",
        confidence: 97,
        evidence: { quote: "It's our own house, primary residence, not heritage-listed.", timestamp: "07:05", speaker: "Homeowner" },
      },
      "f2e029d6-2700-460b-b79b-1c1789c52e39": {
        value: "Owner and primary residence",
        source: "Transcript NLP",
        confidence: 98,
        evidence: { quote: "It's our own house, primary residence.", timestamp: "07:05", speaker: "Homeowner" },
      },
      "bd6aa2b7-d067-4bd8-8f8b-f002d9411e13": {
        value: "Yes",
        source: "Speech + Photo Fusion",
        confidence: 92,
        evidence: { quote: "Side walkway is flat concrete with clear eave access.", timestamp: "08:12", speaker: "Consultant", photoTitle: "Clean White Side Wall & Paved Concrete Walkway" },
      },
      "b3d365c5-3e1b-44f1-a790-d3f8cb089a81": {
        source: "Photo Routing",
        confidence: 95,
        photos: [
          {
            id: "ph-b-scaf-1",
            url: "/assets/photos/Gemini_Generated_Image_pg4729pg4729pg47.jpeg",
            title: "Clean White Side Wall & Paved Concrete Walkway",
            qa: "pass",
            qaNote: "Sharp overcast daylight, flat ground & full eave height visible",
            ocr: "",
            tags: ["Flat Walkway", "Clear Eave", "No Obstacles"],
          },
        ],
      },
      // PV: Roof planning (locked segment)
      "842e9534-7f80-452a-b4af-4f8159b44e9a": {
        source: "Photo Routing",
        confidence: 94,
        photos: [
          {
            id: "ph-b-roof-1",
            url: "/assets/photos/Gemini_Generated_Image_lvx4omlvx4omlvx4.jpeg",
            title: "White 1.5-Story Gable House with Skylights",
            qa: "pass",
            qaNote: "Clear roof geometry, 2 skylights & chimney mapped",
            ocr: "",
            tags: ["East-West Gable", "2 Skylights", "Concrete Tiles"],
          },
        ],
      },
      "c917b002-098d-4a22-bc66-b1846b33a641": {
        na: true,
        source: "Marked N/A",
        confidence: 100,
      },
      "faf31360-166e-49e0-b2e1-0448c2138fc5": {
        value: "28° (verified via drone & slope gauge)",
        source: "Transcript NLP",
        confidence: 92,
        evidence: { quote: "East-West roof pitch comes in right at 28 degrees.", timestamp: "09:15", speaker: "Consultant" },
      },
      "d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b": {
        value: "Frankfurt pan tile",
        source: "Visual Inference",
        confidence: 97,
        evidence: { photoTitle: "Grey Concrete Wave Tiles (Frankfurter Pfanne)", visualInference: "Interlocking concrete wave profile detected (Frankfurter Pfanne, good condition)." },
      },
      "8386b490-4831-4fd2-b8b1-2b2029872d15": {
        source: "Photo Routing",
        confidence: 98,
        photos: [
          {
            id: "ph-b-tile-1",
            url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
            title: "Grey Concrete Wave Tiles (Frankfurter Pfanne)",
            qa: "pass",
            qaNote: "Crisp ladder close-up of lowest 4 tile courses & eave",
            ocr: "",
            tags: ["Frankfurt Pan Tile", "Sound Condition"],
          },
        ],
      },
      "b14c6c6c-7d71-40de-8909-6c2b4ff99954": { signed: true, signedBy: "Lukas Meyer", signedAt: "Today · 14:48" },
      // PV: Meter cabinet
      "9b1143a1-f60c-4c6a-8344-c20a9f6817ee": {
        source: "Photo Routing + QA",
        confidence: 93,
        photos: [
          {
            id: "ph-b-cab-1",
            url: "/assets/photos/Gemini_Generated_Image_jjtt1yjjtt1yjjtt.jpeg",
            title: "Vintage Wooden-Backed Dual-Meter Cabinet",
            qa: "caution",
            qaNote: "Sharp internals, mild green bulb flare; boot visible at bottom",
            ocr: "Datt. 12.6.15",
            tags: ["Wooden Backboard", "8 Porcelain Fuses", "Ferraris + Digital Meter"],
          },
        ],
      },
      "9e18fc3f-02f8-4064-bc94-9179ee9393de": {
        value: "Yes",
        source: "Speech ↔ Photo Conflict",
        confidence: 78,
        conflict: {
          id: "conf-b-cabinet",
          resolved: false,
          severity: "high",
          title: "Speech ↔ Photo Mismatch: Meter Cabinet Age",
          spokenClaim: "Homeowner (11:42): \"Updated around 2015, so I think it's fine as-is — no replacement needed.\"",
          photoReality: "Vision Audit (jjtt1y): Wooden backboard (Holzzählertafel), 8 porcelain Diazed fuses, black Ferraris disc meter & no SLS/surge protection — non-compliant with VDE-AR-N 4100.",
          photoChips: ["Wooden backboard", "Diazed fuses", "Ferraris meter", "No SLS"],
          photoMeta: "Photo jjtt1y · not VDE-AR-N 4100 compliant",
          aiReason: "Diazed fuses and a wooden backboard don't match a 2015 upgrade.",
          recommendedValue: "Yes",
          alternateValue: "Not sure",
        },
        evidence: {
          quote: "There's still a dark wooden backboard, eight porcelain Diazed fuses, and an old spinning Ferraris meter... We'll need to replace the cabinet.",
          timestamp: "12:19",
          speaker: "Consultant",
          photoTitle: "Vintage Wooden-Backed Dual-Meter Cabinet",
        },
      },
      "adf45a2f-3f33-4c4f-a737-c1ea25e40034": {
        value: "1EMH0008492715",
        source: "Transcript NLP · Synced",
        confidence: 94,
        evidence: { quote: "meter numbers are 1EMH0008492715 and 1ISK0041928301.", timestamp: "28:30", speaker: "Consultant" },
      },
      // HP: Basic planning information
      "b4da743f-5a00-4b3f-b8d5-2a2760ad8a3a": {
        value: ["Hot water storage tank", "Instantaneous water heater"],
        source: "Speech + Photo Fusion",
        confidence: 95,
        evidence: {
          quote: "Hot water comes from the storage tank next to the boiler, and we have a small under-sink heater in the guest WC.",
          timestamp: "17:44",
          speaker: "Homeowner",
          photoId: "ph-b-heat-1",
          photoTitle: "Basement Wall-Hung Gas Boiler & Grey DHW Cylinder",
          visualInference: "Grey cylindrical domestic hot water storage tank visible beneath/beside the wall-hung gas boiler.",
        },
      },
      "1de0a7b5-efbc-484b-8b99-b7894753754a": {
        value: "No",
        source: "Speech + Photo Fusion",
        confidence: 97,
        evidence: {
          quote: "No solar thermal on the roof.",
          timestamp: "17:44",
          speaker: "Homeowner",
          photoId: "ph-b-roof-1",
          photoTitle: "White 1.5-Story Gable House with Skylights",
          visualInference: "Roof elevation shows skylights only — no solar thermal collectors present.",
        },
      },
      "aeea755f-d220-41f8-9175-f22d35fbc349": {
        value: "160 L cylinder beside boiler + decentralized electric under-sink heater in guest WC (keep separate).",
        source: "Transcript NLP",
        confidence: 91,
        evidence: { quote: "Hot water comes from the storage tank next to the boiler, and we have a small under-sink heater in the guest WC.", timestamp: "17:44", speaker: "Homeowner" },
      },
      // HP: Indoor technical feasibility
      "a154952f-5a94-4b6b-b528-904b8e5683f7": {
        source: "Photo Routing",
        confidence: 96,
        photos: [
          {
            id: "ph-b-heat-1",
            url: "/assets/photos/Gemini_Generated_Image_xue694xue694xue6.jpeg",
            title: "Basement Wall-Hung Gas Boiler & Grey DHW Cylinder",
            qa: "pass",
            qaNote: "Clear boiler room overview with yellow gas supply & DHW tank",
            ocr: "",
            tags: ["Gas Boiler", "DHW Cylinder", "Red Expansion Vessel"],
          },
        ],
      },
      "02baa8c8-cfca-40e3-a872-f7e2c1b1221e": {
        source: "Missing Required Slot",
        confidence: null,
        photos: [],
        gapPrompt: "Boiler nameplate close-up was not captured. Capture Typenschild or mark N/A if illegible.",
      },
      "4de79312-09c1-4786-af04-56ff91d32a12": {
        value: "84 cm width × 196 cm ceiling height at cellar stair turn (tight 90° landing).",
        source: "Transcript NLP",
        confidence: 95,
        evidence: { quote: "narrowest point is 84 cm wide and 196 cm ceiling clearance — tight turn at the bottom.", timestamp: "21:10", speaker: "Consultant" },
      },
      "7715652d-e2de-475b-9653-781ce74620f3": {
        source: "Photo Routing",
        confidence: 97,
        photos: [
          {
            id: "ph-b-ind-1",
            url: "/assets/photos/Gemini_Generated_Image_3pcwxa3pcwxa3pcw.jpeg",
            title: "Clear Tiled Basement Corner Next to Gas Boiler",
            qa: "pass",
            qaNote: "Open footprint, floor drain & dedicated wall socket verified",
            ocr: "",
            tags: ["Floor Drain", "Clear Footprint", "Power Socket"],
          },
        ],
      },
      "409f7ad8-414c-4014-9461-a28450eae8d7": {
        source: "Photo Routing",
        confidence: 94,
        photos: [
          {
            id: "ph-b-penin-1",
            url: "/assets/photos/Gemini_Generated_Image_ts3bdcts3bdcts3b.jpeg",
            title: "Pencil Crosshair on White Basement Masonry Wall",
            qa: "pass",
            qaNote: "Marked drill target clear of electrical conduits",
            ocr: "+",
            tags: ["Marked Drill Target", "Masonry Wall"],
          },
        ],
      },
      // HP: Outdoor technical feasibility
      "aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9": {
        source: "Photo Routing",
        confidence: 96,
        photos: [
          {
            id: "ph-b-out-1",
            url: "/assets/photos/Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg",
            title: "Flat Side Lawn Along Blank Stucco Wall",
            qa: "pass",
            qaNote: "Level grass strip, blank stucco wall, clear neighbor distance",
            ocr: "",
            tags: ["Level Lawn", "Blank Wall", "TA Lärm OK"],
          },
        ],
      },
      "5dd345d5-89fc-4db5-a60c-31599a7fdf5c": {
        source: "Photo Routing",
        confidence: 92,
        photos: [
          {
            id: "ph-b-penout-1",
            url: "/assets/photos/Gemini_Generated_Image_djus69djus69djus.jpeg",
            title: "Exterior Plinth Marked with White Chalk Cross",
            qa: "pass",
            qaNote: "Clear chalk mark on concrete plinth; verify existing unsealed sleeve",
            ocr: "",
            tags: ["Chalk Cross", "Concrete Plinth"],
          },
        ],
      },
      "a2aa5384-bca5-49f5-8528-3055955fa440": {
        value: "5-10 m",
        source: "Speech + Photo Fusion",
        confidence: 93,
        evidence: {
          quote: "right on the flat lawn beside the blank side wall, about 7 meters from the neighbor's house.",
          timestamp: "24:55",
          speaker: "Homeowner",
          photoId: "ph-b-out-1",
          photoTitle: "Flat Side Lawn Along Blank Stucco Wall",
          visualInference: "Open side lawn beside blank stucco wall confirms clear clearance toward the neighboring building.",
        },
      },
      // Grid Reg. (PV)
      "04111cdb-40ae-4417-a193-33ded8e28e7d": { value: "14.03.1961", source: "Transcript NLP · Synced", confidence: 99, evidence: { quote: "My date of birth is 14.03.1961.", timestamp: "24:55", speaker: "Homeowner" } },
      "5b22bc4f-0c46-4db2-acca-80a4c1ad48a5": { value: "Module 1", source: "Transcript NLP · Synced", confidence: 97, evidence: { quote: "couple the PV battery and heat pump under § 14a EnWG Module 1?", timestamp: "04:18", speaker: "Consultant" } },
      "f44ea8c2-194d-4f0a-acb8-e9c93513b6d4": { value: "EEBUS (digital)", source: "Transcript NLP · Synced", confidence: 96, evidence: { quote: "Yes, smart management with EEBUS makes total sense.", timestamp: "04:31", speaker: "Homeowner" } },
      "0c08e347-ba0f-481b-875a-622e45450818": { value: "No", source: "Transcript NLP", confidence: 94 },
      "02312763-1094-45f4-89a8-7df62a843f2e": { value: "1EMH0008492715", source: "Cross-Block Sync", confidence: 94, evidence: { quote: "meter numbers are 1EMH0008492715 and 1ISK0041928301.", timestamp: "28:30", speaker: "Consultant" } },
      "28e68255-1c6f-4cec-93a1-f13444060f26": { value: "Cellar under stairs", source: "Cross-Block Sync", confidence: 96 },
      "95a7efc3-2acd-4307-a42a-d973f618f6bc": { value: "Single-family house", source: "Transcript NLP", confidence: 97 },
      "bbb6898c-dffd-44d9-8e06-a42e5643d9de": {
        value: "Yes",
        source: "Speech + Photo Fusion",
        confidence: 95,
        evidence: {
          quote: "an old spinning Ferraris meter alongside the digital one. We'll need to replace the cabinet and merge the two meters.",
          timestamp: "12:19",
          speaker: "Consultant",
          photoId: "ph-b-cab-1",
          photoTitle: "Vintage Wooden-Backed Dual-Meter Cabinet",
          visualInference: "Two separate meters detected in vintage dual-meter cabinet (black Ferraris disc meter + digital meter).",
        },
      },
      "4e92c68d-178d-421d-bfe0-e730784e6feb": { value: "1EMH0008492715 / 1ISK0041928301", source: "Transcript NLP", confidence: 93 },
      "c72e7218-9c14-4299-84a9-f85a80aee8dc": { value: "Yes", source: "Speech + Photo Fusion", confidence: 95 },
      "2541a74d-d6fb-4c29-b866-1a159bdac688": {
        source: "Photo QA Alert",
        confidence: 34,
        retakePoolKey: "1.8.0",
        photos: [
          {
            id: "ph-b-180-bad",
            url: "/assets/photos/Gemini_Generated_Image_dojgfxdojgfxdojg.jpeg",
            title: "Blurry eBZ Meter Blinded by Camera Flash",
            qa: "fail",
            qaNote: "RETAKE REQUIRED: Direct flash reflection wipes out LCD digits & barcode.",
            ocr: "UNREADABLE (Glare)",
            tags: ["QA Fail: Flash Glare", "OCR Blocked"],
          },
        ],
      },
      "2dd18f63-5bfd-474b-81d0-f7a8f4ebc287": {
        source: "Photo Routing + OCR",
        confidence: 95,
        photos: [
          {
            id: "ph-b-hak-1",
            url: "/assets/photos/Gemini_Generated_Image_jqbxgmjqbxgmjqbx.jpeg",
            title: "Open 3x35A House Service Connection Box",
            qa: "pass",
            qaNote: "Sharp straight-on photo; 3 x 35 A fuse stencil legible",
            ocr: "3 x 35 A",
            tags: ["3×35 A Limit", "3-Phase NH"],
          },
        ],
      },
      "c53e0089-f574-4d16-87e6-12e4046ac946": {
        source: "Missing Slot",
        confidence: null,
        photos: [],
        gapPrompt: "Signed Power of Attorney (with IBAN/BIC) pending customer follow-up.",
      },
      "148134d0-069e-402e-8098-3799af32c279": {
        value: ["Correct brightness (adjust the brightness settings)", "Important areas photographed from different angles"],
        source: "Vision QA Auto-Check",
        confidence: 92,
      },
      // Grid Reg. (HP)
      "6e3005da-1499-4a57-91de-79d6f15719b5": { value: "14.03.1961", source: "Cross-Block Sync", confidence: 99 },
      "493519fa-c6eb-463f-bc3b-1585317f8716": { value: "Module 1", source: "Cross-Block Sync", confidence: 97 },
      "562091a5-de37-4c4a-93a9-500f85b53a52": { value: "EEBUS (digital)", source: "Cross-Block Sync", confidence: 96 },
      "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": { value: "1EMH0008492715", source: "Cross-Block Sync", confidence: 94 },
      "56a5c6e3-8b48-4181-9015-1ba7b54b6282": { value: "Cellar under stairs", source: "Cross-Block Sync", confidence: 96 },
      "3f99f655-a4fe-4fc8-87d0-411c9d5083c7": { value: "No", source: "Transcript NLP", confidence: 91 },
      "8725cdfd-dd2a-4a6f-8de6-a927291132ab": {
        source: "Cross-Block Sync · QA Alert",
        confidence: 34,
        retakePoolKey: "1.8.0",
        photos: [
          {
            id: "ph-b-180-bad-sync",
            url: "/assets/photos/Gemini_Generated_Image_dojgfxdojgfxdojg.jpeg",
            title: "Blurry eBZ Meter Blinded by Camera Flash",
            qa: "fail",
            qaNote: "RETAKE REQUIRED: Direct flash reflection wipes out LCD digits & barcode.",
            ocr: "UNREADABLE (Glare)",
            tags: ["QA Fail: Flash Glare", "Synced Slot"],
          },
        ],
      },
      "ddae4772-80e2-452f-b0a7-d32d8fc084e9": {
        source: "Cross-Block Sync",
        confidence: null,
        photos: [],
        gapPrompt: "Propagated slot — upload once in either Grid block to satisfy both.",
      },
    },
  },

  // =========================================================================
  // 2. FISCHER — Large PV + Battery + HP (All 9 official segments active)
  // =========================================================================
  {
    id: "app-fischer-2026",
    code: "REO-2026-0417",
    customer: "Rolf & Mrs. Fischer",
    address: "Birkenweg 8, 14532 Kleinmachnow",
    consultant: "Sarah Lindner",
    visitedAt: "28.11.2026",
    templateType: "h360Offer",
    scope: ["PV", "Heat Pump", "Grid (PV)", "Grid (HP)"],
    scopeSummary: "18 kWp PV + 30 kWh Battery + 13 kW HP + 11 kW Wallbox",
    propertySummary: "1940s/2000 SFH · 355 m² · 5 occupants · 1997 Oil Boiler (3,500 L/yr)",
    quoteValue: "€88,000 gross / €70,360 net",
    timeline: "2–3 months",
    pipelineMetrics: {
      audioDuration: "29:45",
      transcriptTurns: 342,
      noiseFilteredPct: 58,
      rawPhotos: 16,
      slottedPhotos: 15,
      ocrExtractions: 3,
      qaRetakes: 1,
      crossBlockSyncedFields: 6,
      aiAutofillPct: 91,
      avgConfidence: 93,
    },
    transcript: [
      { id: "tr-f1", time: "01:50", speaker: "Homeowner", role: "homeowner", noise: false, text: "We want as much PV as possible — ideally 18 kWp with a large 30 kWh battery plus heat pump and keep using our garage wallbox." },
      { id: "tr-f2", time: "05:12", speaker: "Homeowner", role: "homeowner", noise: false, text: "Our roof gets full sun all afternoon, completely unshaded on the street slope." },
      { id: "tr-f3", time: "06:04", speaker: "Consultant", role: "consultant", noise: false, text: "We should note the big mature oak right in front of the street facade and the overhead lines — we'll map the shaded area as excluded." },
      { id: "tr-f4", time: "10:40", speaker: "Homeowner", role: "homeowner", noise: false, text: "We do have an older 9 m² solar thermal collector on the back slope and an 800 W balcony solar setup from 2023." },
      { id: "tr-f5", time: "14:22", speaker: "Consultant", role: "consultant", noise: false, text: "The year-2000 white 2-bay meter cabinet in the cellar has an empty reserve bay — no replacement needed. Digital meter 1.8.0 reads 48,312.7 kWh." },
      { id: "tr-f6", time: "19:30", speaker: "Homeowner", role: "homeowner", noise: false, text: "Once the two green oil tanks come out in late October, the whole boiler room opens up. Target is 2 to 3 months." },
    ],
    prefill: {
      "6c27d96c-a094-4a04-a792-66b929c22029": { value: "As much as possible", source: "Transcript NLP", confidence: 98, evidence: { quote: "We want as much PV as possible — ideally 18 kWp with a large 30 kWh battery.", timestamp: "01:50", speaker: "Homeowner" } },
      "b5e75f13-f2fc-4213-8877-e749616d3f8e": { value: "Yes", source: "Transcript NLP", confidence: 95 },
      "9e6950c6-70b7-4121-acb7-f4a348826585": { value: "In 2-3 months", source: "Transcript NLP", confidence: 96, evidence: { quote: "Target is 2 to 3 months.", timestamp: "19:30", speaker: "Homeowner" } },
      "b9ff8b42-c19f-4c29-977e-0a5eaaf41984": { value: "No", source: "Transcript NLP", confidence: 93 },
      "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": { value: "No", source: "Transcript NLP", confidence: 95 },
      "f2e029d6-2700-460b-b79b-1c1789c52e39": { value: "Owner and primary residence", source: "Transcript NLP", confidence: 97 },
      "bd6aa2b7-d067-4bd8-8f8b-f002d9411e13": { value: "Yes", source: "Transcript NLP", confidence: 94 },
      "b3d365c5-3e1b-44f1-a790-d3f8cb089a81": {
        source: "Photo QA Alert",
        confidence: 29,
        retakePoolKey: "scaffolding",
        photos: [
          {
            id: "ph-f-scaf-bad",
            url: "/assets/photos/Gemini_Generated_Image_fyapcnfyapcnfyap.jpeg",
            title: "Blurry Backlit House Blocked by Finger & Glove",
            qa: "fail",
            qaNote: "RETAKE REQUIRED: Finger & work glove block upper-left frame, severe blur & sun flare.",
            ocr: "",
            tags: ["QA Fail: Finger in Frame", "Severe Blur", "Sun Flare"],
          },
        ],
      },
      "842e9534-7f80-452a-b4af-4f8159b44e9a": {
        source: "Photo Routing",
        confidence: 95,
        photos: [
          {
            id: "ph-f-roof-ok",
            url: "/assets/photos/Gemini_Generated_Image_lvx4omlvx4omlvx4.jpeg",
            title: "South-West Rear Roof Slope Overview",
            qa: "pass",
            qaNote: "Clear rear roof slope suitable for PV modules",
            ocr: "",
            tags: ["Rear Slope", "Clear Exposure"],
          },
        ],
      },
      "c917b002-098d-4a22-bc66-b1846b33a641": {
        source: "Speech ↔ Photo Conflict",
        confidence: 82,
        conflict: {
          id: "conf-f-shade",
          resolved: false,
          severity: "medium",
          title: "Speech ↔ Photo Mismatch: Roof Shading",
          spokenClaim: "Homeowner (05:12): \"Our roof gets full sun all afternoon, completely unshaded on the street slope.\"",
          photoReality: "Vision Audit (2ev91n): Mature oak tree blocks ~60% of central street roof slope + 4 overhead utility lines cross above ridge.",
          photoChips: ["Mature oak tree", "~60% slope shaded", "4 overhead lines", "2 dormers"],
          photoMeta: "Photo 2ev91n · street slope requires shading exclusion",
          aiReason: "The golden-hour photo clearly shows ~60% tree shadow and overhead lines across the street slope.",
          recommendedValue: "Keep photo in 'Roof surfaces not to cover' & adjust PV yield model",
        },
        photos: [
          {
            id: "ph-f-shade",
            url: "/assets/photos/Gemini_Generated_Image_2ev91n2ev91n2ev9.jpeg",
            title: "White House Heavily Shaded by Giant Oak Tree",
            qa: "caution",
            qaNote: "Sharp golden-hour image clearly exposing ~60% tree shadow & overhead wires",
            ocr: "",
            tags: ["Severe Tree Shading", "Overhead Power Lines", "2 Dormers"],
          },
        ],
      },
      "d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b": { value: "Frankfurt pan tile", source: "Visual Inference", confidence: 95 },
      "8386b490-4831-4fd2-b8b1-2b2029872d15": {
        source: "Photo Routing",
        confidence: 96,
        photos: [
          {
            id: "ph-f-tile",
            url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
            title: "Roof Tile Close-Up",
            qa: "pass",
            qaNote: "Crisp tile profile verified",
            ocr: "",
            tags: ["Frankfurt Pan Tile"],
          },
        ],
      },
      "9b1143a1-f60c-4c6a-8344-c20a9f6817ee": {
        source: "Photo Routing",
        confidence: 98,
        photos: [
          {
            id: "ph-f-cab",
            url: "/assets/photos/Gemini_Generated_Image_sevd9xsevd9xsevd.jpeg",
            title: "Modern 2-Bay White Basement Meter Cabinet",
            qa: "pass",
            qaNote: "Crisp focus, spare sealed meter bay & neat DIN rails verified",
            ocr: "CE",
            tags: ["Modern 2-Bay", "Spare Meter Field", "Compliant"],
          },
        ],
      },
      "9e18fc3f-02f8-4064-bc94-9179ee9393de": {
        value: "No",
        source: "Speech + Photo Fusion",
        confidence: 97,
        evidence: { quote: "Year-2000 white 2-bay meter cabinet in the cellar has an empty reserve bay — no replacement needed.", timestamp: "14:22", speaker: "Consultant", photoTitle: "Modern 2-Bay White Basement Meter Cabinet" },
      },
      "adf45a2f-3f33-4c4f-a737-c1ea25e40034": { value: "1EBZ0109284410", source: "Cross-Block Sync", confidence: 97 },
      // HP segments
      "b4da743f-5a00-4b3f-b8d5-2a2760ad8a3a": { value: ["Hot water storage tank"], source: "Transcript NLP", confidence: 95 },
      "1de0a7b5-efbc-484b-8b99-b7894753754a": {
        value: "Yes",
        source: "Speech + Photo Fusion",
        confidence: 99,
        evidence: { quote: "We do have an older 9 m² solar thermal collector on the back slope.", timestamp: "10:40", speaker: "Homeowner", photoIds: ["ph-f-st-1", "ph-f-st-2"], photoTitle: "Cream House Roof with 2 Solar Thermal Collectors" },
      },
      "4a8e978c-35ba-49ef-b311-dc0b423a03d7": {
        source: "Photo Routing",
        confidence: 97,
        photos: [
          {
            id: "ph-f-st-1",
            url: "/assets/photos/Gemini_Generated_Image_7y7qae7y7qae7y7q.jpeg",
            title: "Cream House Roof with 2 Solar Thermal Collectors",
            qa: "pass",
            qaNote: "Clear overview of existing flat-plate collectors to be removed for PV",
            ocr: "",
            tags: ["Solar Thermal", "Removal Planned"],
          },
          {
            id: "ph-f-st-2",
            url: "/assets/photos/Gemini_Generated_Image_n1y805n1y805n1y8.jpeg",
            title: "Close-Up of 2 Flat-Plate Solar Thermal Collectors",
            qa: "pass",
            qaNote: "Weathered copper pipe insulation noted",
            ocr: "",
            tags: ["Flat-Plate Collector", "Weathered Piping"],
          },
        ],
      },
      "aeea755f-d220-41f8-9175-f22d35fbc349": { value: "Older 9 m² solar thermal collector on back slope to be removed once PV is installed.", source: "Transcript NLP", confidence: 94 },
      "a154952f-5a94-4b6b-b528-904b8e5683f7": {
        source: "Photo Routing",
        confidence: 98,
        photos: [
          {
            id: "ph-f-oil",
            url: "/assets/photos/Gemini_Generated_Image_2lwd9u2lwd9u2lwd.jpeg",
            title: "Old Floor-Standing Oil Boiler & Two Green Tanks",
            qa: "pass",
            qaNote: "Captures oil boiler, bund wall & 2 translucent tanks for disposal quote",
            ocr: "",
            tags: ["Oil Tank Removal", "Bund Wall"],
          },
        ],
      },
      "4de79312-09c1-4786-af04-56ff91d32a12": { value: "90 cm wide × 202 cm high (direct cellar staircase)", source: "Transcript NLP", confidence: 93 },
      "7715652d-e2de-475b-9653-781ce74620f3": {
        source: "Photo Routing",
        confidence: 96,
        photos: [
          {
            id: "ph-f-ind",
            url: "/assets/photos/Gemini_Generated_Image_3pcwxa3pcwxa3pcw.jpeg",
            title: "Boiler Room Floor Footprint After Oil Tank Removal",
            qa: "pass",
            qaNote: "Clear tiled area once two oil tanks are removed",
            ocr: "",
            tags: ["Boiler Room"],
          },
        ],
      },
      "409f7ad8-414c-4014-9461-a28450eae8d7": {
        source: "Photo Routing",
        confidence: 95,
        photos: [
          {
            id: "ph-f-penin",
            url: "/assets/photos/Gemini_Generated_Image_ts3bdcts3bdcts3b.jpeg",
            title: "Marked Core-Drill Spot Inside Boiler Room",
            qa: "pass",
            qaNote: "Clear masonry drill zone",
            ocr: "",
            tags: ["Wall Penetration"],
          },
        ],
      },
      "aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9": {
        source: "Photo Routing",
        confidence: 98,
        photos: [
          {
            id: "ph-f-out",
            url: "/assets/photos/Gemini_Generated_Image_qodve7qodve7qodv.jpeg",
            title: "Staked-Out Outdoor Heat Pump Footprint on Lawn",
            qa: "pass",
            qaNote: "4 wooden stakes mark planned foundation pad with conduit ready",
            ocr: "",
            tags: ["Pre-Staked Pad", "Conduit Coiled"],
          },
        ],
      },
      "5dd345d5-89fc-4db5-a60c-31599a7fdf5c": {
        source: "Photo Routing",
        confidence: 94,
        photos: [
          {
            id: "ph-f-penout",
            url: "/assets/photos/Gemini_Generated_Image_djus69djus69djus.jpeg",
            title: "Exterior Plinth Core-Drill Spot",
            qa: "pass",
            qaNote: "Clear exterior wall sleeve target",
            ocr: "",
            tags: ["Exterior Plinth"],
          },
        ],
      },
      "a2aa5384-bca5-49f5-8528-3055955fa440": { value: "10-20 m", source: "Transcript NLP", confidence: 95 },
      // Grid Reg. PV & HP
      "5b22bc4f-0c46-4db2-acca-80a4c1ad48a5": { value: "Module 1", source: "Cross-Block Sync", confidence: 96 },
      "493519fa-c6eb-463f-bc3b-1585317f8716": { value: "Module 1", source: "Cross-Block Sync", confidence: 96 },
      "0c08e347-ba0f-481b-875a-622e45450818": { value: "Yes", source: "Transcript NLP", confidence: 97 },
      "f730f804-c238-4e42-aa2e-a58745297225": { value: "800 W balcony solar (Hoymiles micro-inverter, installed 2023)", source: "Transcript NLP", confidence: 94, evidence: { quote: "an 800 W balcony solar setup from 2023.", timestamp: "10:40", speaker: "Homeowner" } },
      "02312763-1094-45f4-89a8-7df62a843f2e": { value: "1EBZ0109284410", source: "Cross-Block Sync", confidence: 97 },
      "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": { value: "1EBZ0109284410", source: "Cross-Block Sync", confidence: 97 },
      "2541a74d-d6fb-4c29-b866-1a159bdac688": {
        source: "Photo Routing + OCR",
        confidence: 96,
        photos: [
          {
            id: "ph-f-180",
            url: "/assets/photos/Gemini_Generated_Image_7fn4l17fn4l17fn4.jpeg",
            title: "Digital Electricity Meter 1.8.0 Macro Reading",
            qa: "pass",
            qaNote: "High-contrast OBIS 1.8.0 reading extracted via OCR",
            ocr: "1.8.0 · 48,312.7 kWh",
            tags: ["OCR Verified", "48,312.7 kWh"],
          },
        ],
      },
      "8725cdfd-dd2a-4a6f-8de6-a927291132ab": {
        source: "Cross-Block Sync",
        confidence: 96,
        photos: [
          {
            id: "ph-f-180-sync",
            url: "/assets/photos/Gemini_Generated_Image_7fn4l17fn4l17fn4.jpeg",
            title: "Digital Electricity Meter 1.8.0 Macro Reading",
            qa: "pass",
            qaNote: "Propagated from Grid Reg. (PV)",
            ocr: "1.8.0 · 48,312.7 kWh",
            tags: ["Synced Photo", "48,312.7 kWh"],
          },
        ],
      },
    },
  },

  // =========================================================================
  // 3. HOFFMANN — Heat Pump Only (PV segments automatically removed!)
  // =========================================================================
  {
    id: "app-hoffmann-2026",
    code: "REO-2026-0415",
    customer: "Mr. & Mrs. Hoffmann",
    address: "Kastanienstraße 22, 14163 Berlin-Zehlendorf",
    consultant: "Lukas Meyer",
    visitedAt: "27.11.2026",
    templateType: "h360Offer",
    scope: ["Heat Pump", "Grid (HP)"],
    scopeSummary: "6 kW Heat Pump Only (Replacing Viessmann Oil Boiler)",
    propertySummary: "1980 mid-terrace house · 150 m² · 2 retired occupants · 900 L oil/yr",
    quoteValue: "€43,000 gross / €30,500 net",
    timeline: "In 2-3 months",
    pipelineMetrics: {
      audioDuration: "26:50",
      transcriptTurns: 290,
      noiseFilteredPct: 54,
      rawPhotos: 10,
      slottedPhotos: 10,
      ocrExtractions: 3,
      qaRetakes: 0,
      crossBlockSyncedFields: 4,
      aiAutofillPct: 100,
      avgConfidence: 96,
    },
    transcript: [
      { id: "tr-h1", time: "02:10", speaker: "Homeowner", role: "homeowner", noise: false, text: "We just renewed the roof with 3 flat solar thermal collectors last year, so no PV — just replacing the 2005 Viessmann oil boiler with a quiet 6 kW heat pump." },
      { id: "tr-h2", time: "09:45", speaker: "Consultant", role: "consultant", noise: false, text: "Your Ferraris meter reads 27,519.4 kWh — the grid operator will swap that to a smart meter automatically for § 14a EnWG Module 1 with EEBUS." },
      { id: "tr-h3", time: "18:20", speaker: "Consultant", role: "consultant", noise: false, text: "Indoor boiler room already has a clean tiled installation pad and clear 92 cm door access. Outdoor unit fits right along the paved gable path, about 6 meters from the neighbor." },
    ],
    prefill: {
      "b4da743f-5a00-4b3f-b8d5-2a2760ad8a3a": { value: ["Hot water storage tank"], source: "Transcript NLP", confidence: 96 },
      "1de0a7b5-efbc-484b-8b99-b7894753754a": {
        value: "Yes",
        source: "Speech + Photo Fusion",
        confidence: 99,
        evidence: { quote: "3 flat solar thermal collectors installed last year.", timestamp: "02:10", speaker: "Homeowner", photoId: "ph-h-st", photoTitle: "Roof with Flat-Plate Solar Thermal Collectors", visualInference: "Flat-plate solar thermal collectors verified on the exterior roof slope." },
      },
      "4a8e978c-35ba-49ef-b311-dc0b423a03d7": {
        source: "Photo Routing",
        confidence: 98,
        photos: [
          {
            id: "ph-h-st",
            url: "/assets/photos/Gemini_Generated_Image_7y7qae7y7qae7y7q.jpeg",
            title: "Roof with Flat-Plate Solar Thermal Collectors",
            qa: "pass",
            qaNote: "Clear exterior roof collector view",
            ocr: "",
            tags: ["Solar Thermal", "2025 Roof"],
          },
        ],
      },
      "aeea755f-d220-41f8-9175-f22d35fbc349": { value: "Existing hot water tank supported by 3 flat-plate solar thermal collectors (installed 2025).", source: "Transcript NLP", confidence: 95 },
      "a154952f-5a94-4b6b-b528-904b8e5683f7": {
        source: "Photo Routing",
        confidence: 97,
        photos: [
          {
            id: "ph-h-boiler",
            url: "/assets/photos/Gemini_Generated_Image_2lwd9u2lwd9u2lwd.jpeg",
            title: "2005 Viessmann Oil Boiler",
            qa: "pass",
            qaNote: "Clear boiler overview",
            ocr: "",
            tags: ["Oil Boiler"],
          },
        ],
      },
      "02baa8c8-cfca-40e3-a872-f7e2c1b1221e": {
        source: "Photo Routing",
        confidence: 95,
        photos: [
          {
            id: "ph-h-plate",
            url: "/assets/photos/Gemini_Generated_Image_xue694xue694xue6.jpeg",
            title: "Viessmann Boiler Nameplate",
            qa: "pass",
            qaNote: "Model & year legible",
            ocr: "Viessmann · 2005",
            tags: ["Typenschild"],
          },
        ],
      },
      "4de79312-09c1-4786-af04-56ff91d32a12": { value: "92 cm door width × 200 cm height — direct level access", source: "Transcript NLP", confidence: 97, evidence: { quote: "clear 92 cm door access.", timestamp: "18:20", speaker: "Consultant" } },
      "7715652d-e2de-475b-9653-781ce74620f3": {
        source: "Photo Routing",
        confidence: 97,
        photos: [
          {
            id: "ph-h-pad",
            url: "/assets/photos/Gemini_Generated_Image_b30evsb30evsb30e.jpeg",
            title: "Basement Boiler Room with Tiled Installation Pad",
            qa: "pass",
            qaNote: "Prepared 6×4 tiled floor pad & clear overhead piping",
            ocr: "",
            tags: ["Tiled Pad Ready", "Clear Ceiling"],
          },
        ],
      },
      "409f7ad8-414c-4014-9461-a28450eae8d7": {
        source: "Photo Routing",
        confidence: 95,
        photos: [
          {
            id: "ph-h-penin",
            url: "/assets/photos/Gemini_Generated_Image_ts3bdcts3bdcts3b.jpeg",
            title: "Marked Core-Drill Target Inside Boiler Room",
            qa: "pass",
            qaNote: "Unobstructed masonry wall",
            ocr: "",
            tags: ["Wall Penetration"],
          },
        ],
      },
      "aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9": {
        source: "Photo Routing",
        confidence: 96,
        photos: [
          {
            id: "ph-h-out",
            url: "/assets/photos/Gemini_Generated_Image_boe3nlboe3nlboe3.jpeg",
            title: "Clean Cream Gable Corner & Paved Walkway",
            qa: "pass",
            qaNote: "Even lighting, paved perimeter & outdoor tap verified",
            ocr: "",
            tags: ["Paved Perimeter", "Low Hedge"],
          },
        ],
      },
      "5dd345d5-89fc-4db5-a60c-31599a7fdf5c": {
        source: "Photo Routing",
        confidence: 94,
        photos: [
          {
            id: "ph-h-penout",
            url: "/assets/photos/Gemini_Generated_Image_djus69djus69djus.jpeg",
            title: "Exterior Plinth Core-Drill Spot",
            qa: "pass",
            qaNote: "Clear chalk mark on exterior plinth",
            ocr: "",
            tags: ["Exterior Plinth"],
          },
        ],
      },
      "a2aa5384-bca5-49f5-8528-3055955fa440": { value: "5-10 m", source: "Transcript NLP", confidence: 95, evidence: { quote: "about 6 meters from the neighbor.", timestamp: "18:20", speaker: "Consultant" } },
      // Grid Reg. (HP)
      "493519fa-c6eb-463f-bc3b-1585317f8716": { value: "Module 1", source: "Transcript NLP", confidence: 98 },
      "562091a5-de37-4c4a-93a9-500f85b53a52": { value: "EEBUS (digital)", source: "Transcript NLP", confidence: 97 },
      "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": { value: "FER-804921-DE (Swap to iMSys)", source: "Vision OCR + NLP", confidence: 95 },
      "56a5c6e3-8b48-4181-9015-1ba7b54b6282": { value: "Cellar hallway", source: "Transcript NLP", confidence: 94 },
      "3f99f655-a4fe-4fc8-87d0-411c9d5083c7": { value: "Yes", source: "Transcript NLP", confidence: 96 },
      "8725cdfd-dd2a-4a6f-8de6-a927291132ab": {
        source: "Photo Routing + OCR",
        confidence: 97,
        photos: [
          {
            id: "ph-h-180",
            url: "/assets/photos/Gemini_Generated_Image_a7y88la7y88la7y8.jpeg",
            title: "Analog Ferraris Meter Reading 27519.4 kWh",
            qa: "pass",
            qaNote: "Mechanical roller digits sharp & legible; analog meter flagged for swap",
            ocr: "27,519.4 kWh · 220/380V 5(60)A",
            tags: ["Ferraris Swap", "OCR Verified"],
          },
        ],
      },
    },
  },

  // =========================================================================
  // 4. WEBER — Fully Signed & Locked Deliverable (All 9 official segments locked)
  // =========================================================================
  {
    id: "app-weber-2026",
    code: "REO-2026-0412",
    customer: "Dr. Sabine Weber",
    address: "Müllerstraße 10, 13353 Berlin-Mitte",
    consultant: "Sarah Lindner",
    visitedAt: "26.11.2026",
    templateType: "h360Offer",
    scope: ["PV", "Heat Pump", "Grid (PV)", "Grid (HP)"],
    scopeSummary: "12.4 kWp PV + 10 kWh Battery + 9 kW Heat Pump",
    propertySummary: "Modernized 1998 SFH · 195 m² · 3 occupants · Modern white meter cabinet",
    quoteValue: "€64,500 gross / €49,800 net",
    timeline: "As soon as possible",
    lockAll: true,
    pipelineMetrics: {
      audioDuration: "24:15",
      transcriptTurns: 214,
      noiseFilteredPct: 49,
      rawPhotos: 12,
      slottedPhotos: 12,
      ocrExtractions: 4,
      qaRetakes: 0,
      crossBlockSyncedFields: 6,
      aiAutofillPct: 100,
      avgConfidence: 97,
    },
    transcript: [
      { id: "tr-w1", time: "01:40", speaker: "Homeowner", role: "homeowner", noise: false, text: "We'd like to move as soon as possible on a 12 kWp solar array and 9 kW air-to-water heat pump." },
      { id: "tr-w2", time: "08:15", speaker: "Consultant", role: "consultant", noise: false, text: "Modern white meter cabinet has three spare DIN rails and clean digital eHZ meter — ready for grid registration with zero rework." },
      { id: "tr-w3", time: "21:50", speaker: "Homeowner", role: "homeowner", noise: false, text: "Everything looks accurate — happy to sign off right here on the tablet." },
    ],
    prefill: {
      "6c27d96c-a094-4a04-a792-66b929c22029": { value: "10-15 kWp", source: "Transcript NLP", confidence: 99 },
      "b5e75f13-f2fc-4213-8877-e749616d3f8e": { value: "Yes", source: "Transcript NLP", confidence: 98 },
      "9e6950c6-70b7-4121-acb7-f4a348826585": { value: "As soon as possible", source: "Transcript NLP", confidence: 99 },
      "b9ff8b42-c19f-4c29-977e-0a5eaaf41984": { value: "No", source: "Transcript NLP", confidence: 97 },
      "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": { value: "No", source: "Transcript NLP", confidence: 98 },
      "f2e029d6-2700-460b-b79b-1c1789c52e39": { value: "Owner and primary residence", source: "Transcript NLP", confidence: 98 },
      "bd6aa2b7-d067-4bd8-8f8b-f002d9411e13": { value: "Yes", source: "Transcript NLP", confidence: 97 },
      "d9a11fbf-48f0-41ce-a06a-4ff3ad12a64b": { value: "Frankfurt pan tile", source: "Visual Inference", confidence: 98 },
      "9b1143a1-f60c-4c6a-8344-c20a9f6817ee": {
        source: "Photo Routing",
        confidence: 99,
        photos: [
          {
            id: "ph-w-cab",
            url: "/assets/photos/Gemini_Generated_Image_qej4l7qej4l7qej4.jpeg",
            title: "Clean Modern White Meter Cabinet (Straight-On)",
            qa: "pass",
            qaNote: "Straight-on, evenly lit, ample free DIN reserve slots",
            ocr: "",
            tags: ["Modern Cabinet", "Compliant"],
          },
        ],
      },
      "9e18fc3f-02f8-4064-bc94-9179ee9393de": { value: "No", source: "Speech + Photo Fusion", confidence: 99 },
      "adf45a2f-3f33-4c4f-a737-c1ea25e40034": { value: "1LOG0056129804", source: "Cross-Block Sync", confidence: 99 },
      "1de0a7b5-efbc-484b-8b99-b7894753754a": { value: "No", source: "Transcript NLP", confidence: 98 },
      "aeea755f-d220-41f8-9175-f22d35fbc349": { value: "200 L DHW cylinder in utility room.", source: "Transcript NLP", confidence: 96 },
      "4de79312-09c1-4786-af04-56ff91d32a12": { value: "95 cm wide × 205 cm high", source: "Transcript NLP", confidence: 98 },
      "aaa8f15f-fa0b-41ec-bb58-486e92a2e8d9": {
        source: "Photo Routing",
        confidence: 98,
        photos: [
          {
            id: "ph-w-out",
            url: "/assets/photos/Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg",
            title: "Flat Side Lawn Along Blank Stucco Wall",
            qa: "pass",
            qaNote: "Ideal flat side lawn clearance",
            ocr: "",
            tags: ["Verified Pad"],
          },
        ],
      },
      "a2aa5384-bca5-49f5-8528-3055955fa440": { value: "10-20 m", source: "Transcript NLP", confidence: 97 },
      "02312763-1094-45f4-89a8-7df62a843f2e": { value: "1LOG0056129804", source: "Cross-Block Sync", confidence: 99 },
      "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": { value: "1LOG0056129804", source: "Cross-Block Sync", confidence: 99 },
      "2541a74d-d6fb-4c29-b866-1a159bdac688": {
        source: "Photo Routing + OCR",
        confidence: 99,
        photos: [
          {
            id: "ph-w-180",
            url: "/assets/photos/Gemini_Generated_Image_r6syotr6syotr6sy.jpeg",
            title: "Digital Electricity Meter Showing 1.8.0 Reading",
            qa: "pass",
            qaNote: "Clear OBIS 1.8.0 register",
            ocr: "1.8.0 · 48,312.7 kWh",
            tags: ["OCR Verified"],
          },
        ],
      },
      "8725cdfd-dd2a-4a6f-8de6-a927291132ab": {
        source: "Cross-Block Sync",
        confidence: 99,
        photos: [
          {
            id: "ph-w-180-hp",
            url: "/assets/photos/Gemini_Generated_Image_r6syotr6syotr6sy.jpeg",
            title: "Digital Electricity Meter Showing 1.8.0 Reading",
            qa: "pass",
            qaNote: "Synced from Grid Reg. (PV)",
            ocr: "1.8.0 · 48,312.7 kWh",
            tags: ["OCR Verified"],
          },
        ],
      },
    },
  },
];
