/**
 * NaN-safe JSON catalog loader for Node.js.
 *
 * Replaces bare non-finite JSON tokens (`NaN`, `Infinity`, `-Infinity`) with
 * `null` ONLY in value positions (never inside string literals), logs a warning
 * with the replacement count, and parses cleanly.
 */

import fs from 'node:fs';

// Value-position non-finite token matcher (also skips JSON string literals intact)
export const NON_FINITE_VALUE_RE =
  /"(?:\\.|[^"\\])*"|([:\[,]\s*)(NaN|-?Infinity)(?=\s*[,\]}])/g;

/**
 * Sanitize bare NaN / Infinity / -Infinity tokens in JSON value positions only.
 * Never mutates occurrences inside JSON string literals.
 *
 * @param {string} text
 * @returns {{ sanitized: string, replacements: number }}
 */
export function sanitizeCatalogJsonText(text) {
  let replacements = 0;
  const sanitized = String(text ?? '').replace(
    NON_FINITE_VALUE_RE,
    (match, prefix, token) => {
      if (!token) {
        // Matched a JSON string literal — return completely unchanged
        return match;
      }
      replacements += 1;
      return `${prefix}null`;
    }
  );
  return { sanitized, replacements };
}

/**
 * Parse a catalog JSON string safely, replacing bare non-finite value tokens
 * with `null` and logging a warning if any replacements were needed.
 *
 * @param {string} text
 * @param {{ logger?: { warn: Function }, sourceLabel?: string }} [options]
 * @returns {{ data: any, replacements: number }}
 */
export function parseCatalogJsonSafe(
  text,
  { logger = console, sourceLabel = 'catalog.json' } = {}
) {
  const { sanitized, replacements } = sanitizeCatalogJsonText(text);
  if (replacements > 0 && logger && typeof logger.warn === 'function') {
    logger.warn(
      `[catalog] Replaced ${replacements} non-finite JSON token(s) (NaN/Infinity) with null in ${sourceLabel}`
    );
  }
  const data = JSON.parse(sanitized);
  return { data, replacements };
}

/**
 * Load and parse a catalog JSON file from disk using the NaN-safe parser.
 *
 * @param {string} filePath
 * @param {{ logger?: { warn: Function } }} [options]
 * @returns {any}
 */
export function loadCatalogFile(filePath, { logger = console } = {}) {
  if (!fs.existsSync(filePath)) return {};
  const rawText = fs.readFileSync(filePath, 'utf8');
  const { data } = parseCatalogJsonSafe(rawText, {
    logger,
    sourceLabel: filePath,
  });
  return data;
}
