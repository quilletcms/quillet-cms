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
    // `projectId` and `envId` are declared `Types.ObjectId` on the schema and
    // land as Mixed, so nothing casts a filter for us: a scope of strings —
    // which is every read on the delivery surface — would match no row at all.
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
