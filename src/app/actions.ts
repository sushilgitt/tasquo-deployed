"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomBytes, randomInt } from "node:crypto";
import { and, eq, gt, isNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  comments,
  emailVerifications,
  invites,
  projectMembers,
  projects,
  sections,
  tasks,
  users,
} from "@/db/schema";
import { hashPassword, requireUser, startSession, endSession, verifyPassword } from "@/lib/auth";
import { sendVerificationCode } from "@/lib/mail";
import { findUsableInvite, hashInviteToken, INVITE_DAYS } from "@/lib/invite";
import { getAdmin } from "@/lib/admin";
import { assertMember, assertOwner, assertTaskMember, getProjectRole } from "@/lib/access";
import { dateSchema, getOptional, getString, nameSchema, uuidSchema } from "@/lib/form";

// Auth forms return an error message for useActionState. Everything else throws
// on bad input (shown as an error page) or redirects back with ?error=... for member actions.

export type AuthState = { error?: string; info?: string };

const CODE_MINUTES = 10; // how long a verification code stays valid
const RESEND_SECONDS = 60; // minimum wait between codes for one email
const MAX_CODE_ATTEMPTS = 5; // wrong guesses allowed before a new code is needed

const signUpSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
  email: z.email("Enter a valid email address").max(254),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

const signInSchema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

function requireUuid(value: string): string {
  return uuidSchema.parse(value);
}

function refreshAll() {
  // Lists and detail pages share data, so refresh the whole app.
  revalidatePath("/", "layout");
}

/** Sends the user back to the project with a message (used for member-management errors). */
function backToProject(projectId: string, message: string): never {
  redirect(`/projects/${projectId}?error=${encodeURIComponent(message)}`);
}

// ---------- Accounts ----------

