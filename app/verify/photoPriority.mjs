/**
 * Photo prioritisation and batching for Stage 2 (`gemini-decision-1`).
 *
 * Ensures Stage-1 matched photos are always evaluated first (sorted by highest
 * match score) rather than silently dropped by a naive `.slice(0, 12)`.
 * If more than DECISION_PHOTO_BUDGET photos are Stage-1 matches, splits them
 * into consecutive batches of DECISION_PHOTO_BUDGET so none are dropped.
 */

export const DECISION_PHOTO_BUDGET = 12;

/**
 * Extract a map of photoId -> best Stage-1 match score from either:
 *  - Stage-1 checklist results (`[{ matchedPhotoIds: [...], confidence: 90 }, ...]`)
 *  - Explicit score map (`{ "ph-1": 0.95 }` or `Map`)
 *  - Explicit list (`[{ id|photoId, score|confidence }]`)
 */
export function buildStage1PhotoScores(stage1Matches) {
  const scores = new Map();
  if (!stage1Matches) return scores;

  const record = (photoId, rawScore) => {
    if (!photoId) return;
    const id = String(photoId);
    const num = Number(rawScore);
    const score = Number.isFinite(num) ? (num > 1 ? num / 100 : num) : 0.5;
    const prev = scores.get(id);
    if (prev === undefined || score > prev) {
      scores.set(id, score);
    }
  };

  if (stage1Matches instanceof Map) {
    for (const [id, score] of stage1Matches.entries()) {
      record(id, score);
    }
    return scores;
  }

  if (Array.isArray(stage1Matches)) {
    for (const entry of stage1Matches) {
      if (!entry) continue;
      if (typeof entry === 'string') {
        record(entry, 1);
      } else if (Array.isArray(entry.matchedPhotoIds)) {
        const conf = entry.confidence ?? entry.score ?? 0.5;
        for (const pid of entry.matchedPhotoIds) {
          record(pid, conf);
        }
      } else if (entry.photoId || entry.id) {
        record(entry.photoId || entry.id, entry.score ?? entry.confidence ?? 0.5);
      }
    }
    return scores;
  }

  if (typeof stage1Matches === 'object') {
    for (const [id, score] of Object.entries(stage1Matches)) {
      record(id, score);
    }
  }

  return scores;
}

/**
 * Prioritize photos for `gemini-decision-1` and split into budget-sized batches.
 *
 * - Stage-1 matched photos come first (highest match score first, tie-broken by original index).
 * - Remaining unmatched photos follow in their original order.
 * - If Stage-1 matched count <= budget: single batch of `budget` photos (all matched + top remaining).
 * - If Stage-1 matched count > budget: consecutive batches of `budget` covering ALL matched photos.
 *
 * @param {Array<{id: string, filename?: string, title?: string}>} loadedPhotos
 * @param {Array|Map|Object} stage1Matches
 * @param {{ budget?: number, allowBatching?: boolean }} [options]
 */
export function prioritizePhotosForDecision(
  loadedPhotos,
  stage1Matches,
  { budget = DECISION_PHOTO_BUDGET, allowBatching = true } = {}
) {
  const photos = Array.isArray(loadedPhotos) ? loadedPhotos : [];
  const safeBudget = Math.max(1, Number(budget) || DECISION_PHOTO_BUDGET);
  const scoreMap = buildStage1PhotoScores(stage1Matches);

  const annotated = photos.map((photo, originalIndex) => {
    const id = String(photo?.id ?? `photo-${originalIndex + 1}`);
    const matched = scoreMap.has(id);
    return {
      photo,
      id,
      originalIndex,
      matched,
      stage1Score: matched ? scoreMap.get(id) : -1,
    };
  });

  // Sort: Stage-1 matched first (highest score desc), then remaining in original order
  annotated.sort((a, b) => {
    if (a.matched !== b.matched) return a.matched ? -1 : 1;
    if (a.matched && b.matched && b.stage1Score !== a.stage1Score) {
      return b.stage1Score - a.stage1Score;
    }
    return a.originalIndex - b.originalIndex;
  });

  const matchedItems = annotated.filter((x) => x.matched);
  const unmatchedItems = annotated.filter((x) => !x.matched);
  const prioritized = annotated.map((x) => x.photo);

  const batches = [];
  const warnings = [];
  let deferredItems = [];

  if (annotated.length === 0) {
    return {
      budget: safeBudget,
      prioritized: [],
      batches: [],
      sentPhotos: [],
      deferredPhotos: [],
      stage1MatchedIds: [],
      warnings: [],
    };
  }

  if (matchedItems.length <= safeBudget) {
    // All Stage-1 matched photos fit in the first batch alongside unmatched photos up to budget
    batches.push(annotated.slice(0, safeBudget).map((x) => x.photo));
    deferredItems = annotated.slice(safeBudget);
  } else if (allowBatching) {
    // Split >budget Stage-1 matches into consecutive batches of `safeBudget` so none are dropped
    for (let i = 0; i < matchedItems.length; i += safeBudget) {
      batches.push(matchedItems.slice(i, i + safeBudget).map((x) => x.photo));
    }
    deferredItems = unmatchedItems;
  } else {
    // Fallback if batching disabled: top `safeBudget` by score, warn on every dropped matched photo
    batches.push(matchedItems.slice(0, safeBudget).map((x) => x.photo));
    const droppedMatched = matchedItems.slice(safeBudget);
    for (const d of droppedMatched) {
      const name = d.photo?.filename || d.photo?.title || d.id;
      warnings.push(
        `Stage-1 matched photo dropped due to decision-1 budget (${safeBudget}): ${name} (${d.id})`
      );
    }
    deferredItems = [...droppedMatched, ...unmatchedItems];
  }

  const sentPhotos = batches.flat();
  const deferredPhotos = deferredItems.map((x) => x.photo);

  return {
    budget: safeBudget,
    prioritized,
    batches,
    sentPhotos,
    deferredPhotos,
    stage1MatchedIds: matchedItems.map((x) => x.id),
    warnings,
  };
}
