/**
 * Isomorphic Reonic Checklist Engine (`checklist.types.ts` compliant).
 *
 * Supports:
 * - Full 11-type Checklist hierarchy: Blocks -> Segments -> Items -> Parts
 * - Exact `ConditionalAction` visibility (`condition.type === "partFilled"`) on Blocks, Segments & Items
 * - Optional domain-smart conditional rules (e.g. Solar Thermal / Existing Balcony PV / Merged Meters)
 * - Automatic semantic Cross-Block Field Sync across arbitrary checklists sharing Reonic blocks
 * - Flattening/applying multimodal Gemini + Decision-1 deductions at per-ImagePart granularity
 * - Clean `h360Offer` JSON export preserving original UUIDs, `parts[]`, and strict signature boundaries
 */

export const DISPLAY_ONLY_ITEM_TYPES = new Set([
  "Title",
  "Description",
  "PlannedLayout",
  "Datasheets",
  "ComponentList",
  "CircuitPlan",
]);

export const CROSS_BLOCK_REGISTRY = {
  customer_dob: {
    key: "customer_dob",
    label: "Customer's date of birth",
    kind: "value",
  },
  enwg_14a: {
    key: "enwg_14a",
    label: "Option for reduced grid fees (§ 14a EnWG)",
    kind: "value",
  },
  control_box: {
    key: "control_box",
    label: "Connection to the control box",
    kind: "value",
  },
  meter_number: {
    key: "meter_number",
    label: "Main meter number",
    kind: "value",
  },
  meter_location: {
    key: "meter_location",
    label: "Meter location",
    kind: "value",
  },
  meter_180_photo: {
    key: "meter_180_photo",
    label: "Photo of meter 1.8.0 (number & reading)",
    kind: "photos",
  },
  poa_photo: {
    key: "poa_photo",
    label: "Power of attorney (IBAN/BIC)",
    kind: "photos",
  },
};

/**
 * Strip basic markdown tags (`**<mark>...</mark>**`) from Reonic checklist descriptions for clean UI display.
 */
export function cleanChecklistMarkdown(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/<\/?mark>/gi, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .trim();
}

/**
 * Detect shared cross-block fields semantically by title so ANY installer checklist
 * built from Reonic's PV / HP / Grid blocks automatically syncs repeated fields.
 */
export function detectCrossBlockKey(item, part = null) {
  const title = String(part?.title || item?.title || "").toLowerCase().trim();
  if (!title) return null;

  if (item.type === "Freetext") {
    if (title.includes("date of birth") || title.includes("geburtsdatum")) return "customer_dob";
    if (
      (title === "meter number" || title === "meter cabinet number" || title.includes("zählernummer")) &&
      !title.includes("both") &&
      !title.includes("merged")
    ) {
      return "meter_number";
    }
    if (title === "meter location" || title.includes("zählerstandort")) return "meter_location";
  }

  if (item.type === "Radio") {
    if (title.includes("14a") || title.includes("reduced grid fees")) return "enwg_14a";
    if (title.includes("connection to the control box") || title.includes("steuerbox")) return "control_box";
  }

  if (item.type === "Image") {
    if (title.includes("1.8.0")) return "meter_180_photo";
    if (title.includes("power of attorney") || title.includes("vollmacht")) return "poa_photo";
  }

  return null;
}

const BLOCK_PALETTE = [
  { match: /\bpv\b|solar/i, color: "#1F9440", softBg: "#EBF9EE", badge: "PV" },
  { match: /heat\s*pump|wärmepumpe|\bhp\b/i, color: "#1C71EF", softBg: "#EFF5FF", badge: "HP" },
  { match: /grid|netz/i, color: "#7B2465", softBg: "#FAF0F7", badge: "Grid" },
];

function resolveBlockStyle(blockName, rawBg, blockIdx) {
  const lower = String(blockName || "").toLowerCase();
  if (lower.includes("grid") && blockIdx >= 3) {
    return { color: "#D96500", softBg: "#FFF4E8", badge: "Grid (HP)" };
  }
  if (lower.includes("grid")) {
    return { color: "#7B2465", softBg: "#FAF0F7", badge: "Grid (PV)" };
  }
  for (const entry of BLOCK_PALETTE) {
    if (entry.match.test(lower)) return entry;
  }
  return {
    color: rawBg && rawBg !== "#ffffff" ? rawBg : "#1C71EF",
    softBg: "#F1F5FD",
    badge: `Block ${blockIdx + 1}`,
  };
}

/**
 * Instantiate a live stateful appraisal checklist from any `checklist.types.ts` template JSON.
 * Optionally wires implicit `partFilled` ConditionalActions on obvious follow-up items when
 * `enableSmartConditions` is true and the template itself omitted `conditionalAction`.
 */
