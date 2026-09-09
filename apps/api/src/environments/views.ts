import type { EnvironmentDocument } from './schemas/environment.schema'

/** Everything a client may see of an environment, and nothing else. */
export type EnvironmentView = {
  id: string
  key: string
  name: string
  isDefault: boolean
  createdAt: Date
}

/** Field by field, so no Mongo internal can reach a response by accident. */
export function toEnvironmentView(environment: EnvironmentDocument): EnvironmentView {
  return {
    id: environment._id.toString(),
    key: environment.key,
    name: environment.name,
    isDefault: environment.isDefault,
    createdAt: environment.createdAt,
  }
}
