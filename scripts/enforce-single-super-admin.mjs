// Establishes and enforces 4RexVision's exclusive-owner Super Admin model.
//
// This script is the ONLY sanctioned way to change who holds SUPER_ADMIN —
// never by hand-editing a row, and never through any in-app UI (there
// deliberately isn't one; see src/app/super-admin/settings/page.tsx's own
// "Notes" card). It is safe to re-run at any time (idempotent):
//
//   1. Resolves the designated owner by a CASE-INSENSITIVE email lookup.
//      - If the account exists, it is promoted to SUPER_ADMIN (no-op if
//        already so).
//      - If it does NOT exist, nothing is created here — the owner must
//        sign up (or sign in with Google) through the app's normal, secure
//        registration/authentication flow first, using credentials only
//        they know. This script never invents, hardcodes, or sets a
//        password; it only ever touches the `role` column.
//   2. Audits every OTHER user whose DB `role` is SUPER_ADMIN and demotes
//      them to USER, so the designated owner is the only account that can
//      ever hold the role at the database level.
//
// Authorization note: as of src/lib/admin/roles.ts's resolveRole(), the DB
// `role` column alone was never sufficient to grant SUPER_ADMIN privileges
// in the first place — only an email present in SUPER_ADMIN_EMAILS is. This
// script additionally keeps the DB column itself in sync (for bookkeeping /
// the Owner Command Center's "Super admins (DB)" display), closing the gap
// end-to-end rather than relying on the runtime check alone.
//
// Usage:
//   SUPER_ADMIN_EMAILS="owner@example.com" node scripts/enforce-single-super-admin.mjs
//
// The designated email is read from SUPER_ADMIN_EMAILS (same env var the
// app itself trusts — src/lib/admin/roles.ts). Only the FIRST address in
// that comma-separated list is treated as the one true owner; any
// additional addresses are intentionally ignored by this script (the
// allowlist format supports multiple addresses, but this project's policy
// is exactly one super admin).
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function designatedEmail() {
  const raw = (process.env.SUPER_ADMIN_EMAILS ?? "").split(",")[0]?.trim().toLowerCase();
  return raw || null;
}

async function main() {
  const email = designatedEmail();
  if (!email) {
    console.error(
      "SUPER_ADMIN_EMAILS is not set (or empty). Set it to the designated owner's email " +
        "before running this script, e.g.:\n" +
        '  SUPER_ADMIN_EMAILS="owner@example.com" node scripts/enforce-single-super-admin.mjs'
    );
    process.exitCode = 1;
    return;
  }

  console.log(`Designated Super Admin: ${email}`);

  // Case-insensitive lookup. Emails are stored lowercase throughout this
  // app (registerSchema/loginSchema both normalize with .toLowerCase()), but
  // this script never assumes that invariant — it looks up explicitly by
  // lowercased email rather than trusting storage convention alone.
  const owner = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
  });

  if (!owner) {
    console.log(
      `No account found for ${email}. This script never creates an account or sets a ` +
        "password — sign up (or sign in with Google) through the app's normal " +
        "authentication flow first, then re-run this script to promote that account."
    );
  } else if (owner.role === "SUPER_ADMIN") {
    console.log(`✓ ${owner.email} (${owner.id}) is already SUPER_ADMIN. No change needed.`);
  } else {
    await prisma.user.update({
      where: { id: owner.id },
      data: { role: "SUPER_ADMIN" },
    });
    console.log(`✓ Promoted ${owner.email} (${owner.id}) to SUPER_ADMIN.`);
  }

  // Audit: find every OTHER account currently flagged SUPER_ADMIN in the DB
  // and demote it. Filters case-insensitively in JS (rather than a Prisma
  // `not: { mode: "insensitive" }` filter, which Prisma's query engine does
  // not support inside a `not` block) so this is correct regardless of the
  // stored casing.
  const allAdmins = await prisma.user.findMany({ where: { role: "SUPER_ADMIN" } });
  const rogueAdmins = allAdmins.filter((u) => u.email.toLowerCase() !== email);

  if (rogueAdmins.length === 0) {
    console.log("✓ No unauthorized SUPER_ADMIN accounts found.");
  } else {
    console.log(`Found ${rogueAdmins.length} unauthorized SUPER_ADMIN account(s) — demoting:`);
    const refreshedOwner = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
    });
    for (const rogue of rogueAdmins) {
      await prisma.user.update({
        where: { id: rogue.id },
        data: { role: "USER" },
      });
      console.log(`  ✓ Demoted ${rogue.email} (${rogue.id}) to USER.`);

      // Best-effort audit trail. AdminAction.actorId is a required FK, so
      // this is only recorded once the owner's own row exists; otherwise
      // the demotion still happens (security first) but isn't logged.
      if (refreshedOwner) {
        try {
          await prisma.adminAction.create({
            data: {
              actorId: refreshedOwner.id,
              targetId: rogue.id,
              type: "CHANGE_SETTINGS",
              details: `Removed unauthorized SUPER_ADMIN privilege from ${rogue.email} (single-owner enforcement).`,
            },
          });
        } catch {
          // Auditing must never block the enforcement itself.
        }
      }
    }
  }

  console.log("\nDone.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