export function instantiateChecklistTemplate(rawTemplate, { enableSmartConditions = true } = {}) {
  if (!rawTemplate || !Array.isArray(rawTemplate.blocks)) {
    throw new Error("Invalid Reonic checklist JSON: missing `blocks` array.");
  }

  const blocks = rawTemplate.blocks.map((rawBlock, bIdx) => {
    const style = resolveBlockStyle(rawBlock.name, rawBlock.backgroundColor, bIdx);
    const blockId = rawBlock.id || `blk-${bIdx}-${slugify(rawBlock.name)}`;

    const segments = (rawBlock.segments || []).map((rawSeg, sIdx) => {
      const segId = rawSeg.id || `seg-${bIdx}-${sIdx}-${slugify(rawSeg.name)}`;
      const rawItems = Array.isArray(rawSeg.items) ? rawSeg.items : [];

      const items = rawItems.map((rawItem, iIdx) => {
        const base = {
          id: rawItem.id || `item-${bIdx}-${sIdx}-${iIdx}`,
          type: rawItem.type,
          title: rawItem.title || "",
          description: cleanChecklistMarkdown(rawItem.description || ""),
          rawDescription: rawItem.description || "",
          conditionalAction: rawItem.conditionalAction ? structuredClone(rawItem.conditionalAction) : null,
          na: false,
          source: null,
          confidence: null,
          calibrated: false,
          calibrationMethod: null,
          probabilities: null,
          contradictionProb: null,
          groundingChecks: null,
          evidence: null,
          conflict: null,
          gapPrompt: "",
          placementSiteId: null,
        };

        if (rawItem.type === "Radio") {
          const parts = (rawItem.parts || []).map((p) => ({
            id: p.id,
            text: p.text,
          }));
          return {
            ...base,
            required: Boolean(rawItem.required),
            isDropdown: Boolean(rawItem.isDropdown),
            parts,
            options: parts.map((p) => p.text),
            selectedPartId: null,
            value: "",
            crossBlockKey: detectCrossBlockKey(rawItem),
          };
        }

        if (rawItem.type === "Checkbox") {
          const parts = (rawItem.parts || []).map((p) => ({
            id: p.id,
            text: p.text,
            required: Boolean(p.required),
            checked: false,
            na: false,
          }));
          return {
            ...base,
            required: parts.some((p) => p.required),
            parts,
            options: parts.map((p) => p.text),
            value: [],
            crossBlockKey: detectCrossBlockKey(rawItem),
          };
        }

        if (rawItem.type === "Image") {
          const parts = (rawItem.parts || []).map((p) => ({
            id: p.id,
            title: p.title || rawItem.title || "Photo upload",
            description: cleanChecklistMarkdown(p.description || ""),
            required: Boolean(p.required),
            maxAttachments: Number(p.maxAttachments || 10),
            allowedAttachmentType: p.allowedAttachmentType || "Image",
            photos: [],
            na: false,
            source: null,
            confidence: null,
            calibrated: false,
            probabilities: null,
            gapPrompt: "",
            crossBlockKey: detectCrossBlockKey(rawItem, p),
          }));
          return {
            ...base,
            required: parts.some((p) => p.required),
            parts,
            crossBlockKey: parts.length === 1 ? parts[0].crossBlockKey : null,
          };
        }

        if (rawItem.type === "Freetext") {
          return {
            ...base,
            required: Boolean(rawItem.required),
            rows: Number(rawItem.rows || 3),
            isSingleLine: Boolean(rawItem.isSingleLine),
            value: "",
            crossBlockKey: detectCrossBlockKey(rawItem),
          };
        }

        if (rawItem.type === "Signature") {
          return {
            ...base,
            required: Boolean(rawItem.required),
            locksSegment: Boolean(rawItem.locksSegment),
            signingPersonType: rawItem.signingPersonType || "User",
            signed: false,
            signedBy: "",
            signedAt: "",
            signatureDataUrl: "",
          };
        }

        // Display-only items (`Title`, `Description`, `PlannedLayout`, `Datasheets`, `ComponentList`, `CircuitPlan`)
        return {
          ...base,
          required: false,
          itemsToShow: rawItem.itemsToShow || [],
          datasheetItemsToShow: rawItem.datasheetItemsToShow || [],
          warrantyItemsToShow: rawItem.warrantyItemsToShow || [],
          instructionItemsToShow: rawItem.instructionItemsToShow || [],
        };
      });

      if (enableSmartConditions) {
        wireImplicitSegmentConditions(items);
      }

      return {
        id: segId,
        name: rawSeg.name || `Segment ${sIdx + 1}`,
        textColor: rawSeg.textColor || "#ffffff",
        backgroundColor: rawSeg.backgroundColor || style.color,
        conditionalAction: rawSeg.conditionalAction ? structuredClone(rawSeg.conditionalAction) : null,
        locked: false,
        items,
      };
    });

    return {
      id: blockId,
      name: rawBlock.name || `Block ${bIdx + 1}`,
      badge: style.badge,
      color: style.color,
      softBg: style.softBg,
      textColor: rawBlock.textColor || "#ffffff",
      backgroundColor: rawBlock.backgroundColor || style.color,
      conditionalAction: rawBlock.conditionalAction ? structuredClone(rawBlock.conditionalAction) : null,
      segments,
    };
  });

  return {
    name: rawTemplate.name || "Reonic h360Offer Site Checklist",
    type: rawTemplate.type || "h360Offer",
    blocks,
  };
}

