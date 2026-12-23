import { db, schema } from "@/lib/db/client";
import "@/lib/openclaw/services";
import { listManagedMcpServices } from "@/lib/openclaw/managed-mcp";
import { publicAddons } from "@/lib/openclaw/services/addon-inventory";
import { allCrates } from "./crates";
import { reviewChoices } from "./write-policy";

export function crateServices() {
  const settings = new Map(db.select().from(schema.serviceSettings).all().map(s => [s.service, s]));
  return listManagedMcpServices().filter(s => s.toolGroups?.length || s.bundle?.tools.length || s.bundle?.writes?.length).map(s => ({
    id: s.service, name: s.label, read: !!s.crateOnly || ["google", "jira"].includes(s.service),
    public: publicAddons.has(s.service),
    write: !s.crateOnly || s.toolGroups?.some(g => g.id === "write" && g.tools.length > 0) === true,
    reviewChoices: reviewChoices(s),
    enabled: !!settings.get(s.service)?.enabled, hidden: !!settings.get(s.service)?.hidden,
  })).sort((a, b) => Number(a.public) - Number(b.public) || a.name.localeCompare(b.name));
}

export function crateSettings() {
  const { users } = schema;
  const accounts = db.select({ id: users.id, email: users.email }).from(users).orderBy(users.email).all();
  return { accounts, services: crateServices(), crates: allCrates() };
}
