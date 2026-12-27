import { useApiMutation } from "@/hooks/use-api-query"

export interface UpdateWebhookInput {
  url: string
  type: string
  events: string[]
}

// Nothing to invalidate: the webhook list is not a TanStack query yet, the caller refetches it.
export function useUpdateWebhook(id: string) {
  return useApiMutation<UpdateWebhookInput>("PATCH", `/api/webhooks/${id}`)
}
