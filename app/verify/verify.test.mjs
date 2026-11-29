import test from 'node:test';
import assert from 'node:assert/strict';

import {
  QUOTE_VERIFY_MIN_SCORE,
  verifyQuote,
  checkValueNumbersInWindow,
} from './quoteCheck.mjs';
import {
  DECISION_PHOTO_BUDGET,
  prioritizePhotosForDecision,
} from './photoPriority.mjs';
import { parseCatalogJsonSafe } from './catalogLoader.mjs';

// =========================================================
// A) LOCAL QUOTE VERIFICATION TESTS
// =========================================================

test('verifyQuote: exact match on heat pump segment -> verified', () => {
  const segments = [{ id: 'seg-1', text: 'We need a 6 kW heat pump for our house.' }];
  const res = verifyQuote('We need a 6 kW heat pump for our house.', segments, {
    segmentHint: 'seg-1',
  });
  assert.equal(res.verified, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.matchedSegmentId, 'seg-1');
  assert.ok(res.score >= QUOTE_VERIFY_MIN_SCORE);
});

test('verifyQuote: case and punctuation differences -> verified', () => {
  const segments = [{ id: 'seg-1', text: 'We need a 6 kW heat pump for our house.' }];
  const res = verifyQuote('we need a 6 kw heat pump for our house', segments);
  assert.equal(res.verified, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.matchedSegmentId, 'seg-1');
});

