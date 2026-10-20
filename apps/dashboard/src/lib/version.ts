/**
 * The release this dashboard was built as, from its own `package.json`.
 *
 * The dashboard and the API ship as one release with one version, so the
 * dashboard's is the instance's — which is what somebody reading the sign-in
 * page of a self-hosted copy wants to know. Injected by Vite's `define` rather
 * than imported from the JSON, so the bundle carries the one string and not the
 * whole manifest.
 */
export const APP_VERSION: string = __APP_VERSION__
