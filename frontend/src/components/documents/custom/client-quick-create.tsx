import { useQueryClient } from "@tanstack/react-query"

import {
  registerReferenceCreateComponent,
  type ReferenceCreateComponentProps,
} from "@/components/documents/reference-create-registry"
import { queryKeys } from "@/lib/query-keys"
import { ClientUpsert } from "@/pages/(app)/clients/_components/client-upsert"
import type { Client } from "@/types"

/**
 * Wires the "client" reference entity to the client form (client-upsert.tsx) in its quick mode
 * (name and country only, the full wizard one click away), reused and not re-implemented:
 * `ClientUpsert` saves through the identical mutation as on the standalone /clients screen, then calls
 * its optional `onCreate` with the new client (/clients does not pass one; this picker does, to hand
 * the new id back).
 *
 * Also invalidates the reference-search cache (`["document-references", "client", ...]`) — a
 * SEPARATE react-query namespace from `queryKeys.clients.listsAll()`, which is all `ClientUpsert`'s
 * own `onSubmit` already invalidates (the /clients LIST screen's own query). Without this, a client
 * created from a document's picker resolves fine the first time (a fresh query key the create just
 * populated), but a re-opened picker searching the same term again would still answer from its own
 * stale "no such client yet" cache.
 */
function ClientQuickCreate({ open, onOpenChange, onCreated }: ReferenceCreateComponentProps) {
  const queryClient = useQueryClient()
  return (
    <ClientUpsert
      quick
      open={open}
      onOpenChange={onOpenChange}
      onCreate={(client: Client) => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.documentReferences.entity("client") })
        onCreated(client.id)
      }}
    />
  )
}

registerReferenceCreateComponent("client", ClientQuickCreate)

export { ClientQuickCreate }
