/**
 * Pure, deterministic local quote verification for Stage 2 / Stage 3 checklist grounding.
 *
 * Replaces global bag-of-words overlap with local sliding-window F1 matching,
 * multiset number verification (EN/DE 0-20 + decimal comma/point unification),
 * and EN/DE negation parity checking.
 */

export const QUOTE_VERIFY_MIN_SCORE = 0.80;
export const QUOTE_WINDOW_TOLERANCE = 0.20;
export const QUOTE_MISMATCH_RESCUE_MIN_SCORE = 0.50;
export const QUOTE_MISMATCH_CONFIDENCE_CAP = 0.4;
export const QUOTE_NOT_FOUND_CONFIDENCE_CAP = 0.3;

export const NEGATION_TOKENS_EN = new Set([
  'not',
  "n't",
  'no',
  'never',
  'without',
  'none',
]);

export const NEGATION_TOKENS_DE = new Set([
  'nicht',
  'kein',
  'keine',
  'keinen',
  'keinem',
  'keiner',
  'keines',
  'ohne',
  'nie',
  'niemals',
]);

export const ALL_NEGATION_TOKENS = new Set([
  ...NEGATION_TOKENS_EN,
  ...NEGATION_TOKENS_DE,
]);

export const NUMBER_WORDS_EN = Object.freeze({
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
});

// German number words 0-20. Indefinite articles ("ein", "eine", ...) are only
// treated as the number 1 when immediately followed by a measurement unit so
// sentences like "Wir wollen eine Batterie" do not create spurious "1" numbers.
export const NUMBER_WORDS_DE = Object.freeze({
  null: 0,
  eins: 1,
  zwei: 2,
  zwo: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  fuenf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  zwölf: 12,
  zwoelf: 12,
  dreizehn: 13,
  vierzehn: 14,
  fünfzehn: 15,
  fuenfzehn: 15,
  sechzehn: 16,
  siebzehn: 17,
  achtzehn: 18,
  neunzehn: 19,
  zwanzig: 20,
});

export const DE_INDEFINITE_ONE_WORDS = new Set([
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'eines',
]);

// Canonical lowercase unit tokens (longest first for attachment splitting)
export const UNIT_TOKENS = Object.freeze([
  'kwp',
  'kwh',
  'kw',
  'mm',
  'cm',
  'm',
  '°',
  '%',
  'a',
  'v',
  'l',
  '€',
]);

export const UNIT_TOKEN_SET = new Set(UNIT_TOKENS);

const UNIT_DISPLAY_MAP = Object.freeze({
  kwp: 'kWp',
  kwh: 'kWh',
  kw: 'kW',
  mm: 'mm',
  cm: 'cm',
  m: 'm',
  '°': '°',
  '%': '%',
  a: 'A',
  v: 'V',
  l: 'L',
  '€': '€',
});

const LEADING_SPEAKER_PREFIX_RE =
  /^\s*(?:\[\d{1,2}:\d{2}(?::\d{2})?\]\s*)?(?:(?:homeowner|consultant|appraiser|partner|customer|installer|hausbesitzer|berater|kunde|speaker\s*\d+)\s*:\s*)?/i;

const ATTACHED_UNIT_RE =
  /^(\d+(?:\.\d+)?)(kwp|kwh|kw|mm|cm|m|°|%|a|v|l|€)$/i;

const PREFIX_EURO_RE = /^(€)(\d+(?:\.\d+)?)$/;

const PURE_NUMBER_RE = /^\d+(?:\.\d+)?$/;

/**
 * Strip optional leading timestamp/speaker prefix (e.g. "[00:34] Homeowner: ").
 */
export function stripTranscriptPrefix(text) {
  let s = String(text || '').trim();
  const stripped = s.replace(LEADING_SPEAKER_PREFIX_RE, '').trim();
  // Unwrap surrounding matching quotation marks if Gemini quoted the line
  if (
    stripped.length >= 2 &&
    ((stripped.startsWith('"') && stripped.endsWith('"')) ||
      (stripped.startsWith('“') && stripped.endsWith('”')) ||
      (stripped.startsWith("'") && stripped.endsWith("'")))
  ) {
    return stripped.slice(1, -1).trim();
  }
  return stripped;
}

