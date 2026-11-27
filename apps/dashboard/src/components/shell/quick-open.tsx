import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentType,
  type RefObject,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ArrowRightLeft, Boxes, Database, FileText, Image, Search, Settings } from 'lucide-react'
import { useAllDocuments } from '@/api/hooks/documents'
import { contentRows, order } from '@/components/content/content-rows'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { componentPath, documentPath } from '@/lib/tree'
import { CONTENT_ID } from './skip-link'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type EnvironmentView = components['schemas']['EnvironmentView']

/**
 * Whether this is a Mac, for the one thing that differs: how the shortcut is
 * spelled. Both keys open the dialog everywhere, so a wrong guess costs a hint,
 * never the shortcut.
 */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform)

/**
 * The five sections, as the tabs list them (spec §3.2) — a person who knows
 * where they are going types "med" rather than reaching for the mouse.
 */
const SECTIONS: {
  label: string
  to:
    | '/p/$project/content'
    | '/p/$project/lakes'
    | '/p/$project/media'
    | '/p/$project/components'
    | '/p/$project/promote'
    | '/p/$project/settings'
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
}[] = [
  { label: 'Content', to: '/p/$project/content', icon: FileText },
  { label: 'Data lakes', to: '/p/$project/lakes', icon: Database },
  { label: 'Media', to: '/p/$project/media', icon: Image },
  { label: 'Components', to: '/p/$project/components', icon: Boxes },
  { label: 'Promote', to: '/p/$project/promote', icon: ArrowRightLeft },
  { label: 'Settings', to: '/p/$project/settings', icon: Settings },
]

/**
 * A text field other than the dialog's own: somewhere Ctrl+K belongs to what
 * the person is typing (a link in a rich-text field, a line deleted on a Mac)
 * rather than to the page.
 */
function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true
  if (!(target instanceof HTMLInputElement)) return false
  return ![
    'button',
    'checkbox',
    'color',
    'file',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ].includes(target.type)
}

/**
 * Whether a dialog other than quick open's own is open — a confirmation, a
 * New document form, the narrow panel's sheet.
 */
function otherDialogOpen(own: HTMLElement | null): boolean {
  return [
    ...document.querySelectorAll(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    ),
  ].some((dialog) => dialog !== own)
}

