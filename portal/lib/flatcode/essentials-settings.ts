import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { getSetting, setSetting } from "@/lib/settings/store";
import { audit } from "./access";

export const essentialTool = z.enum(["create_pdf", "run_python", "count_text", "summarize_numbers", "web_search", "web_fetch"]);
export type EssentialTool = z.infer<typeof essentialTool>;

function enabled(tool: EssentialTool) {
  const value = getSetting(`flatcode.essentials.${tool}`);
  // Only a missing setting defaults on. An unreadable switch must not grant access.
  return value === null || value === "true";
}

export function enabledEssentials() {
  return essentialTool.options.filter(enabled);
}

export function setEssential(actorId: string, tool: EssentialTool, value: boolean) {
  return db.transaction(() => {
    // A slow request body may have outlived the initial administrator check.
    const { users } = schema;
    const actor = db.select({ role: users.role }).from(users).where(eq(users.id, actorId)).get();
    if (actor?.role !== "admin") return null;
    const before = enabled(tool);
    if (before !== value) {
      setSetting(`flatcode.essentials.${tool}`, String(value));
      audit(actorId, "flatcode.essentials", null, { tool, before, enabled: value });
    }
    return enabledEssentials();
  });
}
