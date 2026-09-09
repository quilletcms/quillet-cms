import { parseConfig } from '../src/config/config.schema'

const valid = {
  PORT: '3000',
  MONGO_URI: 'mongodb://localhost:27017/quillet',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'x'.repeat(32),
  BASE_URL: 'http://localhost:3000',
}

describe('parseConfig', () => {
  it('accepts a complete environment', () => {
    expect(parseConfig(valid).port).toBe(3000)
  })

  it('reports every missing variable at once, not just the first', () => {
    expect(() => parseConfig({ PORT: '3000' })).toThrow(
      /MONGO_URI[\s\S]*REDIS_URL[\s\S]*SESSION_SECRET/,
    )
  })

  it('rejects a session secret that is too short to be safe', () => {
    expect(() => parseConfig({ ...valid, SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/)
  })

  it('accepts a mongodb+srv connection string', () => {
    expect(
      parseConfig({ ...valid, MONGO_URI: 'mongodb+srv://user:pw@cluster.example.net/quillet' })
        .mongoUri,
    ).toBe('mongodb+srv://user:pw@cluster.example.net/quillet')
  })

  it('rejects a mongo uri that is not a uri at all', () => {
    expect(() => parseConfig({ ...valid, MONGO_URI: 'not a uri' })).toThrow(/MONGO_URI/)
  })
})
