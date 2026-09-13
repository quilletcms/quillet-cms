/**
 * What a field set with nothing translatable in it says (§5).
 *
 * A shared field exists in the default locale only, so on a translation there
 * is no control and no inherited row: it is not untranslated, it is somebody
 * else's field. A group whose every field is one of those would otherwise be an
 * empty box with a legend, which reads as a section that failed to load.
 */
export function SharedNote() {
  return <p className="text-sm text-muted-foreground">Shared across locales.</p>
}
