"use client";

import Link from "next/link";
import { useActionState } from "react";
import { resendVerificationCode, verifyEmail, type AuthState } from "@/app/actions";

const inputClass =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-center text-lg tracking-[0.4em] outline-none transition placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10";

export function VerifyForm({ email }: { email: string }) {
  const [state, formAction, pending] = useActionState<AuthState, FormData>(verifyEmail, {});
  const [resendState, resendAction, resending] = useActionState<AuthState, FormData>(
    resendVerificationCode,
    {},
  );

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-base font-bold text-white">
          T
        </span>
        <span className="text-lg font-semibold tracking-tight">Tasque</span>
      </div>

      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Check your email</h1>
      <p className="mt-1 text-sm text-zinc-500">
        We sent a 6-digit code to <span className="font-medium text-zinc-700">{email}</span>. It expires in 10
        minutes.
      </p>

      <form action={formAction} className="mt-6 space-y-4">
        <input type="hidden" name="email" value={email} />

        <label className="grid gap-1.5">
          <span className="text-sm font-medium text-zinc-700">Verification code</span>
          <input
            name="code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            autoComplete="one-time-code"
            placeholder="000000"
            className={inputClass}
          />
        </label>

        {state.error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {state.error}
          </p>
        )}

        <button
          disabled={pending}
          className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
        >
          {pending ? "Verifying…" : "Verify and create account"}
        </button>
      </form>

      <form action={resendAction} className="mt-4 text-center">
        <input type="hidden" name="email" value={email} />
        {resendState.error && (
          <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {resendState.error}
          </p>
        )}
        {resendState.info && (
          <p role="status" className="mb-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            {resendState.info}
          </p>
        )}
        <button
          disabled={resending}
          className="text-sm font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-60"
        >
          {resending ? "Sending…" : "Didn't get it? Send a new code"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-zinc-500">
        Wrong email?{" "}
        <Link href="/sign-up" className="font-medium text-indigo-600 hover:text-indigo-800">
          Start over
        </Link>
      </p>
    </div>
  );
}
