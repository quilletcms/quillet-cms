import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AssetField } from '@/components/schema-form/asset-field'
import { fx } from '../msw/fixtures'
import { renderWithProviders } from '../render'
import { state } from '../msw/state'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type AssetSpec = Extract<LeafSpec, { kind: 'asset' }>

/** An id of the right shape that names nothing in the project. */
const GONE = 'z'.repeat(26)

function spec(overrides: Partial<AssetSpec> = {}): AssetSpec {
  return {
    kind: 'asset',
    name: 'cover',
    label: 'Cover',
    required: false,
    translatable: true,
    // `media` rather than `widget`: the three file widgets are one kind with a
    // family, and the name says which of `x-quillet.widget`'s meanings it is.
    media: 'image',
    ...overrides,
  }
}

function renderField(fieldSpec: AssetSpec, initial?: unknown, error?: string) {
  const seen: { value: unknown } = { value: initial }
  function Harness() {
    const [value, setValue] = useState<unknown>(initial)
    seen.value = value
    return (
      <AssetField slug="acme" spec={fieldSpec} value={value} onChange={setValue} error={error} />
    )
  }
  return { seen, ...renderWithProviders(<Harness />) }
}

describe('the image/file field', () => {
  it('is a group named by the label, offering to choose when empty', () => {
    renderField(spec())
    const group = screen.getByRole('group', { name: 'Cover' })
    expect(within(group).getByRole('button', { name: 'Choose an image' })).toBeInTheDocument()
    expect(within(group).queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('shows the chosen file as a thumbnail with its name and size', async () => {
    const { seen } = renderField(spec(), { $asset: state.assets[0].id })
    const group = screen.getByRole('group', { name: 'Cover' })
    expect(await within(group).findByText('dot.png')).toBeInTheDocument()
    expect(within(group).getByText(`${fx.pngBytes.length} B`)).toBeInTheDocument()
    expect(within(group).getByRole('presentation')).toHaveAttribute('src', state.assets[0].url)
    expect(within(group).getByRole('button', { name: 'Change' })).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('button', { name: 'Clear' }))
    expect(seen.value).toBeUndefined()
  })

  it("opens the picker with the field's bounds and writes exactly { $asset }", async () => {
    const { seen } = renderField(spec({ accept: ['image/png'], maxBytes: 1000 }), {
      $asset: GONE,
      note: 'kept?',
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    expect(within(dialog).getByText('Showing PNG files up to 1000 B.')).toBeInTheDocument()
    await userEvent.click(await within(dialog).findByRole('option', { name: 'dot.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    // One key and nothing else: that is the only shape delivery resolves (§6.2).
    expect(seen.value).toEqual({ $asset: state.assets[0].id })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('leaves the value alone when the picker is closed without a choice', async () => {
    const held = { $asset: state.assets[0].id }
    const { seen } = renderField(spec(), held)
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(seen.value).toBe(held)
    expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus()
  })

  it('keeps a file it cannot account for, and says what is wrong with it', async () => {
    const { seen } = renderField(spec(), { $asset: GONE })
    const group = screen.getByRole('group', { name: 'Cover' })
    const hint = await within(group).findByText('This file was not found or is not an image.')
    expect(group.getAttribute('aria-describedby')?.split(' ')).toContain(hint.id)
    expect(seen.value).toEqual({ $asset: GONE })
    expect(within(group).getByRole('button', { name: 'Change' })).toBeInTheDocument()
    // A problem under a control reads as a problem (v1 §9.2): the same size
    // and colour a 422 gets, not the weight of help text — and the group says
    // so to a screen reader too, because the value really is wrong.
    expect(hint).toHaveClass('text-destructive')
    expect(hint).not.toHaveClass('text-muted-foreground')
    expect(group).toHaveAttribute('aria-invalid', 'true')
  })

  it('draws the whole id of a file it cannot name, rather than nine characters of it', async () => {
    renderField(spec(), { $asset: GONE })
    const group = screen.getByRole('group', { name: 'Cover' })
    // The id is the only true thing known about the value, and it was being
    // drawn inside a `truncate` box — 26 characters shown as nine and an
    // ellipsis, which names nothing. It wraps instead, and carries a `title`.
    const shown = within(group).getByText(GONE)
    expect(shown).not.toHaveClass('truncate')
    expect(shown).toHaveAttribute('title', GONE)
  })

  it('says so for a file that exists but is not an image', async () => {
    renderField(spec(), { $asset: state.assets[1].id })
    expect(
      await screen.findByText('This file was not found or is not an image.'),
    ).toBeInTheDocument()
  })

  it('says only "not found" for a file widget, which takes any type', async () => {
    renderField(spec({ media: 'file', label: 'Attachment' }), { $asset: GONE })
    expect(await screen.findByText('This file was not found.')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Attachment' })).toBeInTheDocument()
  })

  it('draws the third widget as its own field rather than refusing the form', async () => {
    // The API's `FILE_WIDGETS` is image, video, file. A `video` property used
    // to fall past the asset branch and throw for the whole schema.
    renderField(spec({ media: 'video', label: 'Clip' }))
    const group = screen.getByRole('group', { name: 'Clip' })
    await userEvent.click(within(group).getByRole('button', { name: 'Choose a video' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose a video' })
    expect(within(dialog).getByText('Showing video files.')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says "not a video" for a video widget, in the API\'s own family sentence', async () => {
    renderField(spec({ media: 'video', label: 'Clip' }), { $asset: state.assets[1].id })
    expect(
      await screen.findByText('This file was not found or is not a video.'),
    ).toBeInTheDocument()
  })

  it("puts the server's sentence under the field, in place of the guess", async () => {
    renderField(spec(), { $asset: state.assets[1].id }, '"note.pdf" is not an image.')
    const group = screen.getByRole('group', { name: 'Cover' })
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(group).toHaveAccessibleDescription('"note.pdf" is not an image.')
    // The API's verdict replaces the hint word for word (spec §9.5) rather
    // than being said beside it, which would be the same refusal twice.
    await waitFor(() =>
      expect(screen.queryByText('This file was not found or is not an image.')).toBeNull(),
    )
  })
})

describe('a use of a file', () => {
  /** The seeded PNG, described, which is what "the default" means below. */
  function described(alt = 'A dot'): string {
    state.assets[0].alt = alt
    return state.assets[0].id
  }

  it('inherits the file’s description by default and shows what that is', async () => {
    renderField(spec(), { $asset: described() })
    expect(await screen.findByRole('checkbox', { name: 'Use default description' })).toBeChecked()
    expect(screen.getByText('Default: A dot')).toBeInTheDocument()
    expect(screen.queryByLabelText('Description for this use')).toBeNull()
  })

  it('says so for a file nobody has described', async () => {
    state.assets[0].alt = null
    renderField(spec(), { $asset: state.assets[0].id })
    expect(await screen.findByText('This file has no default description.')).toBeInTheDocument()
  })

  it('reveals a description for this use when the default is turned off', async () => {
    const { seen } = renderField(spec(), { $asset: described() })
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Use default description' }))
    // Off means "this use has its own", which starts as an explicit empty.
    expect(seen.value).toEqual({ $asset: state.assets[0].id, alt: '' })
    await userEvent.type(screen.getByLabelText('Description for this use'), 'A tree')
    expect(seen.value).toEqual({ $asset: state.assets[0].id, alt: 'A tree' })
  })

  it('keeps an emptied description as an explicit empty, not as inherit', async () => {
    const id = described()
    const { seen } = renderField(spec(), { $asset: id, alt: 'A tree' })
    const box = await screen.findByLabelText('Description for this use')
    expect(box).toHaveValue('A tree')
    await userEvent.clear(box)
    expect(seen.value).toEqual({ $asset: id, alt: '' })
  })

  it('turning the default back on drops the override', async () => {
    const id = described()
    const { seen } = renderField(spec(), { $asset: id, alt: 'A tree' })
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Use default description' }))
    expect(seen.value).toEqual({ $asset: id })
  })

  it('a caption is its own optional field', async () => {
    const id = described()
    const { seen } = renderField(spec(), { $asset: id })
    await userEvent.type(await screen.findByLabelText('Caption'), 'Spring')
    expect(seen.value).toEqual({ $asset: id, caption: 'Spring' })
    // Nothing to inherit, so an emptied caption is removed rather than kept
    // as an empty string nobody asked for.
    await userEvent.clear(screen.getByLabelText('Caption'))
    expect(seen.value).toEqual({ $asset: id })
  })

  it('a decorative image suppresses the description and says so', async () => {
    const id = described()
    const { seen } = renderField(spec(), { $asset: id, alt: 'A tree' })
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Decorative image' }))
    expect(seen.value).toEqual({ $asset: id, alt: 'A tree', decorative: true })
    expect(screen.queryByLabelText('Description for this use')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Use default description' })).toBeNull()
    expect(
      screen.getByText(
        'No description is announced for this use. Other uses of this file keep theirs.',
      ),
    ).toBeInTheDocument()
  })

  it('keeps the use when the file is changed', async () => {
    const other = fx.storedAsset({ name: 'other.png' })
    state.assets.push(other)
    const { seen } = renderField(spec(), { $asset: other.id, alt: 'A tree', caption: 'Spring' })
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose an image' })
    await userEvent.click(await within(dialog).findByRole('option', { name: 'dot.png' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose' }))
    expect(seen.value).toEqual({
      $asset: state.assets[0].id,
      alt: 'A tree',
      caption: 'Spring',
    })
  })
})
