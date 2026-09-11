import { ArrowDownToLine } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { copy } from '@/lib/copy'

interface FallbackBadgeProps {
  /** The locale being edited — the one that has no value of its own. */
  locale: string
  /** The locale a reader gets instead, which is the project's default. */
  defaultLocale: string
  /**
   * What is inherited: one field of a structured document, or the whole of a
   * Markdown or text one. The badge reads the same either way (spec §9.4);
   * only the tooltip's consequence is worded for the thing it is about.
   */
  scope?: 'field' | 'document'
  className?: string
}

/**
 * "Inherited from en": this is not translated, and a reader is being served the
 * default locale in its place (spec §4.9).
 *
 * An icon *and* the words, never colour alone (spec §9.4) — the distinction it
 * draws is between two perfectly ordinary-looking pieces of text, one of which
 * is in the wrong language, and nothing about the value on screen says which.
 *
 * The tooltip carries the consequence rather than the label, because that is
 * the part somebody would otherwise have to infer: not "this field is marked",
 * but "until you write one, this is what your readers see".
 */
export function FallbackBadge({
  locale,
  defaultLocale,
  scope = 'field',
  className,
}: FallbackBadgeProps) {
  return (
    <TooltipProvider>
      <Tooltip>
        {/* A span rather than the trigger's own button: there is nothing to
            press. `tabIndex` is what keeps the explanation reachable without a
            pointer, which a `title` attribute would not be. */}
        <TooltipTrigger asChild>
          <Badge variant="secondary" tabIndex={0} className={className}>
            <ArrowDownToLine aria-hidden="true" />
            {copy.inheritedFrom(defaultLocale)}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          {scope === 'document'
            ? `This document has no ${locale} version; readers get the ${defaultLocale} one until you write it.`
            : `This field has no ${locale} value; readers get the ${defaultLocale} value until you add one.`}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
