import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../render'
import { RenderedPreview } from '@/lib/preview/render'
import type { FieldSpec } from '@/lib/schema-form/field-spec'
import { fx } from '../../msw/fixtures'
import { state } from '../../msw/state'

function field(over: Partial<FieldSpec> & Pick<FieldSpec, 'kind' | 'name'>): FieldSpec {
  return { label: over.name, required: false, translatable: true, ...over } as FieldSpec
}

function draw(fields: FieldSpec[], body: Record<string, unknown>) {
  return renderWithProviders(
    <RenderedPreview fields={fields} body={body} mode="content" slug={fx.project.slug} />,
  )
}

describe('RenderedPreview', () => {
  it('draws the first plain string as a heading', () => {
    draw([field({ kind: 'string', name: 'headline' })], { headline: 'Ship it' })
    expect(screen.getByRole('heading', { name: 'Ship it' })).toBeInTheDocument()
  })

  it('draws exactly one heading for several plain strings, not one per field', () => {
    // C2: the live pane used to draw one `RenderedPreview` per top-level
    // field, which reset `rolesIn`'s "the first plain string is the heading"
    // rule at every field instead of over the whole sibling list — three
    // plain strings in a row drew three `h1`s. A document with six `h1`s is
    // one no screen reader can outline (`Field`'s own `roleText` comment).
    draw(
      [
        field({ kind: 'string', name: 'one' }),
        field({ kind: 'string', name: 'two' }),
        field({ kind: 'string', name: 'three' }),
      ],
      { one: 'One', two: 'Two', three: 'Three' },
    )
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('One')
    expect(screen.getByText('Two')).toBeInTheDocument()
    expect(screen.getByText('Three')).toBeInTheDocument()
  })

  it('shows a template as written, placeholders and all', () => {
    draw(
      [
        field({ kind: 'string', name: 'headline' }),
        field({ kind: 'template', name: 'greeting', placeholders: ['name'] } as never),
      ],
      { headline: 'Ship it', greeting: 'Welcome back, {{ name }}' },
    )
    expect(screen.getByText('Welcome back, {{ name }}')).toBeInTheDocument()
  })

  it('shows a plural by its other form', () => {
    draw([field({ kind: 'plural', name: 'items', placeholders: ['count'] } as never)], {
      items: { one: '{{ count }} item', other: '{{ count }} items' },
    })
    expect(screen.getByText('{{ count }} items')).toBeInTheDocument()
    expect(screen.queryByText('{{ count }} item')).toBeNull()
  })

  it('draws nothing at all for a group carrying the SEO role', () => {
    // I2: the group is drawn once, as `SeoCards`, by whoever hosts the
    // preview — never a second time as ordinary body content.
    draw(
      [
        field({
          kind: 'group',
          name: 'seo',
          role: 'seo',
          fields: [field({ kind: 'string', name: 'title' })] as never,
        }),
      ],
      { seo: { title: 'About us' } },
    )
    expect(screen.queryByText('About us')).toBeNull()
  })

  it('keys two block lists on the same component apart', () => {
    // I4: `simple-schema.ts` permits any number of `blocks` fields at the
    // root, so a bare index cannot be what tells two lists' block 0 apart.
    draw(
      [
        field({
          kind: 'blocks',
          name: 'top',
          blocks: [{ component: 'hero', label: 'Hero', fields: [] }],
        }),
        field({
          kind: 'blocks',
          name: 'bottom',
          blocks: [{ component: 'hero', label: 'Hero', fields: [] }],
        }),
      ],
      {
        top: [{ _component: 'hero' }],
        bottom: [{ _component: 'hero' }],
      },
    )
    expect(document.querySelector('[data-block="top:0"]')).not.toBeNull()
    expect(document.querySelector('[data-block="bottom:0"]')).not.toBeNull()
  })

  it('draws a link as a link', () => {
    draw([field({ kind: 'link', name: 'cta' })], {
      cta: { label: 'Buy now', href: 'https://example.com' },
    })
    expect(screen.getByRole('link', { name: 'Buy now' })).toHaveAttribute(
      'href',
      'https://example.com',
    )
  })

  it('marks a field the body has no value for', () => {
    // Design §5.3: a hero with no headline must look wrong, not look tight.
    draw([field({ kind: 'string', name: 'headline', label: 'Headline' })], {})
    expect(screen.getByText('Headline')).toBeInTheDocument()
    expect(screen.getByTestId('preview-empty-headline')).toBeInTheDocument()
  })

  it('draws nothing at all for a hidden field', () => {
    draw([field({ kind: 'string', name: 'internal', label: 'Internal', role: 'hidden' })], {
      internal: 'secret',
    })
    expect(screen.queryByText('secret')).toBeNull()
    expect(screen.queryByTestId('preview-empty-internal')).toBeNull()
  })

  it('goes into a group', () => {
    draw(
      [
        field({
          kind: 'group',
          name: 'seo',
          fields: [field({ kind: 'string', name: 'title' })] as never,
        }),
      ],
      { seo: { title: 'About us' } },
    )
    expect(screen.getByText('About us')).toBeInTheDocument()
  })

  it('draws each block of a list as its own component', () => {
    draw(
      [
        field({
          kind: 'blocks',
          name: 'blocks',
          blocks: [
            {
              component: 'hero',
              label: 'Hero',
              fields: [field({ kind: 'string', name: 'headline' })],
            },
            {
              component: 'cta',
              label: 'CTA',
              fields: [field({ kind: 'string', name: 'label' })],
            },
          ],
        }),
      ],
      {
        blocks: [
          { _component: 'hero', headline: 'First' },
          { _component: 'cta', label: 'Second' },
        ],
      },
    )
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.getByText('Second')).toBeInTheDocument()
  })

  it('says so for a block whose component the list no longer allows', () => {
    draw([field({ kind: 'blocks', name: 'blocks', blocks: [] })], {
      blocks: [{ _component: 'ghost' }],
    })
    expect(screen.getByText(/ghost/)).toBeInTheDocument()
  })

  it('draws a generated box for an asset in placeholder mode', () => {
    renderWithProviders(
      <RenderedPreview
        fields={[field({ kind: 'asset', name: 'art', media: 'image' })]}
        body={{}}
        mode="placeholder"
        slug={fx.project.slug}
      />,
    )
    // No request is made and nothing is broken: design §5.5.
    expect(screen.getByTestId('preview-placeholder-art')).toBeInTheDocument()
  })

  it('draws rich text through the allow-list', () => {
    draw([field({ kind: 'richtext', name: 'prose' })], {
      prose: '<p>Kept</p><script>window.__pwned = true</script>',
    })
    expect(screen.getByText('Kept')).toBeInTheDocument()
    expect(document.querySelector('script')).toBeNull()
  })

  it('draws a `true` boolean as a pill and a `false` one as nothing', () => {
    // I1: `valueAt` folds only `null` and `''`, so `false` reaches the
    // renderer as a real value — it must not draw the same pill `true` does.
    const on = draw([field({ kind: 'boolean', name: 'noIndex', label: 'No index' })], {
      noIndex: true,
    })
    expect(on.getByText('No index')).toBeInTheDocument()
    on.unmount()

    const off = draw([field({ kind: 'boolean', name: 'noIndex', label: 'No index' })], {
      noIndex: false,
    })
    expect(off.queryByText('No index')).toBeNull()
  })

  it('draws a video asset as a poster block, never an `<img>`', async () => {
    const asset = fx.storedAsset({ mime: 'video/mp4', name: 'clip.mp4' })
    state.assets.push(asset)
    const { container } = draw([field({ kind: 'asset', name: 'clip', media: 'video' })], {
      clip: { $asset: asset.id },
    })
    await waitFor(() => expect(container.querySelector('.qp-media-video')).not.toBeNull())
    expect(container.querySelector('img')).toBeNull()
  })

  describe('what a use says about the file', () => {
    const art = () => field({ kind: 'asset', name: 'art', label: 'Art', media: 'image' })

    it('uses the description this use chose over the file’s default', async () => {
      state.assets[0].alt = 'A dot'
      draw([art()], { art: { $asset: state.assets[0].id, alt: 'A tree' } })
      expect(await screen.findByRole('img', { name: 'A tree' })).toBeInTheDocument()
    })

    it('inherits the file’s default when the use says nothing', async () => {
      state.assets[0].alt = 'A dot'
      draw([art()], { art: { $asset: state.assets[0].id } })
      expect(await screen.findByRole('img', { name: 'A dot' })).toBeInTheDocument()
    })

    it('still falls back to the field label for a file nobody has described', async () => {
      state.assets[0].alt = null
      draw([art()], { art: { $asset: state.assets[0].id } })
      expect(await screen.findByRole('img', { name: 'Art' })).toBeInTheDocument()
    })

    it('keeps an explicit empty description empty', async () => {
      state.assets[0].alt = 'A dot'
      const { container } = draw([art()], { art: { $asset: state.assets[0].id, alt: '' } })
      await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
      expect(container.querySelector('img')).toHaveAttribute('alt', '')
    })

    it('renders a decorative image with an empty alt and no label fallback', async () => {
      state.assets[0].alt = 'A dot'
      const { container } = draw([art()], {
        art: { $asset: state.assets[0].id, alt: 'A tree', decorative: true },
      })
      await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
      expect(container.querySelector('img')).toHaveAttribute('alt', '')
    })

    it('hides a decorative video poster rather than naming it nothing', async () => {
      const asset = fx.storedAsset({ mime: 'video/mp4', name: 'clip.mp4' })
      state.assets.push(asset)
      const { container } = draw(
        [field({ kind: 'asset', name: 'clip', label: 'Clip', media: 'video' })],
        { clip: { $asset: asset.id, decorative: true } },
      )
      await waitFor(() => expect(container.querySelector('.qp-media-video')).not.toBeNull())
      const block = container.querySelector('.qp-media-video')!
      // An image role with an empty name is a promise to a screen reader that
      // nothing keeps; a decorative use is hidden, as `<img alt="">` is.
      expect(block).toHaveAttribute('aria-hidden', 'true')
      expect(block).not.toHaveAttribute('role')
    })

    it('shows the caption under the image', async () => {
      const { container } = draw([art()], {
        art: { $asset: state.assets[0].id, caption: 'Spring' },
      })
      expect(await screen.findByText('Spring')).toBeInTheDocument()
      expect(container.querySelector('figure > figcaption')).toHaveTextContent('Spring')
    })
  })

  it('previews a Markdown body sanitised, so a `javascript:` link is not one', () => {
    // The same pipeline the editor's own preview runs (`markdown-editor.tsx`)
    // and the same one the SDK's `renderMarkdown` runs: a link the site will
    // strip must not be a working link on the one screen whose job is to say
    // what the reader will see.
    const { container } = draw([field({ kind: 'string', name: 'body', widget: 'markdown' })], {
      body: '[click](javascript:alert(1))',
    })
    expect(screen.getByText('click').closest('a')).not.toHaveAttribute('href')
    expect(container.querySelector('.qp-prose')).not.toBeNull()
  })

  it('draws a Markdown picture named by path from the API origin', () => {
    // The same resolution the editor's own preview does (`asset-path.ts`): the
    // body is origin-less on purpose, and the pane has to say where the path
    // leads rather than let the browser guess from its own document.
    const path = '/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa'
    draw([field({ kind: 'string', name: 'body', widget: 'markdown' })], {
      body: `![A hero](${path})`,
    })
    expect(screen.getByRole('img', { name: 'A hero' })).toHaveAttribute(
      'src',
      `${window.location.origin}${path}`,
    )
  })

  it('draws a file asset as a chip named for the field, never an `<img>`', async () => {
    const asset = fx.storedAsset({ mime: 'application/zip', name: 'archive.zip' })
    state.assets.push(asset)
    const { container } = draw(
      [field({ kind: 'asset', name: 'download', label: 'Download', media: 'file' })],
      { download: { $asset: asset.id } },
    )
    await waitFor(() => expect(screen.getByText('Download')).toBeInTheDocument())
    expect(container.querySelector('.qp-file-chip')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })
})
