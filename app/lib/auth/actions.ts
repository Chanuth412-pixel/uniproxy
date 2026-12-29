"use server";

import { redirect } from "next/navigation";
import { getDatabase } from "../db.server";
import { isNewPassword, isPasswordInput, isUniqueConstraintError, minimumPasswordLength, normalizeEmail } from "./credentials";
import { destination } from "./destination";
import { hashPassword, verifyPassword } from "./password";
import { allowAuthenticationAttempt, allowPasswordChangeAttempt } from "./rate-limit.server";
import { endSession, getCurrentUser, startSession } from "./session.server";

type AuthInput = {
  email?: unknown;
  password?: unknown;
  checkoutSearch?: unknown;
};

type AuthResult = { ok: true; href: string } | { ok: false; message: string };

class PasswordChanged extends Error {}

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

    const identity = await startSession(async (database) => {
      // Serialize session creation with password changes and use the current role.
      const [current] = await database.$queryRaw<typeof user[]>`
        SELECT "id", "role", "passwordHash" FROM "User" WHERE "id" = ${user.id}::uuid FOR SHARE
      `;
      if (current?.passwordHash !== user.passwordHash) throw new PasswordChanged();
      return { id: current.id, role: current.role };
    });
    return { ok: true, href: destination(input.checkoutSearch, identity.role) };
  } catch (error) {
    if (error instanceof PasswordChanged) return { ok: false, message: "Email or password is incorrect." };
    if (mode === "register" && isUniqueConstraintError(error)) {
      return { ok: false, message: "Could not create an account with these details. Try signing in." };
    }
    console.error("UniProxy authentication failed.", error instanceof Error ? error.name : "Unknown error");
    return { ok: false, message: "Authentication is temporarily unavailable. Try again shortly." };
  }
}

type PasswordChangeResult = { ok: boolean; message: string };

export async function changePassword(_previous: PasswordChangeResult | null, form: FormData): Promise<PasswordChangeResult> {
  if (!(form instanceof FormData)) return { ok: false, message: "Enter your current and new passwords." };
  const currentPassword = form.get("currentPassword");
  const newPassword = form.get("newPassword");
  if (!isPasswordInput(currentPassword) || !isNewPassword(newPassword)) {
    return { ok: false, message: `Enter your current password and a new password with at least ${minimumPasswordLength} characters.` };
  }
  if (newPassword !== form.get("confirmPassword")) return { ok: false, message: "The new passwords do not match." };
  if (newPassword === currentPassword) return { ok: false, message: "Choose a different password." };

  try {
    const user = await getCurrentUser();
    if (!user) return { ok: false, message: "Log in again to change your password." };
    if (!await allowPasswordChangeAttempt(user.id)) return { ok: false, message: "Too many attempts. Try again in 15 minutes." };

    const account = await getDatabase().user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!await verifyPassword(currentPassword, account?.passwordHash) || !account) {
      return { ok: false, message: "The current password is incorrect." };
    }

    const passwordHash = await hashPassword(newPassword);
    await startSession(async (database) => {
      const { count } = await database.user.updateMany({
        where: { id: user.id, passwordHash: account.passwordHash }, data: { passwordHash },
      });
      if (count !== 1) throw new PasswordChanged();
      await database.session.deleteMany({ where: { userId: user.id } });
      return { id: user.id, role: user.role };
    });
    return { ok: true, message: "Password changed. Your other sessions have been signed out." };
  } catch (error) {
    if (error instanceof PasswordChanged) return { ok: false, message: "Your password changed. Log in again and retry." };
    console.error("UniProxy password change failed.", error instanceof Error ? error.name : "Unknown error");
    return { ok: false, message: "Password changes are temporarily unavailable. Try again shortly." };
  }
}

export async function logout() {
  await endSession();
  redirect("/login");
}