/**
 * Wire genuine `checklist.types.ts` `partFilled` ConditionalActions for adjacent follow-up
 * items when the example JSON has none (e.g. "Is there a solar thermal system?" == Yes -> show photo slot).
 */
function wireImplicitSegmentConditions(items) {
  for (let i = 1; i < items.length; i++) {
    const curr = items[i];
    if (curr.conditionalAction) continue;
    const prev = items[i - 1];
    if (!prev || prev.type !== "Radio" || !Array.isArray(prev.parts)) continue;

    const yesPart = prev.parts.find((p) => /^yes$|^ja$/i.test(p.text.trim()));
    if (!yesPart) continue;

    const prevTitle = prev.title.toLowerCase();
    const currTitle = curr.title.toLowerCase();

    const isSolarThermalFollowup =
      prevTitle.includes("solar thermal") && currTitle.includes("solar thermal") && curr.type === "Image";
    const isExistingPvFollowup =
      prevTitle.includes("existing pv") && currTitle.includes("details of the existing") && curr.type === "Freetext";

    if (isSolarThermalFollowup || isExistingPvFollowup) {
      curr.conditionalAction = {
        action: "show",
        inferredRule: true,
        ruleLabel: `${prev.title} = "${yesPart.text}"`,
        condition: {
          type: "partFilled",
          filled: true,
          itemId: prev.id,
          partId: yesPart.id,
        },
      };
    }
  }

  // Also check "Meters need merging?" -> "If meters are merged: both meter numbers" within same segment
  const mergeRadio = items.find((it) => it.type === "Radio" && /meters?\s+need\s+merging/i.test(it.title));
  const mergeText = items.find((it) => it.type === "Freetext" && /if\s+meters\s+are\s+merged/i.test(it.title));
  if (mergeRadio && mergeText && !mergeText.conditionalAction) {
    // Note: in `checklist.types.ts`, an item condition references an earlier item; only attach if mergeRadio precedes mergeText
    if (items.indexOf(mergeRadio) < items.indexOf(mergeText)) {
      const yesPart = mergeRadio.parts.find((p) => /^yes$|^ja$/i.test(p.text.trim()));
      if (yesPart) {
        mergeText.conditionalAction = {
          action: "show",
          inferredRule: true,
          ruleLabel: `${mergeRadio.title} = "${yesPart.text}"`,
          condition: {
            type: "partFilled",
            filled: true,
            itemId: mergeRadio.id,
            partId: yesPart.id,
          },
        };
      }
    }
  }
}

function slugify(str) {
  return String(str || "item")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
}

/**
 * Locate `{ block, seg, item }` across an appraisal by `itemId`.
 */
export function findItemById(appraisal, itemId) {
  for (const block of appraisal.blocks || []) {
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        if (item.id === itemId) return { block, seg, item };
      }
    }
  }
  return null;
}

/**
 * Locate an ImagePart or CheckboxPart or RadioPart across an appraisal by `partId`.
 */
export function findPartById(appraisal, partId) {
  for (const block of appraisal.blocks || []) {
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        if (!Array.isArray(item.parts)) continue;
        const part = item.parts.find((p) => p.id === partId);
        if (part) return { block, seg, item, part };
      }
    }
  }
  return null;
}

export function hasPartPhotoFail(part) {
  return Array.isArray(part?.photos) && part.photos.some((ph) => ph.qa === "fail");
}

/**
 * Evaluate `partFilled` state per `checklist.types.ts`:
 * - Radio part: filled when selected (`item.selectedPartId === partId` or matching `item.value`)
 * - Checkbox part: filled when checked (`part.checked === true` or `item.value.includes(part.text)`)
 * - Image part: filled when it has >= 1 upload (`part.photos.length > 0`)
 * - Parts of a hidden item count as NOT filled!
 */
export function isPartFilled(appraisal, itemId, partId, visited = new Set()) {
  const guardKey = `${itemId}::${partId}`;
  if (visited.has(guardKey)) return false;
  visited.add(guardKey);

  const found = findItemById(appraisal, itemId);
  if (!found) return false;
  const { block, seg, item } = found;

  // Parts of a hidden block/segment/item count as not filled (`checklist.types.ts` line 68)
  if (!isBlockVisible(appraisal, block, visited)) return false;
  if (!isSegmentVisible(appraisal, block, seg, visited)) return false;
  if (!isItemVisible(appraisal, block, seg, item, visited)) return false;
  if (item.na) return false;

  if (item.type === "Radio") {
    if (item.selectedPartId) return item.selectedPartId === partId;
    const part = item.parts?.find((p) => p.id === partId);
    return Boolean(part && item.value === part.text);
  }

  if (item.type === "Checkbox") {
    const part = item.parts?.find((p) => p.id === partId);
    if (!part || part.na) return false;
    if (typeof part.checked === "boolean") return part.checked;
    return Array.isArray(item.value) && item.value.includes(part.text);
  }

  if (item.type === "Image") {
    const part = item.parts?.find((p) => p.id === partId);
    if (!part || part.na) return false;
    return Array.isArray(part.photos) && part.photos.length > 0;
  }

  return false;
}