export async function signUp(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const invite = await findUsableInvite(getString(formData, "invite"));
  if (!invite) {
    return { error: "This invite link is invalid, has expired, or has already been used." };
  }

  const parsed = signUpSchema.safeParse({
    name: getString(formData, "name"),
    email: getString(formData, "email").toLowerCase(),
    password: String(formData.get("password") ?? ""),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const { name, email, password } = parsed.data;
  if (invite.email && invite.email !== email) {
    return { error: "This invite was sent to a different email address." };
  }
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) return { error: "An account with this email already exists. Try signing in." };

  const [pending] = await db
    .select({ lastSentAt: emailVerifications.lastSentAt })
    .from(emailVerifications)
    .where(eq(emailVerifications.email, email))
    .limit(1);
  if (pending && secondsSince(pending.lastSentAt) < RESEND_SECONDS) {
    return { error: "We just sent you a code. Check your inbox, or wait a minute before trying again." };
  }

  // The account is created only after the code is entered on the next page.
  const passwordHash = await hashPassword(password);
  const sent = await issueCode({ email, name, passwordHash, inviteId: invite.id });
  if (!sent.ok) return { error: sent.error };

  redirect(`/verify-email?email=${encodeURIComponent(email)}`);
}

function secondsSince(date: Date): number {
  return (Date.now() - date.getTime()) / 1000;
}

/**
 * Creates a new 6-digit code, emails it, and stores its hash with the pending sign-up.
 * The email goes out first, so a failed send leaves nothing stored.
 */
async function issueCode(pending: {
  email: string;
  name: string;
  passwordHash: string;
  inviteId: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");

  try {
    await sendVerificationCode(pending.email, pending.name, code);
  } catch (err) {
    console.error("Failed to send verification email:", err);
    return { ok: false, error: "We couldn't send the verification email. Please try again in a moment." };
  }

  const now = new Date();
  const values = {
    email: pending.email,
    name: pending.name,
    passwordHash: pending.passwordHash,
    codeHash: await hashPassword(code),
    attempts: 0,
    expiresAt: new Date(now.getTime() + CODE_MINUTES * 60 * 1000),
    lastSentAt: now,
    inviteId: pending.inviteId,
  };
  await db
    .insert(emailVerifications)
    .values(values)
    .onConflictDoUpdate({ target: emailVerifications.email, set: values });

  return { ok: true };
}

export async function verifyEmail(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = getString(formData, "email").toLowerCase();
  const code = getString(formData, "code");
  if (!z.email().safeParse(email).success) return { error: "Start sign-up again." };
  if (!/^\d{6}$/.test(code)) return { error: "Enter the 6-digit code from your email." };

  const [pending] = await db
    .select()
    .from(emailVerifications)
    .where(eq(emailVerifications.email, email))
    .limit(1);
  if (!pending) return { error: "No sign-up is waiting for this email. Create the account again." };
  if (pending.expiresAt.getTime() < Date.now()) {
    return { error: "This code has expired. Request a new one below." };
  }
  if (pending.attempts >= MAX_CODE_ATTEMPTS) {
    return { error: "Too many wrong codes. Request a new one below." };
  }

  if (!(await verifyPassword(code, pending.codeHash))) {
    await db
      .update(emailVerifications)
      .set({ attempts: sql`${emailVerifications.attempts} + 1` })
      .where(eq(emailVerifications.email, email));
    const left = MAX_CODE_ATTEMPTS - pending.attempts - 1;
    return { error: `That code is incorrect. ${left} ${left === 1 ? "attempt" : "attempts"} left.` };
  }

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) {
    await db.delete(emailVerifications).where(eq(emailVerifications.email, email));
    return { error: "An account with this email already exists. Try signing in." };
  }

  // A sign-up started from an invite link. Older pending sign-ups without one are refused.
  if (!pending.inviteId) return { error: "This sign-up is out of date. Use your invite link again." };

  // Create the account and claim the invite in one transaction, so a link can be used only once.
  const userId = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(invites)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(invites.id, pending.inviteId!),
          isNull(invites.usedAt),
          gt(invites.expiresAt, new Date()),
        ),
      )
      .returning({ id: invites.id });
    if (!claimed) return null;

    const [user] = await tx
      .insert(users)
      .values({ name: pending.name, email, passwordHash: pending.passwordHash })
      .returning({ id: users.id });
    await tx.update(invites).set({ usedById: user.id }).where(eq(invites.id, claimed.id));
    await tx.delete(emailVerifications).where(eq(emailVerifications.email, email));
    return user.id;
  });

  if (!userId) {
    await db.delete(emailVerifications).where(eq(emailVerifications.email, email));
    return { error: "This invite has already been used or has expired." };
  }

  await startSession(userId);
  redirect("/dashboard");
}

export async function resendVerificationCode(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = getString(formData, "email").toLowerCase();
  if (!z.email().safeParse(email).success) return { error: "Start sign-up again." };

  const [pending] = await db
    .select()
    .from(emailVerifications)
    .where(eq(emailVerifications.email, email))
    .limit(1);
  if (!pending) return { error: "No sign-up is waiting for this email. Create the account again." };
  if (secondsSince(pending.lastSentAt) < RESEND_SECONDS) {
    return { error: "Please wait a minute before requesting another code." };
  }

  const sent = await issueCode(pending);
  if (!sent.ok) return { error: sent.error };
  return { info: "A new code is on its way to your email." };
}

export async function signIn(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = signInSchema.safeParse({
    email: getString(formData, "email").toLowerCase(),
    password: String(formData.get("password") ?? ""),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, parsed.data.email))
    .limit(1);

  // Same message for unknown email and wrong password, so accounts can't be probed.
  const ok = user && (await verifyPassword(parsed.data.password, user.passwordHash));
  if (!ok) return { error: "Email or password is incorrect." };

  await startSession(user.id);
  redirect("/dashboard");
}

export async function signOut() {
  await endSession();
  redirect("/sign-in");
}

// ---------- Projects ----------

