import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { invites } from "@/db/schema";

// Sign-up is invite-only. Each invite is a random token that is shown once when it is
// created; the database stores only its SHA-256 hash.

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Returns the invite if the token is unused and not expired, otherwise null. */
export async function findUsableInvite(token: string) {
  if (!token || token.length > 200) return null;

  const [invite] = await db
    .select({ id: invites.id, email: invites.email })
    .from(invites)
    .where(
      and(
        eq(invites.tokenHash, hashInviteToken(token)),
        isNull(invites.usedAt),
        gt(invites.expiresAt, new Date()),
      ),
    )
    .limit(1);

  return invite ?? null;
}

export const INVITE_DAYS = 14;
