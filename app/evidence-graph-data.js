// Pure data mapper: builds { nodes, links } for the interactive Evidence Graph
// Zero UI / DOM dependencies — operates strictly on the live appraisal state.

const SUPPORTED_ITEM_TYPES = new Set(["Radio", "Checkbox", "Freetext", "Image"]);

const SHORT_TITLES = {
  "4de79312-09c1-4786-af04-56ff91d32a12": "Narrowest passage to boiler room",
  "a2aa5384-bca5-49f5-8528-3055955fa440": "Distance to neighbors",
  "b5e75f13-f2fc-4213-8877-e749616d3f8e": "Smart energy management",
  "9e6950c6-70b7-4121-acb7-f4a348826585": "Installation timeframe",
  "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": "Heritage-protected building",
  "f730f804-c238-4e42-aa2e-a58745297225": "Existing PV system details",
  "2541a74d-d6fb-4c29-b866-1a159bdac688": "Photo of meter 1.8.0",
  "8725cdfd-dd2a-4a6f-8de6-a927291132ab": "Photo of meter 1.8.0",
  "05b94107-b12a-45c5-9682-a538d7f8a6e4": "Photo of meter 2.8.0",
  "4e92c68d-178d-421d-bfe0-e730784e6feb": "Merged meter numbers",
};

