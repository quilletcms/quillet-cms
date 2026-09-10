import { useMemo } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Check } from 'lucide-react'
import { useAllDocuments } from '@/api/hooks/documents'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { folderOf } from '@/lib/key'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

interface LocaleSwitcherProps {
  project: ProjectView
  /** The environment the URL resolved to; the listing is per environment. */
  env: string
  /** The document being looked at, so "translated" means *this* document. */
  documentKey: string
  /** The locale the URL resolved to — never the raw `?locale=`. */
  locale: string
}

/**
 * Which language of this document is on screen (spec §4.9).
 *
 * It changes the `locale` search parameter and nothing else — `to: '.'` with
 * the rest of the search spread through, so the environment survives the switch
 * and the address stays a link somebody can send. No `from`, for the same
 * reason as the environment switcher: the router then resolves `.` against
 * whichever match is current.
 *
 * Which locales exist is read off the tree's own listing, already in the cache
 * because the sidebar drew it — the same collapsed `locales` a document row
 * shows. So the switcher costs nothing, and it cannot disagree with the tree
 * about what has been translated.
 *
 * It is rendered in every state the document page has, the missing-translation
 * one above all: that screen has no document to hang controls off, and getting
 * back to a locale that does exist is the main thing somebody wants from it.
 */
export function LocaleSwitcher({ project, env, documentKey, locale }: LocaleSwitcherProps) {
  const navigate = useNavigate()
  const documents = useAllDocuments(project.slug, env, folderOf(documentKey))

  const translated = useMemo(
    () =>
      new Set(
        documents.items.filter((item) => item.key === documentKey).map((item) => item.locale),
      ),
    [documents.items, documentKey],
  )

  // Until the listing has landed, the switcher says only which locales the
  // project has. Marking every one of them "not translated" while the answer
  // is still on its way would be a claim, and the wrong one.
  const known = !documents.isPending && !documents.isError

  return (
    <Select
      value={locale}
      onValueChange={(next) => {
        void navigate({ to: '.', search: (previous) => ({ ...previous, locale: next }) })
      }}
    >
      <SelectTrigger aria-label="Locale" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {project.locales.map((option) => {
          const missing = known && !translated.has(option)
          return (
            <SelectItem key={option} value={option}>
              {/* The check is decoration: a screen reader is told the same
                  thing by the name, which either is the locale or says it has
                  no translation (spec §9.4). */}
              {missing ? null : <Check aria-hidden="true" className="size-3.5" />}
              {missing ? `${option} (not translated)` : option}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
