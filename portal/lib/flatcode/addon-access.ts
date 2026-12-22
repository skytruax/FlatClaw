import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { publicAddons } from "@/lib/openclaw/services/addon-inventory";

const { personalAddons: personal, teamAddons: team, addonDefaults, flatCrates, flatCrateMembers } = schema;

export function personalServices(userId: string) {
  const own = db.select({ service: personal.service }).from(personal).where(eq(personal.userId, userId)).all();
  const defaults = db.select().from(addonDefaults).all();
  return new Set([...own, ...defaults].map(row => row.service).filter(id => publicAddons.has(id)));
}

export function teamServices(userId: string, crateId?: string) {
  return db.select({ crateId: team.crateId, service: team.service }).from(team)
    .innerJoin(flatCrates, eq(team.crateId, flatCrates.id))
    .innerJoin(flatCrateMembers, and(eq(team.crateId, flatCrateMembers.crateId), eq(team.userId, flatCrateMembers.userId)))
    .where(and(eq(team.userId, userId), eq(flatCrates.allowAddons, true), crateId ? eq(team.crateId, crateId) : undefined))
    .orderBy(team.service).all().filter(row => publicAddons.has(row.service));
}
