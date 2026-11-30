import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { Prisma } from "../../generated/prisma/client";
import { getDatabase } from "../db.server";

const secure = process.env.NODE_ENV === "production";
const cookieName = secure ? "__Host-uniproxy_session" : "uniproxy_session";
const cookieOptions = { httpOnly: true, secure, path: "/", sameSite: "lax" } as const;
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;

type SessionIdentity = { id: string; role: "CUSTOMER" | "ADMIN" };

function digestToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function readTokenHash(token: string | undefined) {
  return token && /^[a-f0-9]{64}$/.test(token) ? digestToken(token) : null;
}

export async function startSession(identify: (database: Prisma.TransactionClient) => Promise<SessionIdentity>) {
  const store = await cookies();
  const oldHash = readTokenHash(store.get(cookieName)?.value);
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + sessionLifetimeMs);

  const user = await getDatabase().$transaction(async (database) => {
    const identity = await identify(database);
    if (oldHash) await database.session.deleteMany({ where: { tokenHash: oldHash } });
    await database.session.create({ data: { tokenHash: digestToken(token), userId: identity.id, expiresAt } });
    return identity;
  });

  store.set(cookieName, token, { ...cookieOptions, expires: expiresAt });
  return user;
}

export async function getCurrentUser() {
  await connection();
  const tokenHash = readTokenHash((await cookies()).get(cookieName)?.value);
  if (!tokenHash) return null;

  try {
    const session = await getDatabase().session.findFirst({
      where: { tokenHash, expiresAt: { gt: new Date() } },
      select: { user: { select: { id: true, email: true, role: true, createdAt: true } } },
    });
    return session?.user ?? null;
  } catch {
    throw new Error("Account information is temporarily unavailable. Try again shortly.");
  }
}

export async function endSession() {
  const store = await cookies();
  const tokenHash = readTokenHash(store.get(cookieName)?.value);
  if (tokenHash) {
    try {
      await getDatabase().session.deleteMany({ where: { tokenHash } });
    } catch {
      throw new Error("Could not log out. Try again shortly.");
    }
  }

  store.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
}
