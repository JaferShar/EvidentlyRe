// Official Reonic Checklist Loader & Segment Relevance Filter
// Single source of truth: data_reonic_big_hack/checklist.example.en.json (h360Offer)
// Zero custom checklists — uses Reonic's official blocks, segments, items, and UUIDs verbatim,
// only removing segments that are not relevant to a given site visit (e.g. HP not mentioned at all).

export const OFFICIAL_CHECKLIST_URL = "/assets/data/checklist.example.en.json";

// Stable metadata for the 4 official blocks in checklist.example.en.json
const BLOCK_META = [
  { id: "blk-pv", domain: "pv", isGridRegistration: false, badge: "PV", softBg: "#EBF9EE", displayColor: "#24A148" },
  { id: "blk-hp", domain: "hp", isGridRegistration: false, badge: "HP", softBg: "#EFF5FF", displayColor: "#1C71EF" },
  { id: "blk-grid-pv", domain: "pv", isGridRegistration: true, badge: "Grid PV", softBg: "#FAF0F7", displayColor: "#7B2465" },
  { id: "blk-grid-hp", domain: "hp", isGridRegistration: true, badge: "Grid HP", softBg: "#FFF4E8", displayColor: "#E06B00" },
];

// Cross-block shared fields across the official h360Offer UUIDs
export const OFFICIAL_CROSS_BLOCK_KEYS = {
  // Meter number (PV: Meter cabinet, Grid PV, Grid HP)
  "adf45a2f-3f33-4c4f-a737-c1ea25e40034": "meter_number",
  "02312763-1094-45f4-89a8-7df62a843f2e": "meter_number",
  "8d990f28-3dc4-43fc-9476-e34b06c5bb4f": "meter_number",
  // Meter location (Grid PV, Grid HP)
  "28e68255-1c6f-4cec-93a1-f13444060f26": "meter_location",
  "56a5c6e3-8b48-4181-9015-1ba7b54b6282": "meter_location",
  // Customer's date of birth (Grid PV, Grid HP)
  "04111cdb-40ae-4417-a193-33ded8e28e7d": "customer_dob",
  "6e3005da-1499-4a57-91de-79d6f15719b5": "customer_dob",
  // Option for reduced grid fees (§ 14a EnWG)
  "5b22bc4f-0c46-4db2-acca-80a4c1ad48a5": "enwg_14a",
  "493519fa-c6eb-463f-bc3b-1585317f8716": "enwg_14a",
  // Connection to the control box
  "f44ea8c2-194d-4f0a-acb8-e9c93513b6d4": "control_box",
  "562091a5-de37-4c4a-93a9-500f85b53a52": "control_box",
  // Photo of meter 1.8.0
  "2541a74d-d6fb-4c29-b866-1a159bdac688": "meter_180_photo",
  "8725cdfd-dd2a-4a6f-8de6-a927291132ab": "meter_180_photo",
  // Photo or file of the power of attorney
  "c53e0089-f574-4d16-87e6-12e4046ac946": "poa_photo",
  "ddae4772-80e2-452f-b0a7-d32d8fc084e9": "poa_photo",
};

// Standard Task 4 conditional visibility links keyed by official UUIDs
export const OFFICIAL_CONDITIONAL_ACTIONS = {
  // Scaffolding area photo shown when "Can scaffolding be put up?" = Yes
  "b3d365c5-3e1b-44f1-a790-d3f8cb089a81": {
    action: "show",
    itemId: "bd6aa2b7-d067-4bd8-8f8b-f002d9411e13",
    equals: "Yes",
    ruleLabel: "Shown when 'Can scaffolding be put up?' = Yes",
  },
  // Solar thermal photo shown when "Is there a solar thermal system?" = Yes
  "4a8e978c-35ba-49ef-b311-dc0b423a03d7": {
    action: "show",
    itemId: "1de0a7b5-efbc-484b-8b99-b7894753754a",
    equals: "Yes",
    ruleLabel: "Shown when 'Is there a solar thermal system?' = Yes",
  },
  // Existing PV system details shown when "Existing PV system (incl. balcony solar)" = Yes
  "f730f804-c238-4e42-aa2e-a58745297225": {
    action: "show",
    itemId: "0c08e347-ba0f-481b-875a-622e45450818",
    equals: "Yes",
    ruleLabel: "Shown when 'Existing PV system (incl. balcony solar)' = Yes",
  },
  // Both meter numbers shown when "Meters need merging?" = Yes
  "4e92c68d-178d-421d-bfe0-e730784e6feb": {
    action: "show",
    itemId: "bbb6898c-dffd-44d9-8e06-a42e5643d9de",
    equals: "Yes",
    ruleLabel: "Shown when 'Meters need merging?' = Yes",
  },
};

