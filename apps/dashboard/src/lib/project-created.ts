/**
 * A project that has only just been created arrives in its content screen with
 * this flag in the history entry, so that screen can tell a first visit from
 * any other.
 *
 * History state rather than a search param: it is about this one navigation,
 * not about the address — a reload, a bookmark or a shared link must not
 * claim the project was created a moment ago.
 */
declare module '@tanstack/react-router' {
  interface HistoryState {
    projectCreated?: true
  }
}

/** The state the create form navigates with. */
export const PROJECT_CREATED = { projectCreated: true } as const