function evaluateConditionalAction(appraisal, conditionalAction, visited = new Set()) {
  if (!conditionalAction) return true;
  if (appraisal.disableConditionalRules) return true;

  const { action, condition } = conditionalAction;

  // Official `checklist.types.ts` `partFilled` condition
  if (condition && condition.type === "partFilled") {
    const actualFilled = isPartFilled(appraisal, condition.itemId, condition.partId, visited);
    const holds = actualFilled === Boolean(condition.filled);
    return action === "show" ? holds : !holds;
  }

  // Legacy fallback (`{ action, itemId, equals }`)
  if (conditionalAction.itemId) {
    const target = findItemById(appraisal, conditionalAction.itemId);
    if (!target) return true;
    const vis = isItemVisible(appraisal, target.block, target.seg, target.item, visited);
    const val = vis ? target.item.value : null;
    const holds = Array.isArray(val) ? val.includes(conditionalAction.equals) : val === conditionalAction.equals;
    return action === "show" ? holds : !holds;
  }

  return true;
}

export function isBlockVisible(appraisal, block, visited = new Set()) {
  return evaluateConditionalAction(appraisal, block?.conditionalAction, visited);
}

export function isSegmentVisible(appraisal, block, seg, visited = new Set()) {
  if (!isBlockVisible(appraisal, block, visited)) return false;
  return evaluateConditionalAction(appraisal, seg?.conditionalAction, visited);
}

export function isItemVisible(appraisal, block, seg, item, visited = new Set()) {
  if (!isSegmentVisible(appraisal, block, seg, visited)) return false;
  return evaluateConditionalAction(appraisal, item?.conditionalAction, visited);
}

/**
 * Mutate a Radio item's selection cleanly, keeping `value` and `selectedPartId` synchronized.
 */
export function setRadioSelection(item, valueOrPartId) {
  if (!item || item.type !== "Radio") return;
  if (!valueOrPartId) {
    item.value = "";
    item.selectedPartId = null;
    return;
  }
  const byId = item.parts?.find((p) => p.id === valueOrPartId);
  if (byId) {
    item.selectedPartId = byId.id;
    item.value = byId.text;
    return;
  }
  const norm = String(valueOrPartId).trim().toLowerCase();
  const byText =
    item.parts?.find((p) => p.text.toLowerCase() === norm) ||
    item.parts?.find((p) => norm.startsWith(p.text.toLowerCase()));
  if (byText) {
    item.selectedPartId = byText.id;
    item.value = byText.text;
  } else {
    item.selectedPartId = null;
    item.value = String(valueOrPartId);
  }
}

/**
 * Mutate a Checkbox item's checked parts cleanly, keeping `parts[].checked` and `item.value[]` in sync.
 */
export function setCheckboxSelections(item, selectedTextsOrIds) {
  if (!item || item.type !== "Checkbox") return;
  const arr = Array.isArray(selectedTextsOrIds) ? selectedTextsOrIds : [];
  const normSet = new Set(arr.map((x) => String(x).trim().toLowerCase()));
  const values = [];
  for (const p of item.parts || []) {
    const matched = normSet.has(p.id.toLowerCase()) || normSet.has(p.text.toLowerCase());
    p.checked = matched;
    if (matched) values.push(p.text);
  }
  item.value = values;
}

/**
 * Propagate shared facts (value or ImagePart photos) across all matching `crossBlockKey` targets.
 */
export function propagateCrossBlockSync(appraisal, crossBlockKey, { sourceId = null, value = undefined, na = undefined, photos = undefined, sourceLabel = "Cross-Block Sync", confidence = 100 } = {}) {
  if (!crossBlockKey) return 0;
  let synced = 0;

  for (const block of appraisal.blocks || []) {
    for (const seg of block.segments || []) {
      if (seg.locked) continue;
      for (const item of seg.items || []) {
        if (item.type === "Image") {
          for (const part of item.parts || []) {
            if (part.id === sourceId || item.id === sourceId) continue;
            if (part.crossBlockKey === crossBlockKey) {
              if (photos !== undefined) {
                part.photos = structuredClone(photos);
                part.source = sourceLabel;
                part.confidence = confidence;
              }
              if (na !== undefined) part.na = na;
              synced += 1;
            }
          }
        } else if (item.id !== sourceId && item.crossBlockKey === crossBlockKey) {
          if (value !== undefined) {
            if (item.type === "Radio") setRadioSelection(item, value);
            else if (item.type === "Checkbox") setCheckboxSelections(item, value);
            else item.value = value;
          }
          if (na !== undefined) item.na = na;
          item.source = sourceLabel;
          item.confidence = confidence;
          synced += 1;
        }
      }
    }
  }
  return synced;
}

/**
 * Evaluate completion, flags, conflicts, retakes & gaps for one segment (`checklist.types.ts` task semantics).
 */
