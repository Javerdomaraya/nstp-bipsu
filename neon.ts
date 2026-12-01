import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // This project uses Neon as Postgres only, reached through Prisma
  // (backend/src/db/prisma.js) over the pooled DATABASE_URL. Every other Neon
  // service is unused, so none is declared here:
  //   - Neon Auth   -> the Express API issues its own JWTs (backend/src/modules/auth)
  //   - Data API    -> all reads/writes flow through the Express API
  //   - Functions / Buckets / Triggers -> nothing to run or store
  //   - Realtime / AI Gateway          -> live sync runs on the app's own Socket.io server
  auth: false,
  // Branch policy: per-branch tuning only. This closure can never add or
  // remove a service above, only tune an existing or pre-created branch.
  branch: (branch) => {
    if (branch.isDefault) {
      // production: leave it on the project defaults
      return {};
    }
    if (!branch.exists) {
      // New preview/feature branches (and the `migration-test` branch used by
      // scripts/run-drift.ps1) auto-expire instead of accumulating
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
