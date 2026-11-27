import type { INestApplication } from '@nestjs/common'
import { getConnectionToken } from '@nestjs/mongoose'
import type { Connection } from 'mongoose'

/**
 * How many Mongo operations the app's connection issues while `run` is pending.
 *
 * Counted through the connection's `debug` hook, which Mongoose calls once per
 * collection operation, so a `find`, a `findOne` and an `aggregate` are one each
 * however many documents they return. That is the unit a "fixed number of
 * queries" claim is about: a batch read that answers fifty keys from the same
 * operations as two is bounded, and one that answers them from fifty `findOne`s
 * is not, whatever either costs on the wire.
 *
 * The hook is the connection's, not the global `mongoose.set('debug')`: the app
 * owns its connection, and a suite in another worker shares nothing with it.
 * Put back to whatever it was before in a `finally`, so a failing `run` cannot
 * leave every later test in the file counting its queries, and a suite that
 * turned query logging on keeps it on rather than losing it to the count.
 */
export async function countQueries(
  app: INestApplication,
  run: () => Promise<unknown>,
): Promise<number> {
  const connection = app.get<Connection>(getConnectionToken())
  const before: unknown = connection.get('debug')
  let count = 0
  connection.set('debug', () => {
    count += 1
  })
  try {
    await run()
  } finally {
    connection.set('debug', before)
  }
  return count
}
