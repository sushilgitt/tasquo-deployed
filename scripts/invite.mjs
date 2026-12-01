// Creates, lists and revokes single-use sign-up invite links.
// Run from the project folder (it reads DATABASE_URL from .env.local):
//   npm run invite -- create                  one link anyone can use, once
//   npm run invite -- create someone@x.com    a link only that email can use, once
//   npm run invite -- list                    all invites and whether they were used
//   npm run invite -- revoke <id>             delete an invite so its link stops working
import postgres from "postgres";
import { createHash, randomBytes } from "node:crypto";

const usage = `Usage:
  npm run invite -- create [email]
  npm run invite -- list
  npm run invite -- revoke <id>`;

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Check .env.local.");
  process.exit(1);
}

const appUrl = (process.env.APP_URL ?? "https://tasquo-one.vercel.app").replace(/\/$/, "");
const sql = postgres(url, { prepare: false, max: 1, connect_timeout: 15 });
const [command, argument] = process.argv.slice(2);

try {
  if (command === "create") {
    const email = argument ? argument.trim().toLowerCase() : null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new Error(`"${argument}" is not a valid email address.`);
    }

    // The token is shown once. Only its hash goes into the database.
    const token = randomBytes(24).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");

    const [row] = await sql`
      insert into invites (token_hash, email, expires_at)
      values (${tokenHash}, ${email}, now() + interval '14 days')
      returning id, expires_at`;

    console.log(`Invite created. Id: ${row.id}`);
    console.log(`Expires: ${row.expires_at.toISOString()}`);
    if (email) console.log(`Only ${email} can use this link.`);
    console.log("");
    console.log(`${appUrl}/sign-up?invite=${token}`);
    console.log("");
    console.log("Share this link now. It cannot be shown again. Each link works once.");
  } else if (command === "list") {
    const rows = await sql`
      select i.id, i.email, i.created_at, i.expires_at, i.used_at, u.email as used_by
      from invites i
      left join users u on u.id = i.used_by_id
      order by i.created_at desc
      limit 200`;

    if (rows.length === 0) {
      console.log("No invites yet.");
    }
    const now = Date.now();
    for (const r of rows) {
      const status = r.used_at
        ? `used by ${r.used_by ?? "a deleted account"} on ${r.used_at.toISOString().slice(0, 10)}`
        : r.expires_at.getTime() < now
          ? "expired, not used"
          : `open until ${r.expires_at.toISOString().slice(0, 10)}`;
      console.log(`${r.id}  ${r.email ?? "(any email)"}  ${status}`);
    }
  } else if (command === "revoke") {
    if (!argument) throw new Error("Give the invite id to revoke. Use `npm run invite -- list` to find it.");
    const deleted = await sql`delete from invites where id = ${argument} returning id`;
    console.log(deleted.length ? `Revoked invite ${argument}.` : `No invite with id ${argument}.`);
  } else {
    console.log(usage);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