export function evaluateChecklistSegment(appraisal, block, seg) {
  let reqTotal = 0;
  let reqDone = 0;
  let nonSigReqMissing = 0;
  let conflicts = 0;
  let retakes = 0;
  let gaps = 0;
  let hiddenCount = 0;
  let fillableTasksTotal = 0;
  let fillableTasksFilled = 0;

  if (!isSegmentVisible(appraisal, block, seg)) {
    return {
      visible: false,
      reqTotal: 0,
      reqDone: 0,
      nonSigReqMissing: 0,
      conflicts: 0,
      retakes: 0,
      gaps: 0,
      hiddenCount: seg.items?.length || 0,
      fillableTasksTotal: 0,
      fillableTasksFilled: 0,
      canSign: false,
    };
  }

  for (const item of seg.items || []) {
    if (!isItemVisible(appraisal, block, seg, item)) {
      hiddenCount += 1;
      continue;
    }
    if (DISPLAY_ONLY_ITEM_TYPES.has(item.type)) continue;

    if (item.conflict && !item.conflict.resolved && !item.na) {
      conflicts += 1;
    }

    if (item.type === "Signature") {
      if (item.required) {
        reqTotal += 1;
        if (item.signed) reqDone += 1;
      }
      continue;
    }

    if (item.type === "Radio") {
      fillableTasksTotal += 1;
      const filled = Boolean(item.na || item.selectedPartId || (item.value && String(item.value).trim()));
      if (filled) fillableTasksFilled += 1;
      if (item.required) {
        reqTotal += 1;
        if (filled) reqDone += 1;
        else {
          nonSigReqMissing += 1;
          gaps += 1;
        }
      }
      continue;
    }

    if (item.type === "Freetext") {
      fillableTasksTotal += 1;
      const filled = Boolean(item.na || (item.value && String(item.value).trim().length > 0));
      if (filled) fillableTasksFilled += 1;
      if (item.required) {
        reqTotal += 1;
        if (filled) reqDone += 1;
        else {
          nonSigReqMissing += 1;
          gaps += 1;
        }
      }
      continue;
    }

    if (item.type === "Checkbox") {
      // Every CheckboxPart is an independent task (`checklist.types.ts` line 80)
      const parts = item.parts || [];
      if (parts.length > 0) {
        const anyChecked = parts.some((p) => p.checked);
        fillableTasksTotal += 1;
        if (item.na || anyChecked) fillableTasksFilled += 1;
        for (const p of parts) {
          if (p.required) {
            reqTotal += 1;
            if (item.na || p.na || p.checked) reqDone += 1;
            else {
              nonSigReqMissing += 1;
              gaps += 1;
            }
          }
        }
      }
      continue;
    }

    if (item.type === "Image") {
      // Every ImagePart is an independent upload slot task (`checklist.types.ts` line 110)
      for (const part of item.parts || []) {
        fillableTasksTotal += 1;
        const fail = !item.na && !part.na && hasPartPhotoFail(part);
        if (fail) retakes += 1;
        const hasValidUpload = Array.isArray(part.photos) && part.photos.length > 0 && !fail;
        const done = Boolean(item.na || part.na || hasValidUpload);
        if (done) fillableTasksFilled += 1;

        if (part.required) {
          reqTotal += 1;
          if (done) {
            reqDone += 1;
          } else {
            nonSigReqMissing += 1;
            if (!fail) gaps += 1;
          }
        }
      }
    }
  }

  return {
    visible: true,
    reqTotal,
    reqDone,
    nonSigReqMissing,
    conflicts,
    retakes,
    gaps,
    hiddenCount,
    fillableTasksTotal,
    fillableTasksFilled,
    canSign: nonSigReqMissing === 0 && conflicts === 0 && retakes === 0,
  };
}

/**
 * Evaluate the entire multi-block Reonic checklist appraisal and compile prioritized planner flags.
 */