/**
 * Parse raw multiline transcript string (or array of segments) into normalized segment objects.
 */
export function parseTranscriptSegments(transcriptInput) {
  if (Array.isArray(transcriptInput)) {
    return transcriptInput
      .map((seg, idx) => {
        if (typeof seg === 'string') {
          const tsMatch = seg.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
          return {
            id: `seg-${idx}`,
            timestamp: tsMatch ? tsMatch[1] : null,
            text: stripTranscriptPrefix(seg),
            rawText: seg.trim(),
          };
        }
        const raw = String(seg?.text ?? seg?.content ?? '').trim();
        const tsMatch = raw.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
        return {
          id: String(seg?.id ?? seg?.segmentId ?? `seg-${idx}`),
          timestamp: seg?.timestamp || (tsMatch ? tsMatch[1] : null),
          text: stripTranscriptPrefix(raw),
          rawText: raw,
        };
      })
      .filter((s) => s.text.length > 0);
  }

  const rawText = String(transcriptInput || '');
  if (!rawText.trim()) return [];
  const lines = rawText
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  return lines.map((line, idx) => {
    const tsMatch = line.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
    return {
      id: `seg-${idx}`,
      timestamp: tsMatch ? tsMatch[1] : null,
      text: stripTranscriptPrefix(line),
      rawText: line,
    };
  });
}

function canonicalNumberString(num) {
  // Normalize numeric formatting: 6.0 -> "6", 6.50 -> "6.5"
  return Number.isFinite(num) ? String(num) : '';
}

/**
 * Normalize and tokenize a text string while preserving character offsets into the
 * input string so matched windows can be mapped back to verbatim original text.
 *
 * Returns array of { token, canonical, raw, isNumber, numValue, isNegation, isUnit, charStart, charEnd }.
 */
