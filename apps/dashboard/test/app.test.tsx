import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithProviders } from './render'
import { cn } from '@/lib/utils'

describe('scaffold', () => {
  it('renders a heading through the providers', () => {
    renderWithProviders(<h1>Quillet</h1>)
    expect(screen.getByRole('heading', { name: 'Quillet' })).toBeInTheDocument()
  })

  it('merges tailwind classes with the last one winning', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4')
  })
})