export function evaluateChecklistAppraisal(appraisal) {
  let reqTotal = 0;
  let reqDone = 0;
  let conflicts = 0;
  let retakes = 0;
  let gaps = 0;
  let needsHuman = 0;
  let totalSegments = 0;
  let lockedSegments = 0;
  let totalSignatures = 0;
  let signedSignatures = 0;
  let fillableTasksTotal = 0;
  let fillableTasksFilled = 0;

  const seenGapKeys = new Set();
  const seenRetakeKeys = new Set();
  const queue = [];

  for (const block of appraisal.blocks || []) {
    if (!isBlockVisible(appraisal, block)) continue;

    for (const seg of block.segments || []) {
      if (!isSegmentVisible(appraisal, block, seg)) continue;
      totalSegments += 1;
      if (seg.locked) lockedSegments += 1;

      const sEval = evaluateChecklistSegment(appraisal, block, seg);
      reqTotal += sEval.reqTotal;
      reqDone += sEval.reqDone;
      fillableTasksTotal += sEval.fillableTasksTotal;
      fillableTasksFilled += sEval.fillableTasksFilled;

      for (const item of seg.items || []) {
        if (!isItemVisible(appraisal, block, seg, item)) continue;
        if (DISPLAY_ONLY_ITEM_TYPES.has(item.type)) continue;

        if (item.type === "Signature") {
          totalSignatures += 1;
          if (item.signed) signedSignatures += 1;
          continue;
        }

        if (item.conflict && !item.conflict.resolved && !item.na) {
          conflicts += 1;
          queue.push({
            kind: "conflict",
            severity: "high",
            blockId: block.id,
            blockName: block.name,
            segmentId: seg.id,
            segmentName: seg.name,
            itemId: item.id,
            partId: null,
            title: item.conflict.title || `Conflict: ${item.title}`,
            detail: item.conflict.photoReality || item.conflict.spokenClaim || "Spoken claim conflicts with site photo / engineering check.",
          });
        } else if (!item.na && item.confidence != null && item.confidence > 0 && item.confidence < 75) {
          needsHuman += 1;
          queue.push({
            kind: "needs_human",
            severity: "medium",
            blockId: block.id,
            blockName: block.name,
            segmentId: seg.id,
            segmentName: seg.name,
            itemId: item.id,
            partId: null,
            title: `Low Confidence (${item.confidence}%): ${item.title}`,
            detail: item.evidence?.note || "Calibrated probability below 75% threshold — verify before locking.",
          });
        }

        if (item.type === "Image") {
          for (const part of item.parts || []) {
            if (item.na || part.na) continue;
            const dedup = part.crossBlockKey || `${item.id}::${part.id}`;
            if (hasPartPhotoFail(part)) {
              if (!seenRetakeKeys.has(dedup)) {
                seenRetakeKeys.add(dedup);
                retakes += 1;
                const bad = part.photos.find((p) => p.qa === "fail");
                queue.push({
                  kind: "retake",
                  severity: "high",
                  blockId: block.id,
                  blockName: block.name,
                  segmentId: seg.id,
                  segmentName: seg.name,
                  itemId: item.id,
                  partId: part.id,
                  title: `Photo QA Retake: ${part.title}`,
                  detail: bad?.qaNote || "Photo failed QA check (glare, blur, finger/boot obstruction).",
                });
              }
            } else if (part.required && (!part.photos || part.photos.length === 0)) {
              if (!seenGapKeys.has(dedup)) {
                seenGapKeys.add(dedup);
                gaps += 1;
                queue.push({
                  kind: "gap",
                  severity: "medium",
                  blockId: block.id,
                  blockName: block.name,
                  segmentId: seg.id,
                  segmentName: seg.name,
                  itemId: item.id,
                  partId: part.id,
                  title: `Missing Photo Slot: ${part.title}`,
                  detail: part.gapPrompt || `Required upload slot in "${item.title}" has 0 photos attached.`,
                });
              }
            }
          }
        } else if (item.required && !item.na) {
          const filled =
            item.type === "Radio"
              ? Boolean(item.selectedPartId || (item.value && String(item.value).trim()))
              : item.type === "Freetext"
                ? Boolean(item.value && String(item.value).trim())
                : item.type === "Checkbox"
                  ? (item.parts || []).every((p) => !p.required || p.na || p.checked)
                  : true;
          if (!filled) {
            const dedup = item.crossBlockKey || item.id;
            if (!seenGapKeys.has(dedup)) {
              seenGapKeys.add(dedup);
              gaps += 1;
              queue.push({
                kind: "gap",
                severity: "medium",
                blockId: block.id,
                blockName: block.name,
                segmentId: seg.id,
                segmentName: seg.name,
                itemId: item.id,
                partId: null,
                title: `Missing Required: ${item.title}`,
                detail: item.gapPrompt || "Not answered in transcript or site photos — enter manually or mark N/A.",
              });
            }
          }
        }
      }
    }
  }

  const pct = reqTotal > 0 ? Math.round((reqDone / reqTotal) * 100) : 100;
  const taskFillPct = fillableTasksTotal > 0 ? Math.round((fillableTasksFilled / fillableTasksTotal) * 100) : 100;

  let status = "review";
  let statusLabel = "Needs Review";
  if (lockedSegments === totalSegments && totalSegments > 0 && conflicts === 0 && retakes === 0 && gaps === 0) {
    status = "locked";
    statusLabel = "Signed & Locked";
  } else if (conflicts > 0 || retakes > 0) {
    status = "conflicts";
    statusLabel = "Conflicts & Retakes";
  } else if (gaps === 0 && (totalSignatures === 0 || signedSignatures < totalSignatures)) {
    status = "ready";
    statusLabel = "Ready to Sign";
  }

  return {
    reqTotal,
    reqDone,
    pct,
    taskFillPct,
    fillableTasksTotal,
    fillableTasksFilled,
    conflicts,
    retakes,
    gaps,
    needsHuman,
    totalFlags: conflicts + retakes + gaps + needsHuman,
    totalSegments,
    lockedSegments,
    totalSignatures,
    signedSignatures,
    status,
    statusLabel,
    queue,
  };
}

/**
 * Flatten visible fillable items/ImageParts into `/api/checklist/deduce` request items.
 */
