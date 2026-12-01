import { timingSafeEqual } from "node:crypto";

// Sign-up is invite-only while the app is being tested.
//   SIGNUP_INVITE_TOKEN unset  -> sign-up is closed for everyone.
//   SIGNUP_INVITE_TOKEN set    -> sign-up works only with a link like /sign-up?invite=<token>.
// The server checks the token on every sign-up, not just on the page.

export function isSignupOpen(): boolean {
  return Boolean(process.env.SIGNUP_INVITE_TOKEN);
}

export function isValidInvite(token: string | null | undefined): boolean {
  const expected = process.env.SIGNUP_INVITE_TOKEN;
  if (!expected || !token) return false;

  // Constant-time comparison so the token can't be guessed by timing.
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
