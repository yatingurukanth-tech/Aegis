// Strip ASCII controls (0x00-0x1F, 0x7F), C1 controls (0x80-0x9F), and Unicode bidi overrides.
// eslint-disable-next-line no-control-regex
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Strips ASCII/C1 control characters and Unicode bidi overrides, trims outer whitespace,
 * and slices the result to `maxLen` (default 280).
 */
export function sanitizeNote(input: string, maxLen = 280): string {
  const safeMax = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 280;
  return input.replace(CONTROL_AND_BIDI_RE, '').trim().slice(0, safeMax);
}
