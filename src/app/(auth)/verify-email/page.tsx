import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { VerifyForm } from "@/components/verify-form";

export const instant = false;

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string | string[] }>;
}) {
  await connection();
  if (await getCurrentUser()) redirect("/dashboard");

  const { email } = await searchParams;
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!address) redirect("/sign-up");

  return <VerifyForm email={address} />;
}