export function stripChecklistMarkup(text) {
  return String(text || "")
    .replace(/<\/?mark>/gi, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .trim();
}

export function inferSegmentDomain(blockName, segmentName, blockIndex = 0) {
  const segLow = String(segmentName || "").toLowerCase();
  const blkLow = String(blockName || "").toLowerCase();

  if (segLow.startsWith("hp:") || segLow.includes("heat pump") || blkLow.includes("heat pump")) {
    return "hp";
  }
  if (segLow.startsWith("pv:") || segLow.includes("pv system") || blkLow === "pv") {
    return "pv";
  }
  return BLOCK_META[blockIndex]?.domain || "general";
}

function slugSegmentId(blockIndex, segIndex, segName) {
  const slug = String(segName || `seg-${segIndex}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return `seg-${blockIndex}-${segIndex}-${slug || segIndex}`;
}

/**
 * Normalize Reonic's official checklist.example.en.json into a clean tree preserving
 * every official block, segment, item, part, and UUID verbatim.
 *
 * Multi-part Image items expand each ImagePart into its own upload task (per checklist.types.ts:
 * "Upload slots for photos, PDFs or videos. Every slot is a task of its own.") while retaining
 * `parentItemId` and `partId` so exports reconstruct the exact official schema.
 */
export function normalizeOfficialChecklist(rawTemplate) {
  if (!rawTemplate || !Array.isArray(rawTemplate.blocks)) {
    throw new Error("Invalid checklist template JSON");
  }

  const blocks = rawTemplate.blocks.map((rawBlock, bIdx) => {
    const meta = BLOCK_META[bIdx] || {
      id: `blk-${bIdx}`,
      domain: inferSegmentDomain(rawBlock.name, rawBlock.segments?.[0]?.name, bIdx),
      badge: rawBlock.name.slice(0, 8),
      softBg: "#EFF5FF",
      displayColor: rawBlock.backgroundColor || "#1C71EF",
    };

    const isGridReg = String(rawBlock.name || "").toLowerCase().includes("grid operator");
    const firstSegName = rawBlock.segments?.[0]?.name || "";
    const displayName =
      isGridReg && firstSegName
        ? `${rawBlock.name} (${firstSegName})`
        : rawBlock.name;

    const segments = (rawBlock.segments || []).map((rawSeg, sIdx) => {
      const segId = slugSegmentId(bIdx, sIdx, rawSeg.name);
      const segDomain = inferSegmentDomain(rawBlock.name, rawSeg.name, bIdx);
      const items = [];

      for (const rawItem of rawSeg.items || []) {
        const cleanDesc = stripChecklistMarkup(rawItem.description || "");
        const crossBlockKey = OFFICIAL_CROSS_BLOCK_KEYS[rawItem.id] || undefined;
        const conditionalAction =
          rawItem.conditionalAction || OFFICIAL_CONDITIONAL_ACTIONS[rawItem.id] || undefined;

        if (rawItem.type === "Image" && Array.isArray(rawItem.parts) && rawItem.parts.length > 0) {
          const isMultiPart = rawItem.parts.length > 1;
          for (const part of rawItem.parts) {
            const slotId = isMultiPart ? part.id : rawItem.id;
            const slotTitle = isMultiPart ? part.title : rawItem.title;
            const slotDesc = isMultiPart
              ? stripChecklistMarkup(part.description || rawItem.description || rawItem.title)
              : cleanDesc || stripChecklistMarkup(part.title || "");
            items.push({
              id: slotId,
              parentItemId: rawItem.id,
              partId: part.id,
              parentTitle: rawItem.title,
              type: "Image",
              title: slotTitle,
              description: slotDesc,
              required: Boolean(part.required),
              maxAttachments: part.maxAttachments || 10,
              allowedAttachmentType: part.allowedAttachmentType || "Image",
              crossBlockKey: OFFICIAL_CROSS_BLOCK_KEYS[slotId] || crossBlockKey,
              conditionalAction,
              rawItem,
              rawPart: part,
              blockId: meta.id,
              blockName: displayName,
              officialBlockName: rawBlock.name,
              blockColor: meta.displayColor,
              segmentId: segId,
              segmentName: rawSeg.name,
              domain: segDomain,
            });
          }
          continue;
        }

        if (rawItem.type === "Radio") {
          items.push({
            id: rawItem.id,
            type: "Radio",
            title: rawItem.title,
            description: cleanDesc,
            required: Boolean(rawItem.required),
            isDropdown: Boolean(rawItem.isDropdown),
            options: (rawItem.parts || []).map((p) => p.text),
            parts: (rawItem.parts || []).map((p) => ({ ...p })),
            crossBlockKey,
            conditionalAction,
            blockId: meta.id,
            blockName: displayName,
            officialBlockName: rawBlock.name,
            blockColor: meta.displayColor,
            segmentId: segId,
            segmentName: rawSeg.name,
            domain: segDomain,
          });
          continue;
        }

        if (rawItem.type === "Checkbox") {
          const parts = (rawItem.parts || []).map((p) => ({ ...p }));
          items.push({
            id: rawItem.id,
            type: "Checkbox",
            title: rawItem.title,
            description: cleanDesc,
            required: parts.some((p) => Boolean(p.required)),
            options: parts.map((p) => p.text),
            parts,
            crossBlockKey,
            conditionalAction,
            blockId: meta.id,
            blockName: displayName,
            officialBlockName: rawBlock.name,
            blockColor: meta.displayColor,
            segmentId: segId,
            segmentName: rawSeg.name,
            domain: segDomain,
          });
          continue;
        }

        if (rawItem.type === "Freetext") {
          items.push({
            id: rawItem.id,
            type: "Freetext",
            title: rawItem.title,
            description: cleanDesc,
            required: Boolean(rawItem.required),
            rows: rawItem.rows || 3,
            isSingleLine: Boolean(rawItem.isSingleLine),
            crossBlockKey,
            conditionalAction,
            blockId: meta.id,
            blockName: displayName,
            officialBlockName: rawBlock.name,
            blockColor: meta.displayColor,
            segmentId: segId,
            segmentName: rawSeg.name,
            domain: segDomain,
          });
          continue;
        }

        if (rawItem.type === "Signature") {
          items.push({
            id: rawItem.id,
            type: "Signature",
            title: rawItem.title,
            description: cleanDesc,
            required: Boolean(rawItem.required),
            locksSegment: Boolean(rawItem.locksSegment),
            signingPersonType: rawItem.signingPersonType || "User",
            blockId: meta.id,
            blockName: displayName,
            officialBlockName: rawBlock.name,
            blockColor: meta.displayColor,
            segmentId: segId,
            segmentName: rawSeg.name,
            domain: segDomain,
          });
          continue;
        }

        // Display-only items (Title, Description, etc.)
        items.push({
          id: rawItem.id,
          type: rawItem.type,
          title: rawItem.title || "",
          description: cleanDesc,
          required: false,
          displayOnly: true,
          blockId: meta.id,
          blockName: displayName,
          officialBlockName: rawBlock.name,
          blockColor: meta.displayColor,
          segmentId: segId,
          segmentName: rawSeg.name,
          domain: segDomain,
        });
      }

      return {
        id: segId,
        name: rawSeg.name,
        textColor: rawSeg.textColor || "#ffffff",
        backgroundColor: rawSeg.backgroundColor || rawBlock.backgroundColor || "#1C71EF",
        domain: segDomain,
        blockId: meta.id,
        blockName: displayName,
        officialBlockName: rawBlock.name,
        items,
      };
    });

    return {
      id: meta.id,
      name: displayName,
      officialName: rawBlock.name,
      badge: meta.badge,
      domain: meta.domain,
      isGridRegistration: Boolean(meta.isGridRegistration || isGridReg),
      color: meta.displayColor,
      backgroundColor: rawBlock.backgroundColor || meta.displayColor,
      textColor: rawBlock.textColor || "#ffffff",
      softBg: meta.softBg,
      segments,
    };
  });

  return {
    type: rawTemplate.type || "h360Offer",
    name: rawTemplate.name || "Evidently Checklist",
    blocks,
  };
}

/**
 * Flatten fillable items (Radio, Checkbox, Freetext, Image) from normalized blocks.
 * Excludes Signature (strict on-device boundary) and display-only Title/Description items.
 */
export function flattenFillableItems(normalizedChecklist, { allowedSegmentIds = null } = {}) {
  const allowedSet = allowedSegmentIds ? new Set(allowedSegmentIds) : null;
  const out = [];
  for (const block of normalizedChecklist.blocks || []) {
    for (const seg of block.segments || []) {
      if (allowedSet && !allowedSet.has(seg.id)) continue;
      for (const item of seg.items || []) {
        if (item.displayOnly || item.type === "Signature" || item.type === "Title" || item.type === "Description") {
          continue;
        }
        out.push(item);
      }
    }
  }
  return out;
}

export function listAllSegments(normalizedChecklist) {
  const out = [];
  for (const block of normalizedChecklist.blocks || []) {
    for (const seg of block.segments || []) {
      out.push({
        segmentId: seg.id,
        blockId: block.id,
        blockName: block.name,
        officialBlockName: block.officialName || block.name,
        segmentName: seg.name,
        domain: seg.domain,
        itemCount: seg.items.filter(
          (i) => !i.displayOnly && i.type !== "Title" && i.type !== "Description" && i.type !== "Signature"
        ).length,
      });
    }
  }
  return out;
}

/**
 * Deterministic relevance filter for official Reonic checklist BLOCKS.
 * Keeps every official block intact (never drops individual segments inside a block)
 * and completely removes whole blocks that are not mentioned or hinted at in the visit
 * (for example, hiding the PV/Solar block when the visit is strictly about heat pump placement).
 */
export function detectDomainRelevance({ transcript = "", briefText = "", task = "", photos = [] }) {
  const photoText = (photos || [])
    .map((p) => [p?.title, p?.tag, p?.qaNote, ...(Array.isArray(p?.tags) ? p.tags : [])].filter(Boolean).join(" "))
    .join(" ");

  const fullText = [task, briefText, transcript, photoText].filter(Boolean).join("\n");
  const lower = fullText.toLowerCase();

  if (!lower.trim()) {
    return {
      pvRelevant: true,
      hpRelevant: true,
      gridRelevant: true,
      pvMentioned: false,
      hpMentioned: false,
      gridMentioned: false,
      pvReason: "No transcript yet — keeping full official checklist",
      hpReason: "No transcript yet — keeping full official checklist",
      gridReason: "No transcript yet — keeping full official checklist",
    };
  }

  // Strip "solar thermal" / "solarthermie" before checking PV signals so solar thermal doesn't falsely trigger PV
  const textWithoutSolarThermal = lower
    .replace(/solar\s*thermal/gi, " ")
    .replace(/solarthermie/gi, " ");

  const pvNegated =
    /\b(no\s+pv|kein(?:e|en)?\s+pv|keine\s+photovoltaik|no\s+solar\s+panels?|without\s+pv|ohne\s+pv|ohne\s+photovoltaik|not\s+interested\s+in\s+pv|just\s+(?:a\s+|the\s+)?heat\s*pump|only\s+(?:a\s+|the\s+)?heat\s*pump|nur\s+(?:eine\s+|die\s+)?w[äa]rmepumpe)\b/i.test(
      textWithoutSolarThermal
    );

  const hpNegated =
    /\b(no\s+heat\s*pump|kein(?:e|en)?\s+w[äa]rmepumpe|without\s+(?:a\s+)?heat\s*pump|ohne\s+w[äa]rmepumpe|not\s+interested\s+in\s+(?:a\s+)?heat\s*pump|just\s+(?:a\s+|the\s+)?(?:pv|solar)|only\s+(?:a\s+|the\s+)?(?:pv|solar)|nur\s+(?:eine\s+|die\s+)?(?:pv|photovoltaik|solaranlage))\b/i.test(
      lower
    );

  const pvPositiveRegex =
    /\b(pv|photovoltaik|photovoltaic|solar\s*panels?|solaranlage|solar\s*modules?|solarmodule|solar\s*array|solar\s*offer|solar\s*on\s+the\s+roof|solar\s+system|kwp|wechselrichter|inverter|balkonkraftwerk|balcony\s*solar|feed-?in|einspeis|roof\s*tile|dachziegel|frankfurter\s*pfanne|frankfurt\s*pan\s*tile|beaver\s*tail|pantile|scaffolding|ger[üu]st|2\.8\.0|solarstrom|roof\s+solar)\b/i;

  const hpPositiveRegex =
    /\b(heat\s*pump|heatpump|w[äa]rmepumpe|waermepumpe|\bhp\b|gas\s*boiler|oil\s*boiler|boiler\s*room|heizkessel|heizraum|heizung|heating\s*system|hot\s*water\s*storage|warmwasser|instantaneous\s*water\s*heater|durchlauferhitzer|indoor\s*unit|outdoor\s*unit|au[ßs]eneinheit|inneneinheit|wall\s*penetration|wanddurchbruch|kernbohrung|core\s*hole|buffer\s*tank|pufferspeicher|oil\s*tank|[öo]ltank|solar\s*thermal|solarthermie|viessmann|vaillant)\b/i;

  const gridPositiveRegex =
    /\b(grid\s*operator|grid\s*registration|netzbetreiber|netzanmeldung|14a|enwg|eebus|control\s*box|steuerbox|rundsteuer|power\s*of\s*attorney|vollmacht|iban|meter\s*(?:cabinet|number|reading|swap|box)?|z[äa]hler(?:schrank|nummer|stand)?|1\.8\.0|2\.8\.0|ferraris|imsys|smart\s*meter|ehz|date\s*of\s*birth|geburtsdatum)\b/i;

  const pvPositive = pvPositiveRegex.test(textWithoutSolarThermal);
  const hpPositive = hpPositiveRegex.test(lower);
  const gridMentioned = gridPositiveRegex.test(lower);

  const pvMentioned = pvPositive && !pvNegated;
  const hpMentioned = hpPositive && !hpNegated;

  // Conservative fallback: if neither PV nor HP is mentioned at all, keep full official checklist
  if (!pvMentioned && !hpMentioned) {
    return {
      pvRelevant: true,
      hpRelevant: true,
      gridRelevant: true,
      pvMentioned: false,
      hpMentioned: false,
      gridMentioned,
      pvReason: "No domain keywords detected — keeping full official checklist",
      hpReason: "No domain keywords detected — keeping full official checklist",
      gridReason: "No domain keywords detected — keeping full official checklist",
    };
  }

  return {
    pvRelevant: pvMentioned,
    hpRelevant: hpMentioned,
    gridRelevant: gridMentioned,
    pvMentioned,
    hpMentioned,
    gridMentioned,
    pvReason: pvMentioned
      ? "PV / solar discussed or photographed"
      : pvNegated
        ? "PV explicitly excluded in visit"
        : "PV not mentioned or hinted at in visit",
    hpReason: hpMentioned
      ? "Heat pump / heating system discussed or photographed"
      : hpNegated
        ? "Heat pump explicitly excluded in visit"
        : "Heat pump not mentioned or hinted at in visit",
    gridReason: gridMentioned
      ? "Grid operator registration / meter discussed or photographed"
      : "Grid operator registration not mentioned or hinted at in visit",
  };
}

/**
 * Filter an official normalized checklist at the BLOCK level (never removing individual segments).
 * Unmentioned/unhinted blocks are completely excluded.
 * Returns `{ blocks, relevantBlockIds, removedBlocks, relevantSegmentIds, domains }`.
 */
export function filterRelevantBlocks(normalizedChecklist, context = {}) {
  const domains = detectDomainRelevance(context);
  const keptBlocks = [];
  const relevantBlockIds = [];
  const removedBlocks = [];
  const relevantSegmentIds = [];

  for (const block of normalizedChecklist.blocks || []) {
    let keep = true;
    let reason = "";

    if (block.domain === "pv" && !domains.pvRelevant) {
      keep = false;
      reason = domains.pvReason;
    } else if (block.domain === "hp" && !domains.hpRelevant) {
      keep = false;
      reason = domains.hpReason;
    } else if (block.isGridRegistration && !domains.gridRelevant) {
      keep = false;
      reason = domains.gridReason;
    }

    if (keep) {
      keptBlocks.push(block);
      relevantBlockIds.push(block.id);
      for (const seg of block.segments || []) {
        relevantSegmentIds.push(seg.id);
      }
    } else {
      removedBlocks.push({
        blockId: block.id,
        blockName: block.name,
        domain: block.domain,
        isGridRegistration: Boolean(block.isGridRegistration),
        reason,
      });
    }
  }

  // Safety fallback: never remove every block
  if (keptBlocks.length === 0 && (normalizedChecklist.blocks || []).length > 0) {
    const allBlocks = [...normalizedChecklist.blocks];
    return {
      blocks: allBlocks,
      relevantBlockIds: allBlocks.map((b) => b.id),
      removedBlocks: [],
      relevantSegmentIds: allBlocks.flatMap((b) => (b.segments || []).map((s) => s.id)),
      domains,
    };
  }

  return {
    blocks: keptBlocks,
    relevantBlockIds,
    removedBlocks,
    relevantSegmentIds,
    domains,
  };
}

// Backwards-compatible alias pointing to whole-block filtering
export const filterRelevantSegments = filterRelevantBlocks;

// Browser-side cached loader for Reonic's official checklist.example.en.json
let _cachedRawTemplate = null;
let _cachedNormalized = null;

export async function loadOfficialChecklistBrowser() {
  if (_cachedNormalized) return structuredClone(_cachedNormalized);
  const res = await fetch(OFFICIAL_CHECKLIST_URL, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Failed to load checklist (HTTP ${res.status})`);
  }
  _cachedRawTemplate = await res.json();
  _cachedNormalized = normalizeOfficialChecklist(_cachedRawTemplate);
  return structuredClone(_cachedNormalized);
}

export function getCachedOfficialRawTemplate() {
  return _cachedRawTemplate ? structuredClone(_cachedRawTemplate) : null;
}
