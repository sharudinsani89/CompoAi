import { createSessionToken } from "../../worker/src/auth";
import { hashPassword } from "../../worker/src/password";
import type { Env } from "../../worker/src/types";
import { fakeD1 } from "./fake-d1";
import { fakeR2 } from "./fake-r2";

export const SECRET = "test-secret";

export async function testEnv(): Promise<Partial<Env>> {
  const h = await hashPassword("pw");
  return { USERS: JSON.stringify({ alice: h, bob: h }), SUPERADMINS: "alice", SESSION_SECRET: SECRET, DB: fakeD1(), FILES: fakeR2() };
}

export async function as(user: string, init: RequestInit = {}): Promise<RequestInit> {
  const token = await createSessionToken(SECRET, user);
  return {
    ...init,
    headers: { "content-type": "application/json", cookie: `compoai_session=${token}`, ...init.headers },
  };
}
