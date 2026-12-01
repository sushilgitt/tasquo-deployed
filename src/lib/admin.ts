import { getCurrentUser, type CurrentUser } from "@/lib/auth";

// Admins are listed in the ADMIN_EMAILS environment variable, separated by commas.
export function isAdminEmail(email: string): boolean {
  const admins = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(email.toLowerCase());
}

/** Returns the signed-in admin, or null for everyone else (including signed-out visitors). */
export async function getAdmin(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && isAdminEmail(user.email) ? user : null;
}
