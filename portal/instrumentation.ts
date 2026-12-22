/**
 * Next.js server-boot hook. `register()` runs once when the server process
 * starts (Node runtime only). In the control container this is where the
 * portal applies DB migrations and seeds the bootstrap admin — replacing the
 * standalone `lib/db/migrate.ts` script, which doesn't survive into a
 * standalone image.
 *
 * Both steps are idempotent: drizzle skips already-applied migrations, and
 * seedAdminFromEnv no-ops once the admin exists. Guarded to the Node runtime
 * (better-sqlite3 is native and cannot load on the edge runtime).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const path = await import("node:path");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const { db } = await import("./lib/db/client");

  // In the standalone image, migrations are copied to <cwd>/lib/db/migrations.
  // PORTAL_MIGRATIONS_DIR overrides for other layouts.
  const migrationsFolder =
    process.env.PORTAL_MIGRATIONS_DIR ??
    path.join(process.cwd(), "lib", "db", "migrations");

  migrate(db, { migrationsFolder });
  console.log(`[boot] migrations applied from ${migrationsFolder}`);

  // Per-user mode: the portal runs one gateway per user (lib/gateways/).
  // Bring up every provisioned gateway before anything talks to one. A
  // gateway that fails to start is reported; its user sees an error, the
  // rest of the portal works.
  const { gatewayMode } = await import("./lib/gateways/paths");
  console.log(`[boot] gateway mode: ${gatewayMode()}`);
  if (gatewayMode() === "per-user") {
    const { startAllGateways, unixIsolationEnabled } = await import("./lib/gateways/supervisor");
    console.log(`[boot] per-user gateways run ${unixIsolationEnabled() ? "under their own Unix accounts" : "as the portal's own user (no OS isolation: the portal is not root or FLATCLAW_GATEWAY_ISOLATION=none)"}`);
    const { started, failed } = await startAllGateways();
    console.log(`[boot] started ${started.length} per-user gateway(s)${failed.length ? `; ${failed.length} failed` : ""}`);
    for (const f of failed) console.error(`[boot] gateway for ${f.agentId} did not start: ${f.error}`);
  }

  const { seedAdminFromEnv, seedUsersFromEnv } = await import("./lib/auth/seed");
  await seedAdminFromEnv();
  // Team users + their agents (PORTAL_SEED_USERS). Idempotent; the gateway is
  // already up (start-control.sh starts it before the Portal), so agent
  // provisioning over loopback works.
  await seedUsersFromEnv();

  if (process.env.FLATCLAW_CRATES) {
    try {
      await import("./lib/openclaw/services");
      const { listManagedMcpServices } = await import("./lib/openclaw/managed-mcp");
      const { seedCrates } = await import("./lib/flatcode/crates");
      seedCrates(process.env.FLATCLAW_CRATES, new Set(listManagedMcpServices().map(s => s.service)));
    } catch {
      console.error("[boot] FlatCrate setup failed. Verify the deployment JSON, service IDs, account list and volume.");
    }
  }

  const { installAddons } = await import("./lib/flatcode/addons");
  installAddons();

  // Gateway-side invariants. Neither may take the portal down with it: with
  // the gateway unreachable the portal still has to boot (and says so).
  try {
    // Isolation settings + the built-in tool deny list. After an OpenClaw
    // upgrade this is what keeps new upstream defaults from applying. Covers
    // every gateway this portal runs.
    const { ensureTenantBaseline } = await import("./lib/openclaw/skills");
    if (await ensureTenantBaseline()) {
      console.log("[boot] wrote the FlatClaw tenant baseline into the gateway config");
    }
    // An admin's saved inference choice outlives the environment seed that
    // start-control.sh writes at every boot (shared mode). With environment
    // values this writes nothing new, but it still removes a login saved in a
    // gateway's own store, which an OpenClaw upgrade can bring back from old
    // files and which would be sent before the portal's key.
    const { readInferenceSettings } = await import("./lib/settings/inference");
    if (readInferenceSettings().source !== "none" || process.env.FLATCLAW_PRIVATE_INFERENCE_URL) {
      const { pushInferenceSettings } = await import("./lib/settings/push-inference");
      const pushed = await pushInferenceSettings({ privateKeyReplaced: gatewayMode() === "shared" && !!process.env.FLATCLAW_PRIVATE_INFERENCE_URL });
      if (pushed.updated.length) console.log(`[boot] re-applied the inference settings to ${pushed.updated.length} gateway config(s)`);
      if (pushed.failed.length) console.error("[boot] inference settings not applied:", pushed.failed);
    }
    // Tenants provisioned before MCP server names were capped at the gateway's
    // 30 characters: an over-long name is visible to every agent.
    await import("./lib/openclaw/services");
    const { repairLegacyServerNames, repairBundledEntries } = await import("./lib/openclaw/managed-mcp");
    await repairBundledEntries();
    const repaired = await repairLegacyServerNames();
    if (repaired.length > 0) {
      console.log(`[boot] re-registered MCP servers for ${repaired.length} user(s) whose server names were too long`);
    }
  } catch (err) {
    console.error(
      "[boot] could not verify the gateway baseline / MCP server names — the gateway may be running with upstream defaults:",
      err,
    );
  }
}