export function buildDeduceItemsPayload(appraisal, { segmentId = null } = {}) {
  const payload = [];
  for (const block of appraisal.blocks || []) {
    if (!isBlockVisible(appraisal, block)) continue;
    for (const seg of block.segments || []) {
      if (!isSegmentVisible(appraisal, block, seg)) continue;
      if (segmentId && seg.id !== segmentId) continue;
      if (seg.locked) continue;

      for (const item of seg.items || []) {
        if (!isItemVisible(appraisal, block, seg, item)) continue;
        if (DISPLAY_ONLY_ITEM_TYPES.has(item.type) || item.type === "Signature") continue;

        if (item.type === "Image") {
          for (const part of item.parts || []) {
            payload.push({
              id: `${item.id}::${part.id}`,
              itemId: item.id,
              partId: part.id,
              type: "Image",
              required: Boolean(part.required),
              title: part.title && part.title !== item.title ? `${item.title} — ${part.title}` : item.title,
              description: [item.description, part.description].filter(Boolean).join(" · "),
              maxAttachments: part.maxAttachments || 10,
            });
          }
        } else {
          payload.push({
            id: item.id,
            itemId: item.id,
            partId: null,
            type: item.type,
            required: Boolean(item.required),
            title: `${block.badge}: ${item.title}`,
            rawTitle: item.title,
            description: item.description || "",
            options: item.options || [],
          });
        }
      }
    }
  }
  return payload;
}

/**
 * Apply calibrated results from `/api/checklist/deduce` back onto a live Reonic checklist instance.
 */
export function applyDeduceResultsToAppraisal(appraisal, results, photoByIdMap = new Map()) {
  if (!Array.isArray(results)) return { updated: 0, conflicts: 0 };
  let updated = 0;
  let conflicts = 0;

  for (const r of results) {
    const rawKey = String(r.itemId || "");
    const [itemId, partId] = rawKey.includes("::") ? rawKey.split("::") : [rawKey, null];
    const found = findItemById(appraisal, itemId);
    if (!found || found.seg.locked) continue;
    const { item } = found;

    if (item.type === "Image" && partId) {
      const part = (item.parts || []).find((p) => p.id === partId);
      if (!part) continue;
      const matched = (r.matchedPhotoIds || [])
        .map((pid) => photoByIdMap.get(pid))
        .filter(Boolean)
        .slice(0, part.maxAttachments || 10);

      if (matched.length > 0) {
        part.photos = matched.map((ph) => structuredClone(ph));
        part.source = r.calibrated ? "Decision-1 Vision" : "Gemini 4 Vision";
        part.confidence = r.confidence ?? 90;
        part.calibrated = Boolean(r.calibrated);
        part.probabilities = r.probabilities || null;
        part.na = false;
        updated += 1;
        if (part.crossBlockKey) {
          propagateCrossBlockSync(appraisal, part.crossBlockKey, {
            sourceId: part.id,
            photos: part.photos,
            sourceLabel: "Cross-Block Sync",
            confidence: part.confidence,
          });
        }
      } else if (r.status === "missing") {
        part.gapPrompt = r.missingHint || part.gapPrompt;
      }
      continue;
    }

    item.calibrated = Boolean(r.calibrated);
    item.calibrationMethod = r.calibrationMethod || null;
    item.probabilities = r.probabilities || null;
    item.contradictionProb = r.contradictionProb ?? null;
    item.groundingChecks = r.groundingChecks || null;

    if (r.status === "missing") {
      item.gapPrompt = r.missingHint || item.gapPrompt;
      if (!item.value || (Array.isArray(item.value) && item.value.length === 0)) {
        item.confidence = 0;
        item.source = "Missing";
      }
      continue;
    }

    if (r.status === "contradiction") {
      conflicts += 1;
      const recVal = r.recommendedValue || r.photoValue || r.value;
      if (item.type === "Radio") setRadioSelection(item, recVal);
      else if (item.type === "Freetext") item.value = recVal || "";
      item.conflict = {
        resolved: false,
        title: `Speech ↔ Photo Contradiction: ${item.title}`,
        spokenClaim: r.spokenReason || (r.spokenValue ? `Transcript states "${r.spokenValue}"` : r.evidenceQuote || ""),
        photoReality: r.photoReason || r.visualNote || (r.photoValue ? `Site photo shows "${r.photoValue}"` : ""),
        recommendedValue: recVal || "",
      };
    } else {
      item.conflict = null;
      if (item.type === "Radio") setRadioSelection(item, r.value);
      else if (item.type === "Checkbox") setCheckboxSelections(item, r.values || []);
      else if (item.type === "Freetext") item.value = r.value || "";
    }

    item.na = false;
    item.confidence = r.confidence ?? 85;
    item.source = r.calibrated ? "Gemini 4 + Decision-1" : "Gemini 4";

    const matchedPhoto = (r.matchedPhotoIds || []).map((pid) => photoByIdMap.get(pid)).find(Boolean);
    item.evidence = {
      quote: r.evidenceQuote || "",
      timestamp: extractTimestampFromQuote(r.evidenceQuote || ""),
      speaker: extractSpeakerFromQuote(r.evidenceQuote || ""),
      visualInference: r.visualNote || r.photoReason || "",
      photoUrl: matchedPhoto?.url || matchedPhoto?.dataBase64 || "",
      photoTitle: matchedPhoto?.title || "",
      photoIds: r.matchedPhotoIds || [],
    };

    if (item.crossBlockKey) {
      propagateCrossBlockSync(appraisal, item.crossBlockKey, {
        sourceId: item.id,
        value: item.value,
        sourceLabel: "Cross-Block Sync",
        confidence: item.confidence,
      });
    }
    updated += 1;
  }

  return { updated, conflicts };
}

