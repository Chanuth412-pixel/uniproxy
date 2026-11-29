"use server";

import { redirect } from "next/navigation";
import { getCheckoutContext } from "../catalog/checkout-context.server";
import { getDatabase } from "../db.server";
import { isNewPassword, isPasswordInput, isUniqueConstraintError, minimumPasswordLength, normalizeEmail } from "./credentials";
import { hashPassword, verifyPassword } from "./password";
import { allowAuthenticationAttempt } from "./rate-limit.server";
import { endSession, startSession } from "./session.server";

type AuthInput = {
  email?: unknown;
  password?: unknown;
  checkoutSearch?: unknown;
};

type AuthResult = { ok: true; href: string } | { ok: false; message: string };

function destination(search: unknown, role: "CUSTOMER" | "ADMIN") {
  if (typeof search === "string" && search.length <= 4096) {
    const query = new URLSearchParams(search);
    const checkout = getCheckoutContext(query);
    if (checkout) return `/checkout-preview?${checkout.query}`;
    if (query.get("next") === "/dashboard") return "/dashboard";
  }
  return role === "ADMIN" ? "/admin" : "/dashboard";
}

export async function authenticate(mode: "login" | "register", input: AuthInput): Promise<AuthResult> {
  if ((mode !== "login" && mode !== "register") || typeof input !== "object" || input === null) {
    return { ok: false, message: "Invalid authentication request." };
  }

  const email = normalizeEmail(input.email);
  const { password } = input;
  if (!email || !isPasswordInput(password)) {
    return { ok: false, message: "Enter a valid email and password." };
  }
  if (mode === "register" && !isNewPassword(password)) {
    return { ok: false, message: `Use at least ${minimumPasswordLength} characters for your password.` };
  }

  try {
    if (!await allowAuthenticationAttempt(mode, email)) {
      return { ok: false, message: "Too many attempts. Try again in 15 minutes." };
    }

    if (mode === "register") {
      const passwordHash = await hashPassword(password);
      const user = await startSession((database) => database.user.create({
        data: { email, passwordHash, role: "CUSTOMER" },
        select: { id: true, role: true },
      }));

      return { ok: true, href: destination(input.checkoutSearch, user.role) };
    }

    const user = await getDatabase().user.findUnique({
      where: { email },
      select: { id: true, role: true, passwordHash: true },
    });
    const verified = await verifyPassword(password, user?.passwordHash);
    if (!user || !verified) return { ok: false, message: "Email or password is incorrect." };

    await startSession(async () => ({ id: user.id, role: user.role }));
    return { ok: true, href: destination(input.checkoutSearch, user.role) };
  } catch (error) {
    if (mode === "register" && isUniqueConstraintError(error)) {
      return { ok: false, message: "Could not create an account with these details. Try signing in." };
    }
    console.error("UniProxy authentication failed.", error instanceof Error ? error.name : "Unknown error");
    return { ok: false, message: "Authentication is temporarily unavailable. Try again shortly." };
  }
}

export async function logout() {
  await endSession();
  redirect("/login");
}