export async function createProject(formData: FormData) {
  const user = await requireUser();
  const name = nameSchema.parse(getString(formData, "name"));
  const description = getOptional(formData, "description");

  const [project] = await db
    .insert(projects)
    .values({ name, description, ownerId: user.id })
    .returning({ id: projects.id });

  await db.insert(projectMembers).values({ projectId: project.id, userId: user.id, role: "owner" });

  // Give every new project the three standard sections.
  await db.insert(sections).values([
    { projectId: project.id, name: "To do", position: 0 },
    { projectId: project.id, name: "In progress", position: 1 },
    { projectId: project.id, name: "Done", position: 2 },
  ]);

  refreshAll();
  redirect(`/projects/${project.id}`);
}

export async function updateProject(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  await assertMember(projectId, user.id);

  const name = nameSchema.parse(getString(formData, "name"));
  const description = getOptional(formData, "description");

  await db
    .update(projects)
    .set({ name, description, updatedAt: new Date() })
    .where(eq(projects.id, projectId));

  refreshAll();
}

export async function deleteProject(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  await assertOwner(projectId, user.id);

  await db.delete(projects).where(eq(projects.id, projectId));
  refreshAll();
  redirect("/dashboard");
}

// ---------- Members ----------

export async function addMember(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  await assertOwner(projectId, user.id);

  const email = getString(formData, "email").toLowerCase();
  if (!z.email().safeParse(email).success) backToProject(projectId, "Enter a valid email address.");

  const [invitee] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (!invitee) backToProject(projectId, "No account exists for that email yet. Ask them to sign up first.");

  await db
    .insert(projectMembers)
    .values({ projectId, userId: invitee.id, role: "member" })
    .onConflictDoNothing();

  refreshAll();
  redirect(`/projects/${projectId}`);
}

export async function removeMember(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  const memberId = requireUuid(getString(formData, "userId"));
  await assertOwner(projectId, user.id);

  if ((await getProjectRole(projectId, memberId)) === "owner") {
    backToProject(projectId, "The owner can't be removed from their own project.");
  }

  // Unassign their tasks in this project before removing them.
  await db
    .update(tasks)
    .set({ assigneeId: null })
    .where(and(eq(tasks.projectId, projectId), eq(tasks.assigneeId, memberId)));
  await db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, memberId)));

  refreshAll();
  redirect(`/projects/${projectId}`);
}

// ---------- Sections ----------

export async function createSection(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  await assertMember(projectId, user.id);

  const name = nameSchema.parse(getString(formData, "name"));
  const [{ maxPos }] = await db
    .select({ maxPos: max(sections.position) })
    .from(sections)
    .where(eq(sections.projectId, projectId));

  await db.insert(sections).values({
    projectId,
    name,
    position: (maxPos ?? -1) + 1,
  });

  refreshAll();
}

export async function deleteSection(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  const id = requireUuid(getString(formData, "sectionId"));
  await assertMember(projectId, user.id);

  // Tasks in the section are kept; their section is cleared (see schema onDelete).
  await db
    .delete(sections)
    .where(and(eq(sections.id, id), eq(sections.projectId, projectId)));
  refreshAll();
}

// ---------- Tasks ----------

export async function createTask(formData: FormData) {
  const user = await requireUser();
  const projectId = requireUuid(getString(formData, "projectId"));
  await assertMember(projectId, user.id);

  const title = nameSchema.parse(getString(formData, "title"));
  const sectionIdRaw = getOptional(formData, "sectionId");
  const parentRaw = getOptional(formData, "parentTaskId");

  let parentTaskId: string | null = null;
  if (parentRaw) {
    // A subtask must belong to the same project as its parent.
    const { projectId: parentProject } = await assertTaskMember(requireUuid(parentRaw), user.id);
    if (parentProject !== projectId) throw new Error("Parent task is in another project.");
    parentTaskId = requireUuid(parentRaw);
  }

  await db.insert(tasks).values({
    projectId,
    title,
    parentTaskId,
    sectionId: sectionIdRaw ? requireUuid(sectionIdRaw) : null,
  });

  refreshAll();
}

