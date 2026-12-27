import type { Role } from "@prisma/client";

/**
 * The ONLY email(s) ever permitted to hold SUPER_ADMIN. This is a trusted,
 * server-side configuration value (an environment variable, never supplied
 * by a client request, registration form, or profile update) — the single
 * source of authority for 4RexVision's exclusive-owner model. Edge-safe (no
 * Prisma): safe to import from middleware and the auth config.
 *
 * To change the designated owner, update this environment variable and
 * re-run `scripts/enforce-single-super-admin.mjs` — never by editing a
 * user's DB `role` column directly (see `resolveRole` below for why that
 * alone is deliberately NOT sufficient).
 */
export const SUPER_ADMIN_EMAILS: string[] = (process.env.SUPER_ADMIN_EMAILS ?? "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return SUPER_ADMIN_EMAILS.includes(email.toLowerCase());
}

/**
 * Resolve the effective role for a user.
 *
 * SINGLE-SUPER-ADMIN ENFORCEMENT: SUPER_ADMIN is granted if, and only if,
 * the user's email is in `SUPER_ADMIN_EMAILS` — the trusted server-side
 * allowlist above. The stored DB `role` column is deliberately NEVER
 * sufficient on its own to grant SUPER_ADMIN here. This closes the loophole
 * where any other account — via a stray migration, a manual DB edit, a
 * restored backup, or a future bug — could have `role = SUPER_ADMIN`
 * written to its row and still be treated as an admin: that row is now
 * inert unless its email also matches the allowlist. `scripts/enforce-
 * single-super-admin.mjs` keeps the DB column in sync with this allowlist
 * (for bookkeeping/display — e.g. the Owner Command Center's Settings page)
 * but the column itself is never the authority.
 *
 * The `role` parameter is intentionally unused for the grant decision; kept
 * in the signature so every call site still passes it (future-proofing if
 * a secondary DB-confirmation signal is ever reintroduced deliberately).
 */
export function resolveRole(role: Role | null | undefined, email?: string | null): Role {
  void role;
  if (isSuperAdminEmail(email)) return "SUPER_ADMIN";
  return "USER";
}

export function isSuperAdmin(
  user: { role?: Role | null; email?: string | null } | null | undefined
): boolean {
  if (!user) return false;
  return resolveRole(user.role, user.email) === "SUPER_ADMIN";
}