function shorten(text, max = 44) {
  const s = String(text || "").trim().replace(/\s+/g, " ");
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).trimEnd()}…`;
}

function getShortItemLabel(item) {
  if (SHORT_TITLES[item.id]) return SHORT_TITLES[item.id];
  const raw = String(item.title || "").trim();
  if (raw.startsWith("What are the dimensions of the narrowest and lowest passage")) {
    return "Narrowest passage to boiler room";
  }
  return shorten(raw, 42);
}

function hasPhotoFail(item) {
  return item.type === "Image" && Array.isArray(item.photos) && item.photos.some((p) => p.qa === "fail");
}

function isItemFilled(item) {
  if (item.na) return true;
  if (item.type === "Radio") return Boolean(item.value);
  if (item.type === "Checkbox") return Array.isArray(item.value) && item.value.length > 0;
  if (item.type === "Freetext") return Boolean(item.value && String(item.value).trim().length > 0);
  if (item.type === "Image") return Array.isArray(item.photos) && item.photos.length > 0 && !hasPhotoFail(item);
  return false;
}

function formatItemValue(item) {
  if (item.na) return "Marked N/A";
  if (item.type === "Checkbox") return Array.isArray(item.value) && item.value.length ? item.value.join(", ") : "—";
  if (item.type === "Image") {
    const n = Array.isArray(item.photos) ? item.photos.length : 0;
    return n > 0 ? `${n} photo${n === 1 ? "" : "s"}` : "No photo attached";
  }
  return item.value ? String(item.value) : "—";
}

function isItemConditionallyVisible(itemById, item) {
  if (!item?.conditionalAction) return true;
  const { action, itemId, equals } = item.conditionalAction;
  const target = itemById.get(itemId);
  if (!target) return true;
  const matches =
    target.type === "Checkbox"
      ? Array.isArray(target.value) && target.value.includes(equals)
      : target.value === equals;
  return action === "show" ? matches : !matches;
}

function extractPhotoCode(text) {
  const m = String(text || "").match(/\(([a-z0-9]{4,10})\)/i);
  return m ? m[1].toLowerCase() : "";
}

function extractSpokenTimestamp(text) {
  const m = String(text || "").match(/[\[(](\d{1,2}:\d{2})[\])]/);
  return m ? m[1] : "";
}

function extractQuoteSpeakerAndBody(text) {
  const raw = String(text || "").trim();
  const m = raw.match(/^(?:[\[(]\d{1,2}:\d{2}[\])]\s*)?(Homeowner|Consultant|Appraiser|Partner|Customer)\s*:\s*(.+)$/i);
  if (m) {
    return { speaker: m[1], body: m[2].replace(/^["“]|["”]$/g, "").trim() };
  }
  return {
    speaker: "",
    body: raw.replace(/^[\[(]\d{1,2}:\d{2}[\])]\s*/, "").replace(/^["“]|["”]$/g, "").trim(),
  };
}

function extractFileLabel(photo) {
  if (photo?.title) return shorten(photo.title, 34);
  const url = String(photo?.url || "");
  const base = url.split("/").pop() || "Site photo";
  return shorten(decodeURIComponent(base), 34);
}

/**
 * Pure mapper from live appraisal/checklist state to force-graph { nodes, links }.
 *
 * @param {object} result      Active appraisal object (contains blocks, transcript, rawPhonePhotos, etc.)
 * @param {Array}  checklist   Array of active blocks (defaults to result.blocks)
 * @param {Array}  photos      Array of site photo objects (optional; augmented from checklist Image slots)
 * @param {Array}  transcript  Array of transcript segment objects (defaults to result.transcript)
 * @returns {{ nodes: Array, links: Array }}
 */
export function buildEvidenceGraph(result, checklist, photos, transcript) {
  const blocks = Array.isArray(checklist)
    ? checklist
    : Array.isArray(result?.blocks)
      ? result.blocks
      : [];
  const transcriptList = Array.isArray(transcript)
    ? transcript
    : Array.isArray(result?.transcript)
      ? result.transcript
      : [];

  // Index all items by ID for conditional visibility checks & cross-block evidence resolution
  const itemById = new Map();
  const allKnownPhotos = [];
  const seenPhotoKeys = new Set();

  const registerKnownPhoto = (ph) => {
    if (!ph || !ph.url) return;
    const key = String(ph.url);
    if (seenPhotoKeys.has(key)) return;
    seenPhotoKeys.add(key);
    allKnownPhotos.push(ph);
  };

  for (const ph of Array.isArray(photos) ? photos : []) {
    registerKnownPhoto(ph);
  }
  for (const ph of Array.isArray(result?.rawPhonePhotos) ? result.rawPhonePhotos : []) {
    registerKnownPhoto(ph);
  }
  for (const block of blocks) {
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        itemById.set(item.id, item);
        if (Array.isArray(item.photos)) {
          for (const ph of item.photos) registerKnownPhoto(ph);
        }
      }
    }
  }

  const findPhotoByHint = ({ photoId, photoUrl, photoTitle, photoCode }) => {
    if (photoUrl) {
      const exact = allKnownPhotos.find((p) => p.url === photoUrl);
      if (exact) return exact;
      return { id: photoId || photoUrl, url: photoUrl, title: photoTitle || "Site photo" };
    }
    if (photoId) {
      const byId = allKnownPhotos.find((p) => p.id === photoId);
      if (byId) return byId;
    }
    if (photoCode) {
      const byCode = allKnownPhotos.find((p) =>
        String(p.url || "").toLowerCase().includes(photoCode)
      );
      if (byCode) return byCode;
    }
    if (photoTitle) {
      const byTitle = allKnownPhotos.find(
        (p) => String(p.title || "").toLowerCase() === String(photoTitle).toLowerCase()
      );
      if (byTitle) return byTitle;
    }
    return null;
  };

  const findTranscriptTurn = (timestamp, quoteText) => {
    if (timestamp) {
      const exact = transcriptList.find((t) => String(t.time || "") === String(timestamp));
      if (exact) return exact;
    }
    if (quoteText) {
      const cleanNeedle = String(quoteText)
        .replace(/^["“]|["”]$/g, "")
        .trim()
        .toLowerCase()
        .slice(0, 32);
      if (cleanNeedle.length >= 10) {
        const matched = transcriptList.find((t) =>
          String(t.text || "").toLowerCase().includes(cleanNeedle)
        );
        if (matched) return matched;
      }
    }
    return null;
  };

  const nodes = [];
  const links = [];
  const nodeMap = new Map();
  const linkKeySet = new Set();

  const ensureNode = (node) => {
    if (!nodeMap.has(node.id)) {
      nodeMap.set(node.id, node);
      nodes.push(node);
    }
    return nodeMap.get(node.id);
  };

  const addLink = (sourceId, targetId, { kind = "evidence", conflict = false } = {}) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const key = `${sourceId}-->${targetId}`;
    if (linkKeySet.has(key)) {
      // Upgrade existing link to conflict if needed
      if (conflict) {
        const existing = links.find((l) => l.source === sourceId && l.target === targetId);
        if (existing) existing.conflict = true;
      }
      return;
    }
    linkKeySet.add(key);
    links.push({
      source: sourceId,
      target: targetId,
      kind,
      conflict: Boolean(conflict),
    });
  };

  const ensurePhotoNode = (ph) => {
    if (!ph || !ph.url) return null;
    const photoNodeId = `photo::${ph.url}`;
    return ensureNode({
      id: photoNodeId,
      type: "photo",
      label: extractFileLabel(ph),
      thumbnailUrl: ph.url,
      photoData: {
        url: ph.url,
        title: ph.title || extractFileLabel(ph),
        qaNote: ph.qaNote || "",
        ocr: ph.ocr || "",
        tags: Array.isArray(ph.tags) ? ph.tags : [],
      },
    });
  };

  const ensureTranscriptNode = ({ timestamp, speaker, quote, turnId }) => {
    const cleanTime = String(timestamp || "").trim();
    const key = cleanTime || turnId || shorten(quote, 24);
    if (!key) return null;
    const nodeId = `transcript::${key}`;
    const cleanQuote = String(quote || "")
      .replace(/^[^:]+:\s*/, "")
      .replace(/^["“]|["”]$/g, "")
      .trim();
    return ensureNode({
      id: nodeId,
      type: "transcript",
      label: cleanTime ? `Transcript ${cleanTime}` : "Transcript",
      speaker: speaker || "Speaker",
      timestamp: cleanTime,
      quote: shorten(cleanQuote, 80),
      fullQuote: cleanQuote,
    });
  };

  // Build item nodes + evidence / photo / flag links
  for (const block of blocks) {
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        if (!SUPPORTED_ITEM_TYPES.has(item.type)) continue;
        if (!isItemConditionallyVisible(itemById, item)) continue;

        const hasConflict = Boolean(item.conflict && !item.conflict.resolved);
        const hasRetake = !item.na && hasPhotoFail(item);
        const filled = isItemFilled(item);
        const hasLowConf = item.confidence != null && item.confidence < 70;

        let status = "missing";
        if (hasConflict) {
          status = "conflict";
        } else if (hasRetake || (filled && hasLowConf)) {
          status = "needs_human";
        } else if (filled) {
          status = "filled";
        } else {
          status = "missing";
        }

        const itemNodeId = `item::${item.id}`;
        ensureNode({
          id: itemNodeId,
          type: "item",
          itemId: item.id,
          label: getShortItemLabel(item),
          fullTitle: item.title || "",
          value: formatItemValue(item),
          block: block.name || "",
          blockId: block.id || "",
          domain: block.domain || seg.domain || "",
          segment: seg.name || "",
          segmentId: seg.id || "",
          required: Boolean(item.required),
          status,
          confidence: typeof item.confidence === "number" ? item.confidence : null,
          evidenceCount: 0,
        });

        // Requirement: Items with status "missing" have NO links (hollow nodes so gaps are visible)
        if (status === "missing") continue;

        const isConflictLink = status === "conflict";

        // 1. Photos assigned directly to an Image slot
        if (item.type === "Image" && Array.isArray(item.photos)) {
          for (const ph of item.photos) {
            const pNode = ensurePhotoNode(ph);
            if (pNode) addLink(pNode.id, itemNodeId, { kind: "photo", conflict: isConflictLink });
          }
        }

        // 2. Evidence entry (transcript quote / timestamp and/or photo reference)
        let linkedTranscriptForItem = false;
        if (item.evidence) {
          const ev = item.evidence;
          if (ev.quote || ev.timestamp) {
            const parsedQ = extractQuoteSpeakerAndBody(ev.quote);
            const evTs = ev.timestamp || extractSpokenTimestamp(ev.quote);
            const matchedTurn = findTranscriptTurn(evTs, parsedQ.body);
            const tNode = ensureTranscriptNode({
              timestamp: evTs || matchedTurn?.time || "",
              speaker: ev.speaker || parsedQ.speaker || matchedTurn?.speaker || "Speaker",
              quote: matchedTurn?.text || parsedQ.body || ev.quote || "",
              turnId: matchedTurn?.id,
            });
            if (tNode) {
              addLink(tNode.id, itemNodeId, { kind: "evidence", conflict: isConflictLink });
              linkedTranscriptForItem = true;
            }
          }

          if (ev.photoUrl || ev.photoId || ev.photoTitle) {
            const matchedPh = findPhotoByHint({
              photoId: ev.photoId,
              photoUrl: ev.photoUrl,
              photoTitle: ev.photoTitle,
            });
            const pNode = ensurePhotoNode(matchedPh);
            if (pNode) addLink(pNode.id, itemNodeId, { kind: "evidence", conflict: isConflictLink });
          }
        }

        // 3. Conflict evidence (ensures BOTH contradicting transcript turn AND contradicting photo are linked!)
        if (hasConflict && item.conflict) {
          const c = item.conflict;
          const spokenTs = extractSpokenTimestamp(c.spokenClaim);
          const parsedSpoken = extractQuoteSpeakerAndBody(c.spokenClaim);
          const matchedSpokenTurn = findTranscriptTurn(spokenTs, parsedSpoken.body);
          if (!linkedTranscriptForItem || (spokenTs && !links.some((l) => l.target === itemNodeId && l.source === `transcript::${spokenTs}`))) {
            if (spokenTs || matchedSpokenTurn || (!linkedTranscriptForItem && c.spokenClaim)) {
              const tNode = ensureTranscriptNode({
                timestamp: spokenTs || matchedSpokenTurn?.time || "",
                speaker: parsedSpoken.speaker || matchedSpokenTurn?.speaker || "Homeowner",
                quote: matchedSpokenTurn?.text || parsedSpoken.body || c.spokenClaim || "",
                turnId: matchedSpokenTurn?.id,
              });
              if (tNode) addLink(tNode.id, itemNodeId, { kind: "evidence", conflict: true });
            }
          }

          const photoCode = extractPhotoCode(c.photoReality);
          const matchedConflictPhoto = findPhotoByHint({
            photoId: item.evidence?.photoId,
            photoUrl: item.evidence?.photoUrl,
            photoTitle: item.evidence?.photoTitle,
            photoCode,
          });
          const pNode = ensurePhotoNode(matchedConflictPhoto);
          if (pNode) addLink(pNode.id, itemNodeId, { kind: "evidence", conflict: true });

          const flagId = `flag::${c.id || `conflict-${item.id}`}`;
          ensureNode({
            id: flagId,
            type: "flag",
            label: shorten(c.title || "Speech ↔ Photo Conflict", 46),
            detail: c.aiReason || c.photoReality || "",
            level: c.severity === "high" || c.severity === "low" ? c.severity : "medium",
            itemId: item.id,
          });
          addLink(flagId, itemNodeId, { kind: "flag", conflict: true });
        }

        // 4. Photo QA Retake flag
        if (hasRetake) {
          const badPhoto = (item.photos || []).find((p) => p.qa === "fail");
          const flagId = `flag::retake-${item.id}`;
          ensureNode({
            id: flagId,
            type: "flag",
            label: shorten(`Photo QA Retake: ${getShortItemLabel(item)}`, 46),
            detail: badPhoto?.qaNote || "Photo failed QA check (glare, blur or obstruction).",
            level: "medium",
            itemId: item.id,
          });
          addLink(flagId, itemNodeId, { kind: "flag", conflict: false });
        } else if (status === "needs_human" && hasLowConf) {
          const flagId = `flag::review-${item.id}`;
          ensureNode({
            id: flagId,
            type: "flag",
            label: shorten(`Low confidence (${Math.round(item.confidence)}%): ${getShortItemLabel(item)}`, 46),
            detail: "Needs quick human verification.",
            level: "low",
            itemId: item.id,
          });
          addLink(flagId, itemNodeId, { kind: "flag", conflict: false });
        }

        // 5. Fallback for Transcript NLP / Cross-Block Sync items without an explicit item.evidence object
        const hasAnyIncomingEvidence = links.some(
          (l) => l.target === itemNodeId && l.kind !== "flag"
        );
        if (!hasAnyIncomingEvidence && item.crossBlockKey) {
          // Inherit evidence from a cross-block sibling if one has explicit transcript/photo proof
          for (const sib of itemById.values()) {
            if (sib.crossBlockKey !== item.crossBlockKey || sib.id === item.id) continue;
            if (sib.evidence?.timestamp || sib.evidence?.quote) {
              const matchedTurn = findTranscriptTurn(sib.evidence.timestamp, sib.evidence.quote);
              const tNode = ensureTranscriptNode({
                timestamp: sib.evidence.timestamp || matchedTurn?.time || "",
                speaker: sib.evidence.speaker || matchedTurn?.speaker || "Speaker",
                quote: sib.evidence.quote || matchedTurn?.text || "",
                turnId: matchedTurn?.id,
              });
              if (tNode) addLink(tNode.id, itemNodeId, { kind: "evidence", conflict: isConflictLink });
              break;
            }
            if (sib.type === "Image" && Array.isArray(sib.photos) && sib.photos[0]) {
              const pNode = ensurePhotoNode(sib.photos[0]);
              if (pNode) addLink(pNode.id, itemNodeId, { kind: "photo", conflict: isConflictLink });
              break;
            }
          }
        }
      }
    }
  }

  // Count evidence links per item node (used to scale node radius slightly)
  const evidenceCounts = new Map();
  for (const link of links) {
    evidenceCounts.set(link.target, (evidenceCounts.get(link.target) || 0) + 1);
  }
  for (const node of nodes) {
    if (node.type === "item") {
      node.evidenceCount = evidenceCounts.get(node.id) || 0;
    }
  }

  return { nodes, links };
}