export async function toggleTask(formData: FormData) {
  const user = await requireUser();
  const id = requireUuid(getString(formData, "taskId"));
  await assertTaskMember(id, user.id);
  const completed = getString(formData, "completed") === "true";

  await db
    .update(tasks)
    .set({ completed: !completed, updatedAt: new Date() })
    .where(eq(tasks.id, id));

  refreshAll();
}

export async function updateTask(formData: FormData) {
  const user = await requireUser();
  const id = requireUuid(getString(formData, "taskId"));
  const { projectId } = await assertTaskMember(id, user.id);

  const title = nameSchema.parse(getString(formData, "title"));
  const description = getOptional(formData, "description");
  const assigneeRaw = getOptional(formData, "assigneeId");
  const dueRaw = getOptional(formData, "dueDate");
  const sectionRaw = getOptional(formData, "sectionId");

  let assigneeId: string | null = null;
  if (assigneeRaw) {
    // Only project members can be assigned.
    assigneeId = requireUuid(assigneeRaw);
    if (!(await getProjectRole(projectId, assigneeId))) {
      throw new Error("Assignee must be a member of this project.");
    }
  }

  let sectionId: string | null = null;
  if (sectionRaw) {
    sectionId = requireUuid(sectionRaw);
    const [section] = await db
      .select({ id: sections.id })
      .from(sections)
      .where(and(eq(sections.id, sectionId), eq(sections.projectId, projectId)))
      .limit(1);
    if (!section) throw new Error("Section is not in this project.");
  }

  await db
    .update(tasks)
    .set({
      title,
      description,
      assigneeId,
      dueDate: dueRaw ? dateSchema.parse(dueRaw) : null,
      sectionId,
      updatedAt: new Date(),
    })
    .where(eq(tasks.id, id));

  refreshAll();
}

export async function deleteTask(formData: FormData) {
  const user = await requireUser();
  const id = requireUuid(getString(formData, "taskId"));
  const { projectId } = await assertTaskMember(id, user.id);

  await db.delete(tasks).where(eq(tasks.id, id));
  refreshAll();
  redirect(`/projects/${projectId}`);
}

// ---------- Comments ----------

export async function addComment(formData: FormData) {
  const user = await requireUser();
  const taskId = requireUuid(getString(formData, "taskId"));
  await assertTaskMember(taskId, user.id);

  const body = nameSchema.parse(getString(formData, "body"));

  await db.insert(comments).values({ taskId, body, author: user.name, authorId: user.id });
  refreshAll();
}

export async function deleteComment(formData: FormData) {
  const user = await requireUser();
  const id = requireUuid(getString(formData, "commentId"));

  const [comment] = await db
    .select({ taskId: comments.taskId, authorId: comments.authorId })
    .from(comments)
    .where(eq(comments.id, id))
    .limit(1);
  if (!comment) throw new Error("Comment not found.");

  // Authors can delete their own comments; project owners can delete any.
  const { role } = await assertTaskMember(comment.taskId, user.id);
  if (comment.authorId !== user.id && role !== "owner") {
    throw new Error("You can only delete your own comments.");
  }

  await db.delete(comments).where(eq(comments.id, id));
  refreshAll();
}

// ---------- Invites (admin only) ----------

export type InviteState = { error?: string; token?: string; email?: string | null };

export async function createInvite(_prev: InviteState, formData: FormData): Promise<InviteState> {
  if (!(await getAdmin())) return { error: "Only the admin can create invites." };

  const email = getString(formData, "email").toLowerCase();
  if (email && !z.email().safeParse(email).success) {
    return { error: "Enter a valid email address, or leave it blank for an invite anyone can use." };
  }

  // The token is returned once to the admin. Only its hash is stored.
  const token = randomBytes(24).toString("base64url");
  await db.insert(invites).values({
    tokenHash: hashInviteToken(token),
    email: email || null,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
  });

  revalidatePath("/invites");
  return { token, email: email || null };
}

export async function revokeInvite(formData: FormData) {
  if (!(await getAdmin())) return;
  const id = requireUuid(getString(formData, "id"));
  await db.delete(invites).where(eq(invites.id, id));
  revalidatePath("/invites");
}
