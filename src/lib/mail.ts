import nodemailer from "nodemailer";

// Sends mail through Gmail's SMTP server. Needs two environment variables:
//   GMAIL_USER          the Gmail address that sends the mail
//   GMAIL_APP_PASSWORD  an app password for that account (not the normal Gmail password)
// The transport is created on first use so `next build` never needs these values.
type Transport = ReturnType<typeof nodemailer.createTransport>;
let transporter: Transport | null = null;

function getTransporter(): Transport {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) {
    throw new Error("GMAIL_USER and GMAIL_APP_PASSWORD must be set to send email.");
  }
  transporter ??= nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });
  return transporter;
}

export async function sendVerificationCode(to: string, name: string, code: string): Promise<void> {
  const text =
    `Hi ${name},\n\n` +
    `Your Tasque verification code is ${code}.\n` +
    `It expires in 10 minutes. If you did not try to create an account, you can ignore this email.`;

  await getTransporter().sendMail({
    from: `"Tasque" <${process.env.GMAIL_USER}>`,
    to,
    subject: `${code} is your Tasque verification code`,
    text,
    html:
      `<p>Hi ${escapeHtml(name)},</p>` +
      `<p>Your Tasque verification code is:</p>` +
      `<p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>` +
      `<p>It expires in 10 minutes. If you did not try to create an account, you can ignore this email.</p>`,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
