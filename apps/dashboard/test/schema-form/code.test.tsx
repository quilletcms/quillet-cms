import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx, hash } from '../msw/fixtures'
import { renderRoute } from '../render'
import { documentId, state } from '../msw/state'
import { CodeField } from '@/components/schema-form/code-field'
import { LANGUAGE_LOADERS } from '@/lib/code-languages'
import { CODE_LANGUAGES, LANGUAGE_NAMES, type CodeLanguage } from '@/lib/schema-form/field-spec'
import type { Extension } from '@codemirror/state'

const SPRING = `/p/${fx.project.slug}/content/landing/spring?locale=en-US`

/** A `page` with one code field in the language under test. */
function pageHasCode(language: CodeLanguage) {
  const id = documentId('_schemas/page', 'en-US')
  state.documents.set(id, {
    ...state.documents.get(id)!,
    content: {
      type: 'object',
      title: 'Page',
      properties: {
        title: { type: 'string' },
        config: { type: 'string', 'x-quillet': { widget: 'code', language } },
      },
      additionalProperties: false,
      'x-quillet': { order: ['title', 'config'] },
    },
  })
}

function documentHolds(content: unknown) {
  const id = documentId('landing/spring', 'en-US')
  const row = state.documents.get(id)!
  state.documents.set(id, fx.documentView({ ...row, content, contentHash: hash(content) }))
}

function stored(): Record<string, unknown> {
  return state.documents.get(documentId('landing/spring', 'en-US'))!.content as Record<
    string,
    unknown
  >
}

/**
 * The loaders, each wrapped so a test can see which one ran — which is the
 * reason the component takes them as a prop rather than reaching for the
 * module registry.
 */
function watched(): { ran: CodeLanguage[]; loaders: typeof LANGUAGE_LOADERS } {
  const ran: CodeLanguage[] = []
  const loaders = { ...LANGUAGE_LOADERS }
  for (const language of CODE_LANGUAGES) {
    const load = LANGUAGE_LOADERS[language]
    loaders[language] =
      load === null
        ? null
        : async () => {
            ran.push(language)
            return load()
          }
  }
  return { ran, loaders }
}

/** The field on its own, which is where the loading can be watched. */
function renderField(language: CodeLanguage, loaders: typeof LANGUAGE_LOADERS) {
  function Harness() {
    const [value, setValue] = useState<unknown>('')
    return (
      <CodeField
        value={value}
        onChange={setValue}
        label="config"
        language={language}
        required={false}
        wiring={{ id: 'config' }}
        loaders={loaders}
      />
    )
  }
  return render(<Harness />)
}

describe('a code field', () => {
  it('edits a code field and writes what was typed', async () => {
    const user = userEvent.setup()
    pageHasCode('json')
    documentHolds({ title: 'Spring sale' })
    await renderRoute(SPRING)

    const editor = await screen.findByRole('textbox', { name: 'config' })
    await user.click(editor)
    await user.paste('{"a":1}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(stored()).toMatchObject({ config: '{"a":1}' }))
  })

  it('says which language it is in', async () => {
    // Python rather than JSON: the editor's own JSON tab is called that too,
    // and a test that could not tell them apart would not be about the field.
    pageHasCode('python')
    documentHolds({ title: 'Spring sale', config: 'x = 1' })
    await renderRoute(SPRING)

    await screen.findByRole('textbox', { name: 'config' })
    expect(screen.getByText('Python')).toBeInTheDocument()
  })

  it('takes the property off the body when the editor is emptied', async () => {
    const user = userEvent.setup()
    pageHasCode('yaml')
    documentHolds({ title: 'Spring sale', config: 'a: 1' })
    await renderRoute(SPRING)

    const editor = await screen.findByRole('textbox', { name: 'config' })
    await user.click(editor)
    await user.keyboard('{End}{Backspace>4/}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'),
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(stored()).not.toHaveProperty('config'))
  })

  it.each(CODE_LANGUAGES.filter((language) => LANGUAGE_LOADERS[language] !== null))(
    'loads the grammar for %s and no other',
    async (language) => {
      const { ran, loaders } = watched()
      renderField(language, loaders)

      await waitFor(() => expect(ran).toEqual([language]))
    },
  )

  it.each(['plain', 'shell'] as const)('loads no grammar for %s', async (language) => {
    const { ran, loaders } = watched()
    renderField(language, loaders)

    await screen.findByRole('textbox', { name: 'config' })
    expect(ran).toEqual([])
  })

  it('names every language it offers', () => {
    // One entry per language and no more, because the field draws this name
    // and a missing one would draw `undefined` under the editor.
    expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual([...CODE_LANGUAGES].sort())
  })

  it('resolves every grammar it names, from a package that exists', async () => {
    // The specifiers are strings inside dynamic imports, so nothing else
    // checks that they name real packages: a typo would be a field that is
    // never highlighted and never complains.
    for (const language of CODE_LANGUAGES) {
      const load = LANGUAGE_LOADERS[language]
      if (load === null) continue
      const extension: Extension = await load()
      expect(extension).toBeDefined()
    }
  })
})
