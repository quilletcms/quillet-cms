import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'

/**
 * The violet is spent on the one action per screen that moves work forward
 * (spec §4), so it is the default `Button` and the checked `Checkbox` that
 * carry `--action` — not `--primary`, which still colours links, diffs and
 * progress bars — and a secondary control like `outline` stays neutral.
 */
describe('the action colour', () => {
  it('fills the default button with the action colour, not primary', () => {
    render(<Button>Publish</Button>)
    const button = screen.getByRole('button', { name: 'Publish' })
    expect(button).toHaveClass('bg-action', 'text-action-foreground', 'hover:bg-action-hover')
    expect(button).not.toHaveClass('bg-primary')
  })

  it('fills a checked checkbox with the action colour', () => {
    render(<Checkbox aria-label="Searchable" defaultChecked />)
    const box = screen.getByRole('checkbox', { name: 'Searchable' })
    expect(box).toHaveAttribute('data-state', 'checked')
    expect(box).toHaveClass('data-[state=checked]:bg-action')
  })

  it('leaves an outline button neutral', () => {
    render(<Button variant="outline">Save</Button>)
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveClass('bg-action')
  })
})
