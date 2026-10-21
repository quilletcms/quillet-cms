/**
 * The letters a tile or a round button shows in place of a picture: "Acme
 * Marketing" is AM, "Igor Kozakov" is IK, and "Acme" is A.
 *
 * One letter for a one-word name rather than its first two: "AC" reads as an
 * abbreviation of something, and the tile is a reminder of the name beside
 * it, not a second name. By code point rather than by UTF-16 unit, so a letter
 * outside the basic plane is kept whole instead of drawn as half a surrogate.
 */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0].toUpperCase())
    .join('')
}
