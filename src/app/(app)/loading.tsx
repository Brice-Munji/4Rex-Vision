import { Skeleton } from "@/components/ui/skeleton";

/**
 * Sprint 1.3 — instant loading feedback for the authenticated app shell.
 *
 * Next.js automatically wraps this route group's layout + page in a
 * Suspense boundary using this file. Previously there was NO `loading.tsx`
 * anywhere in this codebase, so during `(app)/layout.tsx`'s async work
 * (the `getCurrentUser()` DB call) and the route's chunk load, the browser
 * showed nothing at all — a blank tab that, on a slow compile or a flaky
 * chunk fetch, looks indistinguishable from a hang/crash (the reported
 * "ChunkLoadError" perception). This renders immediately (no JS bundle,
 * no data fetching) so users always get instant feedback.
 *
 * Deliberately a lightweight skeleton, not a full-page spinner takeover —
 * it approximates the real dashboard shell's shape (sidebar + top bar +
 * content) so there's no jarring layout replacement once the real content
 * mounts.
 */
export default function AppLoading() {
  return (
    <div className="flex min-h-screen w-full">
      {/* Sidebar placeholder (hidden on mobile, matches DashboardShell's desktop sidebar) */}
      <div className="hidden w-64 shrink-0 border-r border-border bg-card/40 p-4 lg:block">
        <Skeleton className="mb-6 h-8 w-32" />
        <div className="space-y-2">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      </div>

      <div className="flex min-h-screen w-full flex-1 flex-col">
        {/* Top bar placeholder */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-4 sm:px-6">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-9 w-9 rounded-full" />
        </div>

        {/* Content placeholder */}
        <div className="flex-1 space-y-4 p-4 sm:p-6">
          <Skeleton className="h-8 w-56" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </div>
  );
}
