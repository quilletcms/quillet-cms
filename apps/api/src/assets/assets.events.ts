/** Raised after a `PATCH` of name/alt/visibility and after a delete (§6.4). */
export const ASSET_CHANGED = 'asset.changed'
export type AssetChangedEvent = { projectId: string; assetId: string }
