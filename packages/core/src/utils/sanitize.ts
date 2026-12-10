/**
 * Strips ASCII control characters (`\u0000-\u001F`, `\u007F`), trims outer whitespace,
 * and slices the result to `maxLen` (default 280).
 */
export function sanitizeNote(input: string, maxLen = 280): string {
  const safeMax = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 280;
  let cleaned = '';

  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      continue;
    }
    cleaned += input.charAt(i);
  }

  return cleaned.trim().slice(0, safeMax);
}
