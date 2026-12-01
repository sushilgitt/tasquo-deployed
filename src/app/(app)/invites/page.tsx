import { redirect } from "next/navigation";
import { connection } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { invites, users } from "@/db/schema";
import { getAdmin } from "@/lib/admin";
import { revokeInvite } from "@/app/actions";
import { InviteForm } from "@/components/invite-form";

// Shows live invite data, so render per request instead of at build time.
export const instant = false;

export default async function InvitesPage() {
  await connection();
  const admin = await getAdmin();
  if (!admin) redirect("/dashboard");

  const rows = await db
    .select({
      id: invites.id,
      email: invites.email,
      createdAt: invites.createdAt,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
      usedByName: users.name,
      usedByEmail: users.email,
    })
    .from(invites)
    .leftJoin(users, eq(users.id, invites.usedById))
    .orderBy(desc(invites.createdAt))
    .limit(200);

  const now = Date.now();
  const day = (d: Date) => d.toISOString().slice(0, 10);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Invites</h1>
        <p className="mt-1 text-sm text-zinc-500">Invite testers to create an account on Tasque.</p>
      </div>

      <InviteForm />

      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
        <div className="border-b border-zinc-200 px-5 py-3">
          <h2 className="text-base font-semibold text-zinc-900">All invites</h2>
        </div>

        {rows.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-500">No invites yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {rows.map((r) => {
              const expired = !r.usedAt && r.expiresAt.getTime() < now;
              const open = !r.usedAt && !expired;
              return (
                <li key={r.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-800">{r.email ?? "Anyone with the link"}</p>
                    <p className="text-xs text-zinc-500">
                      Created {day(r.createdAt)}
                      {r.usedAt
                        ? ` · Used ${day(r.usedAt)} by ${r.usedByName ?? "a deleted account"}${
                            r.usedByEmail ? ` (${r.usedByEmail})` : ""
                          }`
                        : expired
                          ? " · Expired"
                          : ` · Open until ${day(r.expiresAt)}`}
                    </p>
                  </div>
                  <span
                    className={`w-fit rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      r.usedAt
                        ? "bg-zinc-100 text-zinc-600"
                        : expired
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {r.usedAt ? "Used" : expired ? "Expired" : "Open"}
                  </span>
                  {open && (
                    <form action={revokeInvite}>
                      <input type="hidden" name="id" value={r.id} />
                      <button className="text-sm font-medium text-red-600 hover:text-red-800">Revoke</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
