import "server-only";

import { createDatabaseClient } from "../../prisma/client";

const globalDatabase = globalThis as typeof globalThis & {
  uniProxyDatabase?: ReturnType<typeof createDatabaseClient>;
};

export function getDatabase() {
  return globalDatabase.uniProxyDatabase ??= createDatabaseClient();
}
