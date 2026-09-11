import { beforeEach, describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { preferJsonView, renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { copy } from '@/lib/copy'

/** The default locale's document: everything a translation is measured against. */
const EN = { title: 'Hello', cta: 'Get started', hero: { sub: 'Sub', alt: 'Alt text' } }

/** A translation two fields short of it — `cta` and `hero.alt`. */
const DE = { title: 'Hallo', hero: { sub: 'Unter' } }

const HERO_DE = '/p/acme/docs/landing/hero?env=main&locale=de'

/**
 * A project with a locale nobody has translated into, and one document that is
 * partly translated. Written into the world the handlers answer from rather
 * than into the fixtures themselves, so `resetFixtures()` still hands the next
 * test an untouched copy.
 */
beforeEach(() => {
  state.projects[0].locales = ['en', 'de', 'uk']
  // Shaped for fallback, not for the folder's schema: `hero` refuses `cta` and
  // `hero`, and a save the double now measures would refuse them too. Every
  // test here is about what a translation inherits, so the folder's binding
  // is released rather than the bodies bent to it.
  state.folderDefaults.delete('landing/')
  state.documents.set(documentId('landing/hero', 'en'), fx.documentView({ content: EN }))
  state.documents.set(
    documentId('landing/hero', 'de'),
    fx.documentView({ locale: 'de', title: 'Held', content: DE }),
  )
})

/** Replaces the editor's text the way `document.test.tsx` does — see the note there. */
function retype(container: HTMLElement, text: string) {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  act(() => {
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

const editor = () => screen.getByRole('textbox', { name: 'Document content' })
const switcher = () => screen.getByRole('combobox', { name: 'Locale' })
const panel = () => screen.getByRole('region', { name: 'Inherited fields' })

async function chooseLocale(name: string) {
  await userEvent.click(switcher())
  await userEvent.click(await screen.findByRole('option', { name }))
}

/**
 * Every test here is about the text, the parse or the draft, and
 * `landing/hero` is bound to a simple schema — so it would open as a form.
 */
beforeEach(() => preferJsonView('landing/hero'))

describe('a document open in a locale that is not the default', () => {
  it('marks the fields it is inheriting from the default locale', async () => {
    await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    const inherited = panel()
    expect(inherited).toHaveTextContent('2 fields inherited from en')
    expect(within(inherited).getByRole('button', { name: 'cta' })).toBeInTheDocument()
    expect(within(inherited).getByRole('button', { name: 'hero.alt' })).toBeInTheDocument()
    // Never colour alone (spec §9.4): each one says so in words.
    const badges = within(inherited).getAllByText(copy.inheritedFrom('en'))
    expect(badges).toHaveLength(2)

    // And the consequence, for anyone who wonders what "inherited" costs.
    await userEvent.hover(badges[0])
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'This field has no de value; readers get the en value until you add one.',
    )
  })

  it('inserts an inherited field into the draft, and stops calling it inherited', async () => {
    await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(within(panel()).getByRole('button', { name: 'cta' }))

    // The default locale's value, in the draft, ready to be translated.
    await waitFor(() => expect(editor()).toHaveTextContent(/"cta": "Get started"/))
    // …and no longer inherited, because the draft now has one of its own.
    await waitFor(() => expect(panel()).toHaveTextContent('1 field inherited from en'))
    expect(within(panel()).queryByRole('button', { name: 'cta' })).toBeNull()
    // What was already translated is untouched.
    expect(editor()).toHaveTextContent(/"sub": "Unter"/)
  })

  it('will not insert into a draft that is not JSON yet', async () => {
    const { container } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    retype(container, '{"title": "Hallo",')

    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'cta' })).toBeDisabled())
    expect(panel()).toHaveTextContent('Fix the JSON before adding a field to it.')
  })
})