interface QuickOpenProps {
  project: ProjectView
  /** The environment `?env=` resolved to; what is listed and what is kept. */
  env: EnvironmentView
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Going straight to a document by name (spec §3.1, item 4): a button in the
 * header that looks like the search field it opens, and `⌘K` (`Ctrl K` off a
 * Mac) from anywhere in the project.
 *
 * Open or closed is the caller's, because the dialog has two ways in: this
 * button, and on a phone — where the header has no room for it — an item in
 * the account menu (§3.6). Both open the one dialog rather than one each.
 *
 * The shortcut is the window's while the shell is mounted, and steps aside in
 * a text field that is not the dialog's own: an editor that wants Ctrl+K for
 * itself should get it, and nobody typing a title has asked to leave. Inside
 * the dialog's own field it closes the dialog again, the way it opened. It
 * steps aside while another dialog is open, too.
 *
 * Neither the button nor the dialog is violet: finding is not the work the page
 * exists to move forward (spec §4).
 */
export function QuickOpen({ project, env, open, onOpenChange }: QuickOpenProps) {
  const input = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  const opener = useRef<HTMLElement | null>(null)

  // Whatever had focus when the dialog opened — the button, the account
  // menu's button, or wherever the shortcut was pressed — so Escape can hand
  // it back. Radix gives focus back to a `DialogTrigger`, and this dialog has
  // none: it has three ways in. A layout effect, because the dialog moves
  // focus into itself in an ordinary one, after this has read where it was.
  useLayoutEffect(() => {
    if (open && document.activeElement instanceof HTMLElement)
      opener.current = document.activeElement
  }, [open])

  // An effect event, so the listener is added once rather than every time the
  // dialog opens or closes, and still reads the `open` of the moment.
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return
    // Held down, the key repeats; one press is one open or close, not a flicker.
    if (event.repeat || event.altKey || event.shiftKey || event.defaultPrevented) return
    if (isTextField(event.target) && event.target !== input.current) return
    // Not over another dialog: that one is modal, its work is unfinished, and
    // a second layer on top of it would leave two to put away.
    if (otherDialogOpen(content.current)) return
    event.preventDefault()
    onOpenChange(!open)
  })
  useEffect(() => {
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [])

  return (
    <>
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        aria-keyshortcuts={MAC ? 'Meta+K' : 'Control+K'}
        className="hidden h-8 w-44 shrink-0 items-center gap-2 rounded-lg border bg-muted/40 px-2.5 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 sm:flex lg:w-64"
      >
        <Search aria-hidden="true" className="size-3.5 shrink-0" />
        Search content
        {/* Hidden from the name: the shortcut is said by `aria-keyshortcuts`,
            and "Search content Control K" is not what the button does. */}
        <kbd
          aria-hidden="true"
          className="ml-auto rounded border bg-background px-1.5 font-mono text-[10px]"
        >
          {MAC ? '⌘K' : 'Ctrl K'}
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          ref={content}
          className="top-1/3 translate-y-0 sm:max-w-lg"
          bodyClassName="p-0"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // Leaving for a destination, focus belongs to the page that
            // arrives (`go`, below); otherwise back where it came from.
            if (!leaving.current && opener.current?.isConnected) {
              opener.current.focus({ preventScroll: true })
            }
            leaving.current = false
            opener.current = null
          }}
        >
          <DialogTitle className="sr-only">Search content</DialogTitle>
          <DialogDescription className="sr-only">
            Find a document by its title or key, or go to a section.
          </DialogDescription>
          <QuickOpenList
            project={project}
            env={env}
            input={input}
            leave={() => {
              leaving.current = true
              onOpenChange(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * What the dialog lists, mounted only while it is open: the environment's
 * whole listing is a drain of every page, which is worth it when somebody is
 * looking for something and not on every page the header is drawn on. The
 * content index drains the same query, so from there it is already read.
 */
function QuickOpenList({
  project,
  env,
  input,
  leave,
}: {
  project: ProjectView
  env: EnvironmentView
  input: RefObject<HTMLInputElement | null>
  /** Closes the dialog for a destination, leaving focus to the page that arrives. */
  leave: () => void
}) {
  const navigate = useNavigate()
  const { items, isPending, isError } = useAllDocuments(project.slug, env.key, '')
  // One entry per document whatever locales it is in, titled as the content
  // index titles it — by the project's default locale — and in title order,
  // untitled last. The fold and the order are the index's own.
  const rows = useMemo(
    () => order(contentRows(items, project.defaultLocale, new Set(), []), 'title', 'asc'),
    [items, project.defaultLocale],
  )
  const params = { project: project.slug }
  // Carried only when it is not the default, as the section tabs carry it.
  const search = { env: env.isDefault ? undefined : env.key }

  /**
   * Somewhere else, and focus on the page that arrives, as after any other
   * change of page — not back where the dialog was opened from, which is
   * where putting it away (Escape, a click outside) returns it.
   */
  const go = (to: () => Promise<void>) => {
    leave()
    void to().then(() => document.getElementById(CONTENT_ID)?.focus({ preventScroll: true }))
  }

  return (
    // No vim bindings: cmdk would take Ctrl+K as "previous item" and stop it
    // there, and in this dialog Ctrl+K is what puts it away again.
    <Command label="Search content" vimBindings={false}>
      <CommandInput ref={input} placeholder="Search content" />
      <CommandList label="Documents and sections">
        {isPending ? null : <CommandEmpty>Nothing matches.</CommandEmpty>}
        {isPending ? (
          <p className="px-3 py-2 text-sm text-muted-foreground">Reading the documents…</p>
        ) : isError ? (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            The documents could not be read. The sections are still here.
          </p>
        ) : null}
        {rows.length > 0 ? (
          <CommandGroup heading="Documents">
            {rows.map((row) => (
              <CommandItem
                key={row.key}
                // The key is what makes an entry unique; the title is what
                // somebody usually types.
                value={row.key}
                keywords={row.title ? [row.title] : []}
                onSelect={() =>
                  go(() =>
                    navigate({
                      // A schema's editor is the builder (§5.3), as in the index.
                      to:
                        row.kind === 'schema'
                          ? componentPath(project.slug, row.key.slice(SCHEMAS_SEGMENT.length + 1))
                          : documentPath(project.slug, row.key),
                      search,
                    }),
                  )
                }
              >
                <FileText aria-hidden="true" className="text-muted-foreground" />
                <span className="min-w-0 truncate">{row.title ?? row.key}</span>
                {row.title ? (
                  <span className="ml-auto min-w-0 truncate font-mono text-xs text-muted-foreground">
                    {row.key}
                  </span>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        <CommandGroup heading="Sections">
          {SECTIONS.map(({ label, to, icon: Icon }) => (
            <CommandItem
              key={to}
              value={label}
              onSelect={() => go(() => navigate({ to, params, search }))}
            >
              <Icon aria-hidden="true" className="text-muted-foreground" />
              {label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
