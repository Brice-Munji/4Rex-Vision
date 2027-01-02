import { Skeleton } from "@/components/ui/skeleton";

/**
 * Sprint 1.3 — instant loading feedback for the auth route group
 * (login/register/forgot-password/reset-password/verify-email).
 *
 * Same rationale as `(app)/loading.tsx`: no `loading.tsx` previously
 * existed here, so a slow first-compile of `/login` or `/register` (both
 * measured at several seconds in dev — see Sprint 1.3 report) rendered a
 * blank tab with zero feedback. This mirrors the real `(auth)/layout.tsx`
 * card shape so there's no layout jump once the real form mounts.
 */
export default function AuthLoading() {
  return (
    <div className="flex w-full max-w-md flex-col gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="mt-4 h-11 w-full" />
      <div className="my-2 flex items-center gap-3">
        <Skeleton className="h-px flex-1" />
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-px flex-1" />
      </div>
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}
