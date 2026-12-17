/** As deep as Reading reads them (micromark). */
const PARENTHESIS_LEVELS = 32;

/**
 * The source of a pattern for an unwrapped address: its parentheses pair up or
 * are escaped. `stops` are the characters that end it, as in a `[…]`.
 */
export function addressPattern(stops: string): string {
  const plain = `\\\\.|[^()\\\\${stops}]`;
  let pattern = `(?:${plain})*`;
  for (let level = 0; level < PARENTHESIS_LEVELS; level++) pattern = `(?:${plain}|\\(${pattern}\\))*`;
  return pattern;
}
