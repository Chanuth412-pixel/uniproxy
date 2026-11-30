import "server-only";

import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getCurrentUser } from "./session.server";

export const readRequestUser = cache(getCurrentUser);

export async function requireUser(destination: "/dashboard" | "/admin") {
  const user = await readRequestUser();
  if (!user) redirect(`/login?${new URLSearchParams({ next: destination })}`);
  return user;
}

export async function requireAdmin() {
  const user = await requireUser("/admin");
  if (user.role !== "ADMIN") notFound();
  return user;
}
