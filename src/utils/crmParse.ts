/**
 * Helpers for the free-text values the Princeton CRM stores ("45 Lac", "1.40 Cr.", "1850- 4Bed").
 * The office app keeps the raw text for display and a parsed number for sorting and filtering.
 */

const LAKH = 100_000;
const CRORE = 10_000_000;

/**
 * Parses a Bangladeshi price into taka: "45 Lac" -> 4,500,000, "1.40 Cr." -> 14,000,000,
 * "5.20Cr" -> 52,000,000, "1.47 Core" (the CRM's usual misspelling of Crore) -> 14,700,000,
 * "45,00,000" -> 4,500,000, "6500000" -> 6,500,000.
 *
 * Returns null whenever the text is not one clear price: a range or list ("1.22cr,1.15cr"),
 * a bare small number with no unit ("62", "1.42" — lakh or crore?) or no number at all.
 * A missing number is better than a wrong one, since this value drives sorting and filtering;
 * the original text is always kept and shown.
 */
export function parseBdtAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  // "1.25 Core [2]": the CRM sometimes appends a bracketed note; it is not part of the price.
  const text = String(raw).replace(/\[[^\]]*\]/g, ' ').trim().toLowerCase();
  if (!text) return null;

  // Two numbers (a range or a list) are ambiguous: better no number than a wrong one.
  const numbers = text.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!numbers || numbers.length !== 1) return null;

  const value = parseFloat(numbers[0].replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;

  if (/\bcr(?:ore|ores)?\b|\bcr\.|\d\s*cr\b|\bcor(?:e|es)\b|\d\s*cor(?:e|es)\b/.test(text)) return Math.round(value * CRORE);
  if (/\b(lac|lacs|lakh|lakhs|lak)\b|\d\s*(lac|lakh)/.test(text)) return Math.round(value * LAKH);

  // No unit: only a plain taka amount is unambiguous. "62" or "1.42" could be lakh or crore.
  return value >= 100_000 ? Math.round(value) : null;
}

/**
 * Parses the leading number of a size: "800" -> 800, "1400 sqft" -> 1400, "1850- 4Bed" -> 1850,
 * "1,200" -> 1200. A list of sizes ("1561,1681,1799", several flats in one record) has no single
 * size, so it returns null instead of gluing the digits together.
 */
export function parseSizeSqft(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  // Thousands grouping ("1,200") only when every comma is followed by exactly three digits.
  const match = text.match(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?(?!\d)|^\d+(?:\.\d+)?/);
  if (!match) return null;
  if (/^\s*,\s*\d/.test(text.slice(match[0].length))) return null; // "1799,1612": a list
  const value = parseFloat(match[0].replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The neighbourhood part of a CRM location: "Green Road-Al Amin Road" -> "Green Road".
 * A first part of one or two characters is a block code, not a neighbourhood ("D-8/A" stays "D-8/A").
 */
export function areaOf(location: unknown): string {
  const text = String(location ?? '').trim();
  if (!text) return '';
  const first = text.split(/\s*[-,–]\s*/)[0].trim();
  return (first.length >= 3 ? first : text).slice(0, 60);
}

/** Escapes user text for a case-insensitive "contains" regex. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
