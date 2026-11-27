import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { RefField } from '@/components/schema-form/ref-field'
import { FAILED, LOADING, NO_MATCH } from '@/components/schema-form/ref-picker'
import { fx } from '../msw/fixtures'
import { gate } from '../msw/gate'
import { server } from '../msw/server'
import { documentId, seedLakeWorld, state } from '../msw/state'
import { renderWithProviders } from '../render'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type RefSpec = Extract<LeafSpec, { kind: 'ref' }>

const LIST = '/api/v1/projects/:project/envs/:env/documents'

function spec(overrides: Partial<RefSpec> = {}): RefSpec {
  return {
    kind: 'ref',
    name: 'target',
    label: 'Target',
    required: false,
    // Every field says whether it is translated per locale or shared from the
    // default one (§5); `true` is the keyword's own default.
    translatable: true,
    target: 'hero',
    ...overrides,
  }
}

/**
 * The picker over a property something else owns, which is the arrangement the
 * generated form is in: the draft holds the body, the field draws it and hands
 * every edit straight back. `seen.value` is the property as it would be saved.
 */
function renderField(fieldSpec: RefSpec, initial?: unknown) {
  const seen: { value: unknown } = { value: initial }

  function Harness() {
    const [value, setValue] = useState<unknown>(initial)
    seen.value = value
    return (
      <RefField
        slug="acme"
        env="main"
        defaultLocale="en-US"
        documentKey="pages/home"
        spec={fieldSpec}
        value={value}
        onChange={(next) => setValue(next)}
      />
    )
  }

  return { seen, ...renderWithProviders(<Harness />) }
}

/**
 * The box, once the environment's documents have arrived behind it.
 *
 * Opened and closed again to wait for them: the list is the only thing on
 * screen that says a listing is still in flight, so a test that did not look
 * at it would go on to assert about candidates that had not arrived.
 */
async function openPicker(fieldSpec: RefSpec = spec(), initial?: unknown) {
  const rendered = renderField(fieldSpec, initial)
  const input = screen.getByRole('combobox', { name: 'Target' })
  await userEvent.click(input)
  await waitFor(() => expect(screen.queryByText(LOADING)).toBeNull())
  await userEvent.keyboard('{Escape}')
  return { ...rendered, input }
}

/**
 * Two more documents to choose between: one bound to the same schema as the
 * seeded `landing/hero`, one bound to another, and one that is not json at all.
 */
beforeEach(() => {
  for (const document of [
    fx.documentView({ key: 'promos/spring', title: 'Spring promo', schema: 'hero', content: {} }),
    fx.documentView({ key: 'promos/summer', title: null, schema: 'cta', content: {} }),
    fx.documentView({ key: 'notes/plain', type: 'text', title: 'A note', content: 'words' }),
    // The document the harness below is editing: a candidate in every respect
    // except that it is itself.
    fx.documentView({ key: 'pages/home', title: 'Home', content: {} }),
  ]) {
    state.documents.set(documentId(document.key, document.locale), document)
  }
})