describe('the locale switcher', () => {
  it('says which locales have no translation of the document', async () => {
    await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    await userEvent.click(switcher())
    expect(await screen.findByRole('option', { name: 'en' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'de' })).toBeInTheDocument()
    // A locale that has one is checked; the check is decoration beside the
    // name, and the name is what carries it for anyone who cannot see the tick.
    expect(screen.getByRole('option', { name: 'en' }).querySelector('svg')).not.toBeNull()
    const missing = screen.getByRole('option', { name: 'uk (not translated)' })
    expect(missing).toBeInTheDocument()
    expect(missing.querySelector('svg')).toBeNull()
  })

  it('changes the locale, keeps the environment, and reaches the untranslated screen', async () => {
    const { router } = await renderRoute(HERO_DE)
    await screen.findByRole('textbox', { name: 'Document content' })

    await chooseLocale('uk (not translated)')

    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'main', locale: 'uk' }))
    expect(router.state.location.pathname).toBe('/p/acme/docs/landing/hero')
    expect(await screen.findByText(copy.noTranslationYet('uk'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start the uk translation' })).toBeInTheDocument()
    // The one screen where the switcher matters most is the one that has no
    // document to hang it off, so it has to be there too.
    expect(switcher()).toBeInTheDocument()
    // Nothing to save until there is something to save it to.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })
})

describe('a locale the project does not have', () => {
  // A state rather than a silent redirect: the address is wrong, and rewriting
  // it would hide a broken link somebody is about to send again.
  it('does not open a document in a locale the project does not have', async () => {
    const { router } = await renderRoute('/p/acme/docs/landing/hero?locale=fr')
    expect(await screen.findByText('This project has no fr locale.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Its locales are en, de, uk. Add it in Settings, or open a locale that exists.',
      ),
    ).toBeInTheDocument()
    // Nothing of the document was drawn under the wrong address.
    expect(screen.queryByRole('textbox', { name: 'Document content' })).toBeNull()
    // The switcher above it selects nothing rather than drawing an empty
    // trigger or claiming the default is on screen; every real locale is
    // still one click away, which is the fastest way out of a bad address.
    expect(screen.getByRole('combobox', { name: 'Locale' })).toHaveTextContent('Choose a locale')
    expect(screen.getByRole('combobox', { name: 'Locale' })).toBeEnabled()

    await userEvent.click(screen.getByRole('link', { name: 'Open the en version' }))
    await waitFor(() => expect(router.state.location.searchStr).not.toContain('locale=fr'))
    expect(router.state.location.pathname).toBe('/p/acme/docs/landing/hero')
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toBeInTheDocument()
  })
})

describe('an empty ?locale=', () => {
  // `?locale=` with nothing after it names no locale at all, and is read as
  // the address without it rather than as a project with no "" locale.
  it('opens the default locale', async () => {
    await renderRoute('/p/acme/docs/landing/hero?locale=')
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toBeInTheDocument()
    expect(screen.queryByText(/This project has no/)).toBeNull()
    expect(switcher()).toHaveTextContent('en')
  })
})

describe('a translation that does not exist yet', () => {
  it('starts the structured document empty, so every field reads as inherited', async () => {
    await renderRoute('/p/acme/docs/landing/hero?locale=uk')

    // The default locale is on screen, so there is something to translate from.
    expect(await screen.findByRole('textbox', { name: 'en content, read-only' })).toHaveTextContent(
      /"cta": "Get started"/,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Start the uk translation' }))

    await waitFor(() =>
      expect(state.documents.get(documentId('landing/hero', 'uk'))).toMatchObject({
        content: {},
        type: 'json',
      }),
    )
    // And the editor takes over from the offer, holding nothing: the fields are
    // all still the default locale's, which is what the inherited panel is for.
    expect(await screen.findByRole('textbox', { name: 'Document content' })).toHaveTextContent('{}')
    expect(
      await screen.findByRole('heading', { name: '3 fields inherited from en' }),
    ).toBeInTheDocument()
  })

  // The per-field badge has no field to sit on when the whole document is
  // inherited, so the read-only body carries it instead — icon and words,
  // never colour alone (spec §9.4).
  it('marks a whole untranslated markdown document as inherited', async () => {
    await renderRoute('/p/acme/docs/docs/intro?locale=de')
    await screen.findByRole('button', { name: 'Start the de translation' })
    const badge = screen.getByText(copy.inheritedFrom('en'))
    expect(badge).toBeInTheDocument()
    expect(badge.querySelector('svg')).not.toBeNull()
    // The consequence, worded for a whole document rather than a field.
    await userEvent.hover(badge)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'This document has no de version; readers get the en one until you write it.',
    )
  })

  it('leaves the structured screen to the inherited panel', async () => {
    await renderRoute('/p/acme/docs/landing/hero?locale=uk')
    await screen.findByRole('button', { name: 'Start the uk translation' })
    expect(screen.queryByText(copy.inheritedFrom('en'))).toBeNull()
  })

  it('starts a Markdown translation empty rather than copying the prose', async () => {
    await renderRoute('/p/acme/docs/docs/intro?locale=de')

    await userEvent.click(await screen.findByRole('button', { name: 'Start the de translation' }))

    await waitFor(() =>
      expect(state.documents.get(documentId('docs/intro', 'de'))).toMatchObject({
        content: '',
        type: 'md',
      }),
    )
  })
})
