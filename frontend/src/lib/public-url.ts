import { apiUrl } from "@/hooks/use-fetch"

/**
 * The absolute URL of an API path, for a URL that leaves the app (a share link, a webhook pasted into
 * a provider's dashboard). `apiUrl` applies the `VITE_BACKEND_URL` rule; it leaves the path relative
 * when that is empty, i.e. the API is proxied on the frontend's own origin (nginx.conf), hence the
 * page origin.
 */
export function publicUrlFor(path: string): string {
  const url = apiUrl(path)
  return /^https?:/.test(url) ? url : `${window.location.origin}${url}`
}