describe('the reference picker', () => {
  it('has its live region on the page before there is anything to announce', async () => {
    const { input } = await openPicker()

    // Mounted with the field rather than with the popup: a region that appears
    // with its text already in it is a region screen readers generally do not
    // announce, which is exactly the failure the popup's own comment warns
    // about — only the *transitions* between its three sentences would be read.
    const live = screen.getByRole('status')
    expect(live).toBeEmptyDOMElement()

    await userEvent.click(input)
    await userEvent.type(input, 'nothing matches this')

    expect(screen.getByRole('status')).toBe(live)
    expect(live).toHaveTextContent(NO_MATCH)
  })

  it('is a combobox that says what it controls and what it has open', async () => {
    const { input } = await openPicker()
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(input).toHaveAttribute('aria-autocomplete', 'list')
    // And nothing while there is nothing: the list exists only while the popup
    // is open with matches in it, so a closed box pointing at its id would be
    // a reference to an element that is not there.
    expect(input).not.toHaveAttribute('aria-controls')
    expect(screen.queryByRole('listbox')).toBeNull()

    await userEvent.click(input)

    expect(input).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('listbox')
    expect(input.getAttribute('aria-controls')).toBe(list.id)
    // The active option is named rather than focused: focus stays in the box
    // being typed into, which is the whole of the combobox pattern. The list
    // opens on its first option, so Enter always has something to take.
    // Nothing is active until somebody moves: manual selection, which is what
    // `aria-autocomplete="list"` with no inline completion declares.
    const options = within(list).getAllByRole('option')
    expect(input).not.toHaveAttribute('aria-activedescendant')

    await userEvent.keyboard('{ArrowDown}')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id)
    await userEvent.keyboard('{ArrowDown}')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id)
  })

  it('offers only the json documents bound to the schema the property names', async () => {
    const { input } = await openPicker()
    await userEvent.click(input)

    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Herolanding/hero',
      'Spring promopromos/spring',
    ])
  })

  it('offers every document a person could point at when the target is any', async () => {
    const { input } = await openPicker(spec({ target: '*' }))
    await userEvent.click(input)

    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    // Folder settings, schemas and anything that is not json are not documents
    // a reference can resolve; an untitled one is offered as its key. A key
    // with `_index` merely *in* it is content like any other.
    expect(options.map((option) => option.textContent)).toEqual([
      'Herolanding/hero',
      'Springlanding/spring',
      'Old indexnotes/old_index',
      'Spring promopromos/spring',
      'promos/summerpromos/summer',
    ])
  })

  it('never offers a lake as a reference target', async () => {
    seedLakeWorld()
    const { input } = await openPicker(spec({ target: '*' }))
    await userEvent.click(input)

    // A lake is json with no schema, which is every other test of ANY's
    // candidate — and still not content a reference can resolve (spec §5.3).
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options.length).toBeGreaterThan(0)
    expect(options.filter((option) => option.textContent?.includes('_lakes/'))).toEqual([])
    expect(screen.queryByRole('option', { name: /_lakes\/checkout-errors/ })).toBeNull()
  })

  it('chooses with the keyboard alone, and writes `$ref`', async () => {
    const { input, seen } = await openPicker()
    await userEvent.click(input)
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    expect(seen.value).toEqual({ $ref: 'promos/spring' })
    expect(input).toHaveValue('Spring promo')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('writes nothing for an Enter nobody aimed', async () => {
    const { input, seen } = await openPicker()
    // Out of the box and back into it with the keyboard, which is how somebody
    // filling in the form arrives here.
    await userEvent.click(document.body)
    await userEvent.tab()
    expect(input).toHaveFocus()
    await userEvent.keyboard('{Enter}')

    // Tab into a field and press Enter is the reflex every other box in this
    // form rewards; here it must not pick whichever document happened to sort
    // first.
    expect(seen.value).toBeUndefined()
    expect(input).toHaveValue('')
  })

  it('keeps everything else the property was carrying', async () => {
    const { input, seen } = await openPicker(spec(), { $ref: 'landing/hero', label: 'Spring' })
    await userEvent.click(input)
    await userEvent.click(screen.getByRole('option', { name: /Spring promo/ }))

    expect(seen.value).toEqual({ $ref: 'promos/spring', label: 'Spring' })
  })

  it('filters by title and by key, whatever the case', async () => {
    const { input } = await openPicker()
    await userEvent.click(input)
    await userEvent.type(input, 'SPRING')
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1)

    await userEvent.clear(input)
    await userEvent.type(input, 'landing/')
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent('landing/hero')
  })

  it('says so when nothing matches, and stays open', async () => {
    const { input } = await openPicker()
    await userEvent.click(input)
    await userEvent.type(input, 'nothing like this')

    expect(screen.getByRole('status')).toHaveTextContent(NO_MATCH)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes on Escape and puts the chosen document back in the box', async () => {
    const { input } = await openPicker(spec(), { $ref: 'landing/hero' })
    expect(input).toHaveValue('Hero')

    await userEvent.click(input)
    await userEvent.type(input, 'spring')
    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input).toHaveValue('Hero')
  })

  it('takes the property off the document when the reference is cleared', async () => {
    const { seen } = await openPicker(spec(), { $ref: 'landing/hero' })
    await userEvent.click(screen.getByRole('button', { name: 'Clear Target' }))

    expect(seen.value).toBeUndefined()
    expect(screen.getByRole('combobox', { name: 'Target' })).toHaveValue('')
  })

  it('keeps a key it cannot account for, and says what is wrong with it', async () => {
    const { input, seen } = await openPicker(spec(), { $ref: 'landing/gone' })

    expect(input).toHaveValue('landing/gone')
    const hint = await screen.findByText(
      'This document was not found or does not use the hero schema.',
    )
    // Said to everybody: the one sentence that explains why the box holds a key
    // instead of a name is part of what the control is described by.
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(hint.id)
    expect(seen.value).toEqual({ $ref: 'landing/gone' })
  })

  it('does not offer the document being edited to itself', async () => {
    const { input } = await openPicker(spec({ target: '*' }))
    await userEvent.click(input)

    // `pages/home` is the document this form is drawing: a body that pointed at
    // itself would be inlined into itself until delivery ran out of depth.
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options.map((option) => option.textContent).join(' ')).not.toContain('pages/home')
  })

  it('falls back to another locale’s title where the default has none', async () => {
    const titled = fx.documentView({
      key: 'promos/winter',
      locale: 'de-DE',
      title: 'Winteraktion',
      schema: 'hero',
      content: {},
    })
    state.documents.set(documentId(titled.key, titled.locale), titled)
    state.documents.set(
      documentId('promos/winter', 'en-US'),
      fx.documentView({ key: 'promos/winter', title: null, schema: 'hero', content: {} }),
    )

    const { input } = await openPicker()
    await userEvent.click(input)
    expect(
      within(screen.getByRole('listbox')).getByRole('option', { name: /Winteraktion/ }),
    ).toBeInTheDocument()
  })

  it('is usable while the documents are still on their way', async () => {
    // Held, not delayed: the click below takes as long as the machine takes,
    // and a timer that was meant to outlast it would not on a loaded one.
    const listing = gate()
    server.use(
      http.get(LIST, async () => {
        await listing.held
        return undefined
      }),
    )
    renderField(spec())

    const input = screen.getByRole('combobox', { name: 'Target' })
    await userEvent.click(input)
    expect(input).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent(LOADING)

    listing.release()
    await waitFor(() => expect(screen.queryByText(LOADING)).toBeNull())
    expect(within(screen.getByRole('listbox')).getAllByRole('option').length).toBeGreaterThan(0)
  })

  it('says what it is while it holds nothing', async () => {
    // It used to be a bare box: no placeholder, no icon, no chevron — the one
    // control that points a document at another, reading as a text field
    // somebody was expected to know the key for.
    renderField(spec(), {})

    const input = screen.getByRole('combobox', { name: 'Target' })
    expect(input).toHaveAttribute('placeholder', 'Search by title or key')
    expect(input).toHaveValue('')
  })

  it('says the list could not be loaded, and still holds its value', async () => {
    server.use(
      http.get(LIST, () =>
        HttpResponse.json({ error: 'internal', message: 'Broke.' }, { status: 500 }),
      ),
    )
    renderField(spec(), { $ref: 'landing/hero' })

    const input = screen.getByRole('combobox', { name: 'Target' })
    await userEvent.click(input)
    expect(await screen.findByRole('status')).toHaveTextContent(FAILED)
    // No banner and no blanked field: the property still points where it did.
    expect(input).toHaveValue('landing/hero')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // A field low in the window opened its list past the bottom edge, where
  // nobody could see the documents they were choosing between.
  it('scrolls its popup into view once the candidates have arrived in it', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    try {
      renderField(spec())
      await userEvent.click(screen.getByRole('combobox', { name: 'Target' }))
      const list = await screen.findByRole('listbox')
      // Capped, with its own scrolling, so the box is never taller than the
      // window can show and `nearest` never pushes the field out of sight.
      expect(list).toHaveClass('max-h-60', 'overflow-y-auto')
      const popup = scrolled.mock.contexts.at(-1) as Element | undefined
      expect(popup?.contains(list)).toBe(true)
      expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' })
    } finally {
      scrolled.mockRestore()
    }
  })
})
