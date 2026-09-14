import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../render'
import { RenderedPreview } from '@/lib/preview/render'
import type { FieldSpec } from '@/lib/schema-form/field-spec'
import { fx } from '../../msw/fixtures'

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
})
