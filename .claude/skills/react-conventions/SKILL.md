---
name: react-conventions
description: React conventions of this repository (React 19 SPA on Vite, react-router, TanStack Query, react-hook-form, zod 4, Tailwind 4, react-i18next). Load it before writing, changing or reviewing any file under frontend/src - components, pages, hooks, forms, data fetching.
---

# React conventions

`CLAUDE.md` wins over this file. Read its "Frontend" and "Conventions" sections first (routing,
`t()` keys, field help, accessibility, Biome): they are not repeated here. Next.js and Server
Components advice does not apply: this is a client-only Vite SPA.

These rules apply to the code you write or touch. Older code breaks some of them; do not copy it, and
do not rewrite it in an unrelated pull request.

Paths below are relative to `frontend/src`.

## Files

**1. No source file over 300 lines; split by responsibility, not by line count.**
One component with its own state, a hook, a zod schema builder, a constant table: each can be a file.
A page's private parts go in its `_components/` folder. Why: CI fails on a new or growing oversized
file (`CLAUDE.md`), and a split by responsibility is what keeps the next change small.
Example: `lib/client-schema.ts` holds the schema used by both the client form and the CSV import.

**2. Never define a component inside another component.**
Why: React sees a new type on every render, remounts it, and its state and focus are lost.

```tsx
// Bad                                   // Good
function List() {                        function Row({ item }: RowProps) { … }
  const Row = () => <li>…</li>           function List() {
  return <Row />                           return <Row item={item} />
}                                        }
```

## Data

**3. New server calls go through TanStack Query: `useApiQuery` / `useApiMutation`, in a hook under
`hooks/queries/`.** Do not use `useGet` / `usePost` / `usePatch` / `useDelete` (`hooks/use-fetch.ts`)
or a bare `authenticatedFetch` in a component for new code. Why: the older helpers have no cache, no
deduplication and no invalidation, and they make every caller rebuild loading and error handling.

```tsx
// Bad: manual loading flag, manual invalidation
const res = await authenticatedFetch(`/api/articles/${id}`, { method: "DELETE" })

// Good: hooks/queries/use-articles.ts
export function useDeleteArticle() {
  return useApiMutation<{ id: string }>("DELETE", ({ id }) => `/api/articles/${id}`, {
    invalidateKeys: [queryKeys.articles.list()],
  })
}
```

**4. Query keys come from `lib/query-keys.ts`, and everything the URL depends on is in the key.**
Why: a hand-written key is missed by invalidation, and a parameter left out of the key serves one
filter's rows for another.

**5. A mutation declares what it makes stale (`invalidateKeys`), in the hook, not at the call site.**
Why: the next screen that reuses the hook gets the refresh for free.

**6. Do not copy query data into `useState`.** Read `data` directly; derive from it during render.
Why: the copy goes stale on the next refetch.

**7. Handle pending, error and empty states separately.** An error must not render as an empty list.
Show the backend's message with `apiErrorMessage(error, t("…"))`, keeping the literal `t("…")` call so
`npm run i18n:check` sees the key.

**8. Independent requests run in parallel.** Call the hooks side by side; use `enabled` only when one
request needs another's result. Why: a chain adds one round trip per link.

## State and effects

**9. Compute derived values during render; no `useState` + `useEffect` pair to mirror props or data.**
Why: it renders twice, once with a stale value.

```tsx
// Bad
const [total, setTotal] = useState(0)
useEffect(() => setTotal(sum(lines)), [lines])
// Good
const total = sum(lines)
```

**10. What a user action causes belongs in the event handler, not in an effect.**
Toasts, requests, navigation after a submit. Why: an effect cannot tell which action happened and
runs again when its dependencies change.

**11. `useEffect` is for synchronising with something outside React** (DOM API, subscription, event
source, a third-party widget), and it returns its cleanup. To reset a component for another record,
give it a `key`; resetting a react-hook-form form when its dialog opens is the accepted exception.

**12. Do not add `useMemo` / `useCallback` / `memo` by default.** Add one when a measured render is
slow, or a stable identity is required by a dependency array or a memoised child. React Compiler is
not enabled here. Why: unneeded memoisation hides the real data flow.

## Forms

**13. A form is react-hook-form plus `zodResolver` and a zod 4 schema.** Messages are translated:
build the schema from `t` (`buildArticleSchema(t)`), and pass messages as `{ error: … }`.

**14. An emptied number input must not become `0`.** No `z.coerce.number()` on a text box: `""`
coerces to `0` and a blank price is saved as free. Convert in `onChange` to `NaN` (required field) or
`null` (clearable field), as `pages/(app)/articles/_components/article-upsert.tsx` does.

**15. To clear a value on the server, send `null`, not `undefined`.** `JSON.stringify` drops
`undefined`, and the API reads an absent field as "keep the current value".

**16. Subscribe to form values with `useWatch` in the smallest component that needs them**, rather
than `form.watch()` at the top of a large form. Why: `watch` re-renders the whole form on each key.

## Composition

**17. Prefer composition to boolean mode props.** When a second boolean appears to switch layouts or
behaviour, write two named components sharing parts, or pass `children`.

```tsx
// Bad:  <DocumentDialog isEdit isQuickCreate hideRecap />
// Good: <QuickCreateDialog><IdentityFields /></QuickCreateDialog>
```

**18. Reuse `components/ui` and the shared components before writing a new primitive**
(`SteppedDialog` for multi-step dialogs, `FormPageDialog`, `EmptyState`, `ConfirmationDialog`).
Why: they carry the accessibility and `data-cy` behaviour the Cypress specs rely on.

**19. New components take `ref` as a normal prop; no `forwardRef`** (React 19).

## Loading

**20. A heavy library used by a secondary surface is loaded with `React.lazy`.** Routes are already
split by generouted; a chart or rich-text editor imported by a common component is not.

**21. Do not add new barrel files** (`index.ts` re-exporting a folder). Import from the source module.
The existing `hooks/queries/index.ts` stays.

## Before asking for review

`npm run lint`, `npm run i18n:check`, `node scripts/file-length-check.mjs` and the tests run in CI;
all must be green. A behaviour change comes with a colocated `*.spec.ts(x)`.
