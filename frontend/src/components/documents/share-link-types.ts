/** One row from `GET /documents/:id/share-links`, mirrors the backend's `ShareLinkSummary`.
 *  Deliberately carries NO `token`/`tokenHash`: re-displaying a past link's URL is not merely
 *  refused by the screen, the API response makes it impossible. */
export interface ShareLinkSummary {
  id: string
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  active: boolean
}