function extractTimestampFromQuote(q) {
  const m = String(q || "").match(/\[?(\d{1,2}:\d{2})\]?/);
  return m ? m[1].padStart(5, "0") : "";
}

function extractSpeakerFromQuote(q) {
  const m = String(q || "").match(/\b(Homeowner|Consultant|Appraiser|Partner|Customer|Mrs?\.\s+[A-Z][a-z]+)\b/i);
  return m ? m[1] : "Transcript";
}

/**
 * Export a filled Reonic checklist back into schema-faithful `h360Offer` JSON with full provenance.
 */
export function exportReonicChecklistJson(appraisal) {
  const ev = evaluateChecklistAppraisal(appraisal);
  return {
    schema: "reonic.checklist.v1",
    type: appraisal.templateType || "h360Offer",
    exportedAt: new Date().toISOString(),
    appraisalId: appraisal.id,
    code: appraisal.code,
    customer: appraisal.customer,
    address: appraisal.address,
    consultant: appraisal.consultant,
    status: ev.statusLabel,
    completionPct: ev.pct,
    taskFillPct: ev.taskFillPct,
    openFlags: ev.queue,
    blocks: (appraisal.blocks || []).map((block) => ({
      name: block.name,
      textColor: block.textColor,
      backgroundColor: block.backgroundColor,
      visible: isBlockVisible(appraisal, block),
      ...(block.conditionalAction ? { conditionalAction: block.conditionalAction } : {}),
      segments: (block.segments || []).map((seg) => ({
        name: seg.name,
        textColor: seg.textColor,
        backgroundColor: seg.backgroundColor,
        visible: isSegmentVisible(appraisal, block, seg),
        locked: Boolean(seg.locked),
        ...(seg.conditionalAction ? { conditionalAction: seg.conditionalAction } : {}),
        items: (seg.items || []).map((item) => {
          const itemVisible = isItemVisible(appraisal, block, seg, item);
          const out = {
            id: item.id,
            type: item.type,
            title: item.title,
            visible: itemVisible,
            ...(item.conditionalAction ? { conditionalAction: item.conditionalAction } : {}),
          };

          if (item.type === "Radio") {
            return {
              ...out,
              required: item.required,
              na: item.na,
              selectedPartId: item.selectedPartId,
              value: item.value,
              confidence: item.confidence,
              calibrated: item.calibrated,
              source: item.source,
              evidence: item.evidence,
              conflict: item.conflict,
              parts: item.parts.map((p) => ({
                id: p.id,
                text: p.text,
                filled: itemVisible && !item.na && item.selectedPartId === p.id,
              })),
            };
          }

          if (item.type === "Checkbox") {
            return {
              ...out,
              na: item.na,
              confidence: item.confidence,
              calibrated: item.calibrated,
              source: item.source,
              evidence: item.evidence,
              parts: item.parts.map((p) => ({
                id: p.id,
                text: p.text,
                required: p.required,
                na: p.na,
                filled: itemVisible && !item.na && !p.na && Boolean(p.checked),
              })),
            };
          }

          if (item.type === "Image") {
            return {
              ...out,
              na: item.na,
              parts: item.parts.map((p) => ({
                id: p.id,
                title: p.title,
                required: p.required,
                maxAttachments: p.maxAttachments,
                allowedAttachmentType: p.allowedAttachmentType,
                na: p.na,
                filled: itemVisible && !item.na && !p.na && p.photos.length > 0 && !hasPartPhotoFail(p),
                confidence: p.confidence,
                source: p.source,
                attachments: (p.photos || []).map((ph) => ({
                  id: ph.id,
                  title: ph.title,
                  url: ph.url,
                  qa: ph.qa,
                  qaNote: ph.qaNote,
                  ocr: ph.ocr,
                  redFlags: ph.redFlags || [],
                })),
              })),
            };
          }

          if (item.type === "Freetext") {
            return {
              ...out,
              required: item.required,
              na: item.na,
              value: item.value,
              confidence: item.confidence,
              calibrated: item.calibrated,
              source: item.source,
              evidence: item.evidence,
              conflict: item.conflict,
            };
          }

          if (item.type === "Signature") {
            return {
              ...out,
              required: item.required,
              locksSegment: item.locksSegment,
              signingPersonType: item.signingPersonType,
              signed: item.signed,
              signedBy: item.signedBy,
              signedAt: item.signedAt,
            };
          }

          return out;
        }),
      })),
    })),
  };
}
