import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { findUsableInvite } from "@/lib/invite";
import { signUp } from "@/app/actions";
import { AuthForm } from "@/components/auth-form";

export const instant = false;

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string | string[] }>;
}) {
  await connection();
  if (await getCurrentUser()) redirect("/dashboard");

  const { invite } = await searchParams;
  const token = typeof invite === "string" ? invite : "";

  if (!(await findUsableInvite(token))) {
    return (
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-base font-bold text-white">
            T
          </span>
          <span className="text-lg font-semibold tracking-tight">Tasque</span>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Sign-up is closed</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Tasque is invite-only while it is being tested. If you have an invite link, open it to create your
          account.
        </p>

        <p className="mt-6 text-center text-sm text-zinc-500">
          Already have an account?{" "}
          <Link href="/sign-in" className="font-medium text-indigo-600 hover:text-indigo-800">
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  return <AuthForm mode="sign-up" action={signUp} hiddenFields={{ invite: token }} />;
}
