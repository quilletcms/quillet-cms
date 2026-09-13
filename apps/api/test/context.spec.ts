import { Types } from 'mongoose'
import { documentFilterIn } from '../src/documents/context'

/** A scope as delivery builds one: ids as text, for the cache keys. */
const SCOPE = {
  projectId: '6aa5b2f7881b5683beff088a',
  envId: '6aa5b2f7881b5683beff088c',
  defaultLocale: 'en-US',
}

describe('documentFilterIn', () => {
  it('compares the ids as ids, whichever form the scope carries them in', () => {
    // A scope carries either form (`IdLike`), and every read on the delivery
    // surface carries text, because the ids double as cache keys. The filter
    // names an `ObjectId` so it says which one it compares — and so it no
    // longer depends on the id paths being declared as a castable type, which
    // is what they were missing when a delivery schema read matched no row.
    // `object-id-paths.spec.ts` is what holds that end up.
    const filter = documentFilterIn(SCOPE, '_schemas/product', 'en-US')
    expect(filter.projectId).toBeInstanceOf(Types.ObjectId)
    expect(filter.envId).toBeInstanceOf(Types.ObjectId)
    expect(String(filter.projectId)).toBe(SCOPE.projectId)
    expect(String(filter.envId)).toBe(SCOPE.envId)
  })

  it('passes an id that already is one straight through', () => {
    const projectId = new Types.ObjectId(SCOPE.projectId)
    const envId = new Types.ObjectId(SCOPE.envId)
    const filter = documentFilterIn({ ...SCOPE, projectId, envId }, 'shop/chair', 'de-DE')
    expect(String(filter.projectId)).toBe(SCOPE.projectId)
    expect(String(filter.envId)).toBe(SCOPE.envId)
    expect(filter).toEqual({
      projectId,
      envId,
      key: 'shop/chair',
      locale: 'de-DE',
      deletedAt: null,
    })
  })
})
