import "dotenv/config";
import { isPasswordInput, isUniqueConstraintError, normalizeEmail } from "../app/lib/auth/credentials";
import { hashPassword } from "../app/lib/auth/password";
import { createDatabaseClient } from "../prisma/client";

async function main() {
  const email = normalizeEmail(process.env.ADMIN_EMAIL);
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !isPasswordInput(password) || password.length < 16) {
    console.error("Provide ADMIN_EMAIL and ADMIN_PASSWORD. The administrator password must be 16–128 characters.");
    process.exitCode = 1;
    return;
  }

  const database = createDatabaseClient();
  try {
    await database.user.create({
      data: { email, passwordHash: await hashPassword(password), role: "ADMIN" },
      select: { id: true },
    });
    console.log("Administrator account created.");
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    console.error("An account already uses that email. The existing account was left intact.");
    process.exitCode = 1;
  } finally {
    await database.$disconnect();
  }
}

main().catch(() => {
  console.error("Could not create the administrator. Check the database connection and migrations.");
  process.exitCode = 1;
});
