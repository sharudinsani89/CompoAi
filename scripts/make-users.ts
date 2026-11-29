// Turns "username,password" lines into the USERS secret (passwords are hashed).
// Usage:  npm run make-users -- users.csv      (or pipe lines on stdin)
// Also prints a fresh random SESSION_SECRET.
import { readFileSync } from "node:fs";
import { hashPassword } from "../worker/src/password.ts";

const input = readFileSync(process.argv[2] ?? 0, "utf8");
const users: Record<string, string> = {};
for (const [i, raw] of input.split(/\r?\n/).entries()) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const comma = line.indexOf(",");
  const username = line.slice(0, comma).trim().toLowerCase();
  const password = line.slice(comma + 1);
  if (comma < 1 || !password) throw new Error(`Line ${i + 1}: expected "username,password"`);
  if (!/^[a-z0-9._-]{2,40}$/.test(username)) throw new Error(`Line ${i + 1}: invalid username "${username}"`);
  if (users[username]) throw new Error(`Line ${i + 1}: duplicate username "${username}"`);
  users[username] = await hashPassword(password);
}
if (!Object.keys(users).length) throw new Error("No users found");

const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
console.log("USERS =");
console.log(JSON.stringify(users));
console.log("\nSESSION_SECRET =");
console.log(secret);
console.error(`\n${Object.keys(users).length} user(s): ${Object.keys(users).join(", ")}`);