export function tokenizeWithSpans(rawInput) {
  const input = String(rawInput || '');
  if (!input.trim()) return [];

  // Scan raw chunks separated by whitespace to preserve exact source offsets.
  const rawTokens = [];
  const wsRe = /\S+/g;
  let m;
  while ((m = wsRe.exec(input)) !== null) {
    const chunk = m[0];
    const start = m.index;
    const end = start + chunk.length;

    // Normalize chunk identically to spec: NFKC + lowercase + unify apostrophes
    let norm = chunk.normalize('NFKC').toLowerCase().replace(/[’‘`]/g, "'");

    // Unify decimal comma/point inside numbers:
    // - remove thousands commas when a decimal point also exists (e.g. 48,312.7 -> 48312.7)
    norm = norm.replace(/(\d),(?=\d{3}\.\d)/g, '$1');
    // - convert decimal comma to decimal point (e.g. 6,5 -> 6.5)
    norm = norm.replace(/(\d),(\d)/g, '$1.$2');

    // Split English n't contractions before stripping punctuation so "n't" stays a negation token
    norm = norm.replace(/([a-zäöüß]+)n't(?=$|[^a-z0-9äöüß])/g, "$1 n't");

    // Strip punctuation except decimal separators inside digits, n't, and unit symbols ° % €
    // First protect decimal dots between digits and n't apostrophe with placeholders
    norm = norm.replace(/(\d)\.(\d)/g, '$1\uE000$2');
    norm = norm.replace(/n't/g, 'n\uE001t');
    // Remove apostrophes inside non-negation contractions (e.g. we're -> were, it's -> its)
    norm = norm.replace(/'/g, '');
    // Replace remaining punctuation (except unit symbols ° % €) with spaces
    norm = norm.replace(/[^a-z0-9äöüß\uE000\uE001°%€]+/g, ' ');
    // Restore protected decimal points and n't
    norm = norm.replace(/\uE000/g, '.').replace(/\uE001/g, "'");

    const parts = norm.trim().split(/\s+/).filter(Boolean);
    for (const part of parts) {
      // Split attached units (e.g. "6kw" -> ["6", "kw"], "23°" -> ["23", "°"], "€50" -> ["50", "€"])
      const attached = part.match(ATTACHED_UNIT_RE);
      if (attached) {
        rawTokens.push({ token: attached[1], raw: chunk, charStart: start, charEnd: end });
        rawTokens.push({ token: attached[2], raw: chunk, charStart: start, charEnd: end });
        continue;
      }
      const euroPrefix = part.match(PREFIX_EURO_RE);
      if (euroPrefix) {
        rawTokens.push({ token: euroPrefix[2], raw: chunk, charStart: start, charEnd: end });
        rawTokens.push({ token: euroPrefix[1], raw: chunk, charStart: start, charEnd: end });
        continue;
      }
      // Split trailing standalone unit symbol attached to non-number? e.g. "23°" already handled above.
      // Handle e.g. "100%" already handled above. Handle "°c" -> "°" + "c" if needed
      if (part.startsWith('°') && part.length > 1) {
        rawTokens.push({ token: '°', raw: chunk, charStart: start, charEnd: end });
        rawTokens.push({ token: part.slice(1), raw: chunk, charStart: start, charEnd: end });
        continue;
      }
      rawTokens.push({ token: part, raw: chunk, charStart: start, charEnd: end });
    }
  }

  // Enrich tokens with numeric normalization (including EN/DE number words 0-20) and negation flags
  return rawTokens.map((entry, idx) => {
    const tok = entry.token;
    const nextTok = rawTokens[idx + 1]?.token || '';
    let isNumber = false;
    let numValue = null;

    if (PURE_NUMBER_RE.test(tok)) {
      isNumber = true;
      numValue = Number(tok);
    } else if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS_EN, tok)) {
      isNumber = true;
      numValue = NUMBER_WORDS_EN[tok];
    } else if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS_DE, tok)) {
      isNumber = true;
      numValue = NUMBER_WORDS_DE[tok];
    } else if (DE_INDEFINITE_ONE_WORDS.has(tok) && UNIT_TOKEN_SET.has(nextTok)) {
      isNumber = true;
      numValue = 1;
    }

    const canonical = isNumber ? canonicalNumberString(numValue) : tok;
    const isNegation = ALL_NEGATION_TOKENS.has(tok);
    const isUnit = UNIT_TOKEN_SET.has(tok);

    return {
      ...entry,
      canonical,
      isNumber,
      numValue,
      isNegation,
      isUnit,
    };
  });
}

/**
 * Convenience helper returning normalized canonical tokens for a string.
 */
export function normalizeTokens(text) {
  return tokenizeWithSpans(stripTranscriptPrefix(text)).map((t) => t.canonical);
}

/**
 * Extract numbers with optional immediately-following unit for clear mismatch reporting.
 * Returns array of { value: string, num: number, unit: string|null, display: string }.
 */
export function extractNumbersWithUnits(tokens) {
  const result = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!t.isNumber) continue;
    const next = tokens[i + 1];
    const unit = next && next.isUnit ? next.token : null;
    const unitDisplay = unit ? UNIT_DISPLAY_MAP[unit] || unit : '';
    const display = unitDisplay
      ? unit === '°' || unit === '%'
        ? `${t.canonical}${unitDisplay}`
        : `${t.canonical} ${unitDisplay}`
      : t.canonical;
    result.push({
      value: t.canonical,
      num: t.numValue,
      unit,
      display,
    });
  }
  return result;
}

/**
 * Multiset F1 overlap score between two token arrays (strings).
 */
function computeTokenF1(aTokens, bTokens) {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const counts = new Map();
  for (const t of bTokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  let overlap = 0;
  for (const t of aTokens) {
    const c = counts.get(t) || 0;
    if (c > 0) {
      overlap += 1;
      counts.set(t, c - 1);
    }
  }
  if (overlap === 0) return 0;
  const precision = overlap / aTokens.length;
  const recall = overlap / bTokens.length;
  return (2 * precision * recall) / (precision + recall);
}

function multisetEqual(aList, bList) {
  if (aList.length !== bList.length) return false;
  const sortedA = [...aList].sort();
  const sortedB = [...bList].sort();
  for (let i = 0; i < sortedA.length; i++) {
    if (sortedA[i] !== sortedB[i]) return false;
  }
  return true;
}

function formatNumberDiff(quoteNums, winNums) {
  // Compute multiset differences so we highlight the actual differing numbers
  const winCount = new Map();
  for (const n of winNums) winCount.set(n.value, (winCount.get(n.value) || 0) + 1);
  const onlyInQuote = [];
  for (const n of quoteNums) {
    const c = winCount.get(n.value) || 0;
    if (c > 0) winCount.set(n.value, c - 1);
    else onlyInQuote.push(n.display);
  }

  const qCount = new Map();
  for (const n of quoteNums) qCount.set(n.value, (qCount.get(n.value) || 0) + 1);
  const onlyInWin = [];
  for (const n of winNums) {
    const c = qCount.get(n.value) || 0;
    if (c > 0) qCount.set(n.value, c - 1);
    else onlyInWin.push(n.display);
  }

  const qStr = onlyInQuote.length ? onlyInQuote.join(', ') : '(none)';
  const wStr = onlyInWin.length ? onlyInWin.join(', ') : '(none)';
  return `quote says ${qStr}, transcript says ${wStr}`;
}

function neutralizeNegationPolarity(tokens) {
  // Used only as a secondary diagnostic when raw score is a near-miss on short
  // sentences (e.g. "Wir wollen keine Batterie" vs "Wir wollen eine Batterie").
  const out = [];
  for (const t of tokens) {
    if (t.token.startsWith('kein') && NEGATION_TOKENS_DE.has(t.token)) {
      // Map keine -> eine, kein -> ein, etc. to test if polarity swap is the sole diff
      out.push(t.token.slice(1));
    } else if (t.isNegation) {
      // Skip pure negation marker
      continue;
    } else {
      out.push(t.canonical);
    }
  }
  return out;
}

function maskNumbers(tokens) {
  return tokens.map((t) => (t.isNumber ? '<NUM>' : t.canonical));
}

function reconstructMatchedText(windowTokens, segmentsByIdx) {
  if (!windowTokens.length) return null;
  const bySeg = new Map();
  for (const wt of windowTokens) {
    const cur = bySeg.get(wt.segIdx);
    if (!cur) {
      bySeg.set(wt.segIdx, { start: wt.charStart, end: wt.charEnd });
    } else {
      cur.start = Math.min(cur.start, wt.charStart);
      cur.end = Math.max(cur.end, wt.charEnd);
    }
  }
  const segIndices = [...bySeg.keys()].sort((a, b) => a - b);
  const slices = segIndices.map((idx) => {
    const seg = segmentsByIdx.get(idx);
    const span = bySeg.get(idx);
    if (!seg) return '';
    return seg.text.slice(span.start, span.end).trim();
  });
  return slices.filter(Boolean).join(' ');
}

/**
 * Evaluate all sliding windows over a contiguous slice of segments.
 * Windows may span at most 2 adjacent segments and have length = quoteLen ±20%.
 */
function searchSegmentsSlice(quoteTokens, segmentsSlice) {
  const flatTokens = [];
  const segmentsByIdx = new Map();

  for (const seg of segmentsSlice) {
    segmentsByIdx.set(seg.origIdx, seg);
    const toks = tokenizeWithSpans(seg.text);
    for (const t of toks) {
      flatTokens.push({
        ...t,
        segIdx: seg.origIdx,
        segId: seg.id,
      });
    }
  }

  if (flatTokens.length === 0) return null;

  const qLen = quoteTokens.length;
  const minWin = Math.max(1, Math.floor(qLen * (1 - QUOTE_WINDOW_TOLERANCE)));
  const maxWin = Math.max(minWin, Math.ceil(qLen * (1 + QUOTE_WINDOW_TOLERANCE)));

  const quoteCanon = quoteTokens.map((t) => t.canonical);
  const quoteNumMasked = maskNumbers(quoteTokens);
  const quoteNegNeutral = neutralizeNegationPolarity(quoteTokens);
  const quoteNums = extractNumbersWithUnits(quoteTokens);
  const quoteNumValues = quoteNums.map((n) => n.value);
  const quoteNegs = quoteTokens.filter((t) => t.isNegation).map((t) => t.token);

  let bestCandidate = null;

  const evaluateWindow = (winTokens) => {
    const winCanon = winTokens.map((t) => t.canonical);
    const score = computeTokenF1(quoteCanon, winCanon);

    // Quick prune only if even the best possible tier + raw score cannot beat bestCandidate
    if (bestCandidate && bestCandidate.verified && score + 0.001 < bestCandidate.score) {
      return;
    }

    const winNums = extractNumbersWithUnits(winTokens);
    const winNumValues = winNums.map((n) => n.value);
    const winNegs = winTokens.filter((t) => t.isNegation).map((t) => t.token);

    const numbersOk = multisetEqual(quoteNumValues, winNumValues);
    const negationsOk = quoteNegs.length === winNegs.length;

    let verified = false;
    let reason = 'not_found';
    let details = 'quote not found in transcript';

    if (score >= QUOTE_VERIFY_MIN_SCORE) {
      if (!numbersOk) {
        reason = 'number_mismatch';
        details = formatNumberDiff(quoteNums, winNums);
      } else if (!negationsOk) {
        reason = 'negation_mismatch';
        const qDesc = quoteNegs.length ? `${quoteNegs.length} (${quoteNegs.join(', ')})` : '0';
        const wDesc = winNegs.length ? `${winNegs.length} (${winNegs.join(', ')})` : '0';
        details = `negation mismatch: quote has ${qDesc}, transcript has ${wDesc}`;
      } else {
        verified = true;
        reason = 'ok';
        details = 'verified in transcript';
      }
    } else if (score >= QUOTE_MISMATCH_RESCUE_MIN_SCORE) {
      // Handle short sentences (e.g. 4 words) where a single changed number or
      // negation swap ("keine" -> "eine") drops raw F1 just below 0.80 (e.g. 0.75).
      const numMaskedScore = !numbersOk ? computeTokenF1(quoteNumMasked, maskNumbers(winTokens)) : 0;
      const negNeutralScore = !negationsOk
        ? computeTokenF1(quoteNegNeutral, neutralizeNegationPolarity(winTokens))
        : 0;

      if (!numbersOk && numMaskedScore >= QUOTE_VERIFY_MIN_SCORE) {
        reason = 'number_mismatch';
        details = formatNumberDiff(quoteNums, winNums);
      } else if (!negationsOk && negNeutralScore >= QUOTE_VERIFY_MIN_SCORE) {
        reason = 'negation_mismatch';
        const qDesc = quoteNegs.length ? `${quoteNegs.length} (${quoteNegs.join(', ')})` : '0';
        const wDesc = winNegs.length ? `${winNegs.length} (${winNegs.join(', ')})` : '0';
        details = `negation mismatch: quote has ${qDesc}, transcript has ${wDesc}`;
      }
    }

    // Prefer verified windows first, then higher raw F1 score, then closer length to quote,
    // then single-segment windows over 2-segment windows when tied.
    const lenPenalty = Math.abs(winTokens.length - qLen) * 1e-4;
    const spanPenalty = winTokens[0].segIdx !== winTokens[winTokens.length - 1].segIdx ? 1e-5 : 0;
    const rankScore = (verified ? 2 : reason !== 'not_found' ? 1 : 0) + score - lenPenalty - spanPenalty;

    if (!bestCandidate || rankScore > bestCandidate.rankScore) {
      bestCandidate = {
        verified,
        score: Number(score.toFixed(4)),
        matchedSegmentId: winTokens[0].segId,
        matchedText: reconstructMatchedText(winTokens, segmentsByIdx),
        reason,
        details,
        rankScore,
      };
    }
  };

  for (let start = 0; start < flatTokens.length; start++) {
    const startSegIdx = flatTokens[start].segIdx;
    const maxEnd = Math.min(flatTokens.length, start + maxWin);
    for (let end = start + minWin; end <= maxEnd; end++) {
      const endSegIdx = flatTokens[end - 1].segIdx;
      // Allow a window to span at most two adjacent segments
      if (endSegIdx - startSegIdx > 1) break;
      evaluateWindow(flatTokens.slice(start, end));
    }
    // Also allow full remaining tail if the entire transcript slice is shorter than minWin
    if (flatTokens.length < minWin && start === 0) {
      const endSegIdx = flatTokens[flatTokens.length - 1].segIdx;
      if (endSegIdx - startSegIdx <= 1) {
        evaluateWindow(flatTokens);
      }
    }
  }

  return bestCandidate;
}

/**
 * Verify a candidate evidence quote against transcript segments using local
 * sliding-window overlap, multiset number checks, and negation parity checks.
 *
 * @param {string} quote
 * @param {Array<{id?: string, text: string}>|string} transcriptSegments
 * @param {{ segmentHint?: string|null }} [options]
 * @returns {{
 *   verified: boolean,
 *   score: number,
 *   matchedSegmentId: string|null,
 *   matchedText: string|null,
 *   reason: "ok" | "not_found" | "number_mismatch" | "negation_mismatch",
 *   details: string
 * }}
 */
export function verifyQuote(quote, transcriptSegments, { segmentHint = null } = {}) {
  const cleanQuote = stripTranscriptPrefix(quote);
  const quoteTokens = tokenizeWithSpans(cleanQuote);

  if (!quoteTokens.length) {
    return {
      verified: false,
      score: 0,
      matchedSegmentId: null,
      matchedText: null,
      reason: 'not_found',
      details: 'quote not found in transcript',
    };
  }

  const parsedSegments = parseTranscriptSegments(transcriptSegments).map((seg, idx) => ({
    ...seg,
    origIdx: idx,
  }));

  if (!parsedSegments.length) {
    return {
      verified: false,
      score: 0,
      matchedSegmentId: null,
      matchedText: null,
      reason: 'not_found',
      details: 'quote not found in transcript',
    };
  }

  // Derive implicit timestamp hint from the raw quote if no explicit segmentHint was supplied
  let effectiveHint = segmentHint;
  if (!effectiveHint) {
    const tsMatch = String(quote || '').match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
    if (tsMatch) effectiveHint = tsMatch[1];
  }

  let hintedResult = null;
  if (effectiveHint !== null && effectiveHint !== undefined && String(effectiveHint).trim()) {
    const hintStr = String(effectiveHint).trim();
    const hintIdx = parsedSegments.findIndex(
      (s) => s.id === hintStr || (s.timestamp && s.timestamp === hintStr)
    );
    if (hintIdx >= 0) {
      const from = Math.max(0, hintIdx - 1);
      const to = Math.min(parsedSegments.length, hintIdx + 2);
      hintedResult = searchSegmentsSlice(quoteTokens, parsedSegments.slice(from, to));
      if (hintedResult && hintedResult.verified) {
        return {
          verified: true,
          score: hintedResult.score,
          matchedSegmentId: hintedResult.matchedSegmentId,
          matchedText: hintedResult.matchedText,
          reason: 'ok',
          details: hintedResult.details,
        };
      }
    }
  }

  // Fall back to full transcript search
  const fullResult = searchSegmentsSlice(quoteTokens, parsedSegments);
  const best =
    hintedResult && (!fullResult || hintedResult.rankScore >= fullResult.rankScore)
      ? hintedResult
      : fullResult;

  if (!best) {
    return {
      verified: false,
      score: 0,
      matchedSegmentId: null,
      matchedText: null,
      reason: 'not_found',
      details: 'quote not found in transcript',
    };
  }

  return {
    verified: best.verified,
    score: best.score,
    matchedSegmentId: best.matchedSegmentId,
    matchedText: best.matchedText,
    reason: best.reason,
    details: best.details,
  };
}

/**
 * Check that any number appearing in an item's extracted VALUE (e.g. "6 kW", "84 cm")
 * is supported by the verified transcript window.
 *
 * Range-bucket radio options like "5-7 kWp", "4-6 months", "< 5 kWp", "> 15 kWp"
 * are checked by numeric range containment (e.g. 6 falls within [5, 7]).
 */
export function checkValueNumbersInWindow(value, matchedText) {
  const valStr = Array.isArray(value) ? value.join(' ') : String(value || '').trim();
  if (!valStr || !matchedText) {
    return { ok: true, details: '' };
  }

  const winTokens = tokenizeWithSpans(stripTranscriptPrefix(matchedText));
  const winNums = extractNumbersWithUnits(winTokens);
  const winNumValues = winNums.map((n) => n.num);
  const winNumSet = new Set(winNums.map((n) => n.value));

  // Normalize range punctuation for range-bucket detection (e.g. "5-7 kWp", "5–10 m", "In 4-6 months")
  const normVal = valStr.normalize('NFKC').replace(/[–—]/g, '-').replace(/(\d),(\d)/g, '$1.$2');

  // Check explicit range buckets like "5-7 kWp" or "4-6 months"
  const rangeMatch = normVal.match(/^\D*?(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\b/);
  if (rangeMatch) {
    const lo = Number(rangeMatch[1]);
    const hi = Number(rangeMatch[2]);
    // Ignore date-like patterns such as 08.06.1955 or 2026-04-18 (handled by token matching)
    if (lo <= hi && !/\d{4}-\d{2}-\d{2}/.test(normVal)) {
      const covered = winNumValues.some((n) => n >= lo && n <= hi);
      if (covered) return { ok: true, details: '' };
      const winDesc = winNums.length ? winNums.map((n) => n.display).join(', ') : '(none)';
      return {
        ok: false,
        details: `value says ${valStr}, transcript says ${winDesc}`,
      };
    }
  }

  // Check "< N" / "> N" radio buckets
  const ltMatch = normVal.match(/^\s*<\s*(\d+(?:\.\d+)?)\b/);
  if (ltMatch) {
    const bound = Number(ltMatch[1]);
    if (winNumValues.some((n) => n < bound)) return { ok: true, details: '' };
    const winDesc = winNums.length ? winNums.map((n) => n.display).join(', ') : '(none)';
    return { ok: false, details: `value says ${valStr}, transcript says ${winDesc}` };
  }
  const gtMatch = normVal.match(/^\s*>\s*(\d+(?:\.\d+)?)\b/);
  if (gtMatch) {
    const bound = Number(gtMatch[1]);
    if (winNumValues.some((n) => n > bound)) return { ok: true, details: '' };
    const winDesc = winNums.length ? winNums.map((n) => n.display).join(', ') : '(none)';
    return { ok: false, details: `value says ${valStr}, transcript says ${winDesc}` };
  }

  // Ignore embedded photo ID references (e.g. "(ph-1)", "photo-2") when checking measurement numbers in item values
  const cleanedValStr = valStr.replace(/\b(?:ph|photo|img)[-_]\d+\b/gi, ' ');
  const valTokens = tokenizeWithSpans(cleanedValStr);
  const valNums = extractNumbersWithUnits(valTokens);
  if (valNums.length === 0) {
    return { ok: true, details: '' };
  }

  const missing = valNums.filter((vn) => !winNumSet.has(vn.value));
  if (missing.length === 0) {
    return { ok: true, details: '' };
  }

  const valDesc = missing.map((n) => n.display).join(', ');
  const winDesc = winNums.length ? winNums.map((n) => n.display).join(', ') : '(none)';
  return {
    ok: false,
    details: `value says ${valDesc}, transcript says ${winDesc}`,
  };
}