test('verifyQuote: changed number (8 kW vs 6 kW) -> number_mismatch with 8 vs 6 details', () => {
  const segments = [{ id: 'seg-1', text: 'We need a 6 kW heat pump for our house.' }];
  const res = verifyQuote('We need a 8 kW heat pump for our house.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'number_mismatch');
  assert.match(res.details, /\b8\b/);
  assert.match(res.details, /\b6\b/);
  assert.ok(res.matchedText && res.matchedText.includes('6 kW'));
});

test('verifyQuote: English number word ("six" = 6) -> verified', () => {
  const segments = [{ id: 'seg-1', text: 'We need a 6 kW heat pump for our house.' }];
  const res = verifyQuote('We need a six kW heat pump', segments);
  assert.equal(res.verified, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.matchedSegmentId, 'seg-1');
});

test('verifyQuote: German number word ("sechs" = 6) -> verified', () => {
  const segments = [{ id: 'seg-1', text: 'Wir brauchen eine 6 kW Wärmepumpe für unser Haus.' }];
  const res = verifyQuote('Wir brauchen eine sechs kW Wärmepumpe', segments);
  assert.equal(res.verified, true);
  assert.equal(res.reason, 'ok');
});

test('verifyQuote: roof pitch 42 vs 35 degrees -> number_mismatch', () => {
  const segments = [{ id: 'seg-pitch', text: 'The roof pitch is about 35 degrees.' }];
  const res = verifyQuote('The roof pitch is about 42 degrees.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'number_mismatch');
  assert.match(res.details, /\b42\b/);
  assert.match(res.details, /\b35\b/);
  assert.ok(res.matchedText && res.matchedText.includes('35'));
});

test('verifyQuote: dropped English negation ("do not want" vs "do want") -> negation_mismatch', () => {
  const segments = [{ id: 'seg-bat-en', text: 'We do not want a battery.' }];
  const res = verifyQuote('We do want a battery.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'negation_mismatch');
  assert.ok(res.matchedText && res.matchedText.toLowerCase().includes('not'));
});

test('verifyQuote: dropped German negation ("keine" vs "eine") -> negation_mismatch', () => {
  const segments = [{ id: 'seg-bat-de', text: 'Wir wollen keine Batterie.' }];
  const res = verifyQuote('Wir wollen eine Batterie.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'negation_mismatch');
  assert.ok(res.matchedText && res.matchedText.toLowerCase().includes('keine'));
});

test('verifyQuote: dropped German negation ("nicht") -> negation_mismatch', () => {
  const segments = [{ id: 'seg-jan', text: 'Wir möchten nicht vor Januar anfangen.' }];
  const res = verifyQuote('Wir möchten vor Januar anfangen.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'negation_mismatch');
  assert.ok(res.matchedText && res.matchedText.toLowerCase().includes('nicht'));
});

test('verifyQuote: decimal comma vs decimal point ("6,5 kWp" vs "6.5 kWp") -> verified', () => {
  const segments = [{ id: 'seg-dec', text: 'Die Anlage soll 6,5 kWp haben.' }];
  const res = verifyQuote('die Anlage soll 6.5 kWp haben', segments);
  assert.equal(res.verified, true);
  assert.equal(res.reason, 'ok');
});

test('verifyQuote: window spanning two adjacent segments -> verified', () => {
  const segments = [
    { id: 'seg-a', text: 'The passage is 84 cm wide' },
    { id: 'seg-b', text: 'and 196 cm high at the turn.' },
  ];
  const res = verifyQuote('84 cm wide and 196 cm high', segments);
  assert.equal(res.verified, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.matchedSegmentId, 'seg-a');
  assert.ok(res.matchedText && res.matchedText.includes('84 cm') && res.matchedText.includes('196 cm'));
});

test('verifyQuote: long transcript (>=200 segments) proves local check catches 8 kW even when 8 appears elsewhere', () => {
  const segments = [];
  for (let i = 0; i < 220; i++) {
    if (i === 42) {
      segments.push({ id: `seg-${i}`, text: 'We need a 6 kW heat pump for our house.' });
    } else if (i === 175) {
      segments.push({
        id: `seg-${i}`,
        text: 'Our appointment starts at 8 in the morning by the garden gate.',
      });
    } else {
      segments.push({
        id: `seg-${i}`,
        text: `Background site inspection remark number alpha beta gamma delta topic ${i}.`,
      });
    }
  }
  const res = verifyQuote('We need a 8 kW heat pump for our house.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'number_mismatch');
  assert.equal(res.matchedSegmentId, 'seg-42');
  assert.match(res.details, /\b8\b/);
  assert.match(res.details, /\b6\b/);
});

test('verifyQuote: fabricated quote not present in transcript -> not_found', () => {
  const segments = [
    { id: 'seg-1', text: 'We need a 6 kW heat pump for our house.' },
    { id: 'seg-2', text: 'The cellar hallway is clean and dry.' },
  ];
  const res = verifyQuote('We have solar thermal on the roof.', segments);
  assert.equal(res.verified, false);
  assert.equal(res.reason, 'not_found');
});

test('verifyQuote: segmentHint searches hinted segment and ±1 neighbours first, falls back to full transcript', () => {
  const segments = [
    { id: 'seg-0', text: 'Welcome to the site visit.' },
    { id: 'seg-1', text: 'The roof pitch is about 35 degrees.' },
    { id: 'seg-2', text: 'Let us check the cellar next.' },
    { id: 'seg-3', text: 'Here is the old gas boiler.' },
    { id: 'seg-4', text: 'The passage is 84 cm wide and clear.' },
  ];
  // Correct hint
  const near = verifyQuote('The roof pitch is about 35 degrees.', segments, { segmentHint: 'seg-2' });
  assert.equal(near.verified, true);
  assert.equal(near.matchedSegmentId, 'seg-1');

  // Distant hint falls back to full transcript
  const far = verifyQuote('The passage is 84 cm wide and clear.', segments, { segmentHint: 'seg-0' });
  assert.equal(far.verified, true);
  assert.equal(far.matchedSegmentId, 'seg-4');
});

test('checkValueNumbersInWindow: catches number in item value missing from verified window', () => {
  const okExact = checkValueNumbersInWindow('84 cm', 'The passage is 84 cm wide');
  assert.equal(okExact.ok, true);

  const badExact = checkValueNumbersInWindow('92 cm', 'The passage is 84 cm wide');
  assert.equal(badExact.ok, false);
  assert.match(badExact.details, /92 cm/);
  assert.match(badExact.details, /84 cm/);

  // Range buckets like "5-7 kWp" accept "6 kWp" inside the range, reject "12 kWp"
  const okRange = checkValueNumbersInWindow('5-7 kWp', "We're aiming for around 6 kWp of solar panels");
  assert.equal(okRange.ok, true);

  const badRange = checkValueNumbersInWindow('10-15 kWp', "We're aiming for around 6 kWp of solar panels");
  assert.equal(badRange.ok, false);

  // Embedded photo IDs like "(ph-1)" should not be mistaken for measurement numbers
  const photoRef = checkValueNumbersInWindow(
    'Rusted storage tank visible in boiler room (ph-1)',
    'Hot water is supplied by electric instantaneous water heaters.'
  );
  assert.equal(photoRef.ok, true);
});

// =========================================================
// B) PHOTO PRIORITISATION FOR DECISION-1 TESTS
// =========================================================

test('prioritizePhotosForDecision: 15 photos with Stage-1 matches at indices 2, 13, 14 all land in first batch of 12', () => {
  const photos = Array.from({ length: 15 }, (_, idx) => ({
    id: `photo-${idx}`,
    filename: `site_${idx}.jpg`,
    title: `Site photo ${idx}`,
  }));

  const stage1Results = [
    { itemId: 'item-a', matchedPhotoIds: ['photo-2'], confidence: 82 },
    { itemId: 'item-b', matchedPhotoIds: ['photo-13'], confidence: 95 },
    { itemId: 'item-c', matchedPhotoIds: ['photo-14'], confidence: 88 },
  ];

  const plan = prioritizePhotosForDecision(photos, stage1Results);
  assert.equal(plan.budget, DECISION_PHOTO_BUDGET);
  assert.equal(plan.batches.length, 1);
  assert.equal(plan.batches[0].length, 12);

  const firstBatchIds = plan.batches[0].map((p) => p.id);
  // Highest score first: photo-13 (95), photo-14 (88), photo-2 (82)
  assert.deepEqual(firstBatchIds.slice(0, 3), ['photo-13', 'photo-14', 'photo-2']);
  assert.ok(firstBatchIds.includes('photo-2'));
  assert.ok(firstBatchIds.includes('photo-13'));
  assert.ok(firstBatchIds.includes('photo-14'));
  assert.equal(plan.deferredPhotos.length, 3);
});

test('prioritizePhotosForDecision: >12 Stage-1 matched photos split into consecutive batches of 12 with none dropped', () => {
  const photos = Array.from({ length: 16 }, (_, idx) => ({
    id: `photo-${idx}`,
    filename: `site_${idx}.jpg`,
  }));
  const stage1Results = photos.slice(0, 15).map((p, idx) => ({
    itemId: `item-${idx}`,
    matchedPhotoIds: [p.id],
    confidence: 70 + idx,
  }));

  const plan = prioritizePhotosForDecision(photos, stage1Results);
  assert.equal(plan.batches.length, 2);
  assert.equal(plan.batches[0].length, 12);
  assert.equal(plan.batches[1].length, 3);
  assert.equal(plan.sentPhotos.length, 15);
  assert.equal(plan.deferredPhotos.length, 1);
  assert.equal(plan.deferredPhotos[0].id, 'photo-15');
  assert.equal(plan.warnings.length, 0);
});

// =========================================================
// C) NaN-SAFE CATALOG LOADING TESTS
// =========================================================

test('parseCatalogJsonSafe: replaces bare NaN and Infinity in value positions while preserving string literals', () => {
  const raw = '{"a": NaN, "b": [1, Infinity], "c": "NaN in a string"}';
  const warnings = [];
  const { data, replacements } = parseCatalogJsonSafe(raw, {
    logger: { warn: (msg) => warnings.push(msg) },
    sourceLabel: 'test-catalog.json',
  });

  assert.deepEqual(data, { a: null, b: [1, null], c: 'NaN in a string' });
  assert.equal(replacements, 2);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /2/);
});

test('parseCatalogJsonSafe: handles -Infinity and value-like text inside strings without corrupting strings', () => {
  const raw = '{"neg": -Infinity, "nested": {"x": NaN, "msg": "note: NaN, Infinity"}}';
  const { data, replacements } = parseCatalogJsonSafe(raw, {
    logger: { warn: () => {} },
  });

  assert.deepEqual(data, {
    neg: null,
    nested: { x: null, msg: 'note: NaN, Infinity' },
  });
  assert.equal(replacements, 2);
});
