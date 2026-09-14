import { isObject } from '../json-schema-problems'
import type { FieldSpec } from '../schema-form/field-spec'
import { rolesIn } from './roles'

/**
 * Where a search result stops showing a title, and a description.
 *
 * Google's current behaviour rather than a fact about the content, which is why
 * these warn and never refuse (design §6). The schema's own `maxLength` is the
 * only hard limit there is; a counter that blocked a save would be this product
 * asserting something it does not know.
 */
export const SEO_TITLE_LIMIT = 60
export const SEO_DESCRIPTION_LIMIT = 155

/** The five conventional fields, as the cards read them. */
export type Seo = {
  title: string | null
  description: string | null
  /** An asset id, or `null`. */
  ogImage: string | null
  canonical: string | null
  noIndex: boolean
}

/** A string at `name`, or `null` for absent, empty or the wrong type. */
function text(body: Record<string, unknown>, name: string): string | null {
  const value = body[name]
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The SEO group's contents, or `null` for a component that declares none.
 *
 * Found by the role rather than by the property name, so a project that calls
 * its group `meta` gets the cards too — the role is what the schema says it
 * means, and the name is what somebody happened to type.
 *
 * Every field is optional. §3.4 makes SEO schema rather than columns, so the
 * cards have to draw with any subset of the five present and say nothing about
 * the rest.
 */
export function readSeo(fields: FieldSpec[], body: Record<string, unknown>): Seo | null {
  const group = rolesIn(fields).find(({ role }) => role === 'seo')
  if (group === undefined) return null
  const inner = body[group.field.name]
  const held = isObject(inner) ? inner : {}
  const image = held.ogImage
  return {
    title: text(held, 'title'),
    description: text(held, 'description'),
    ogImage: isObject(image) && typeof image.$asset === 'string' ? image.$asset : null,
    canonical: text(held, 'canonical'),
    noIndex: held.noIndex === true,
  }
}
