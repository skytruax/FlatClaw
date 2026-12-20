import Link from "next/link";
import { Boxes } from "lucide-react";
import { requireAdmin } from "@/lib/auth/guards";
import { catalog } from "@/lib/flatcode/catalog";
import { gatewayAccounts } from "@/lib/flatcode/usage";
import { accessFor } from "@/lib/flatcode/access";
import { userModelChoices } from "@/lib/flatcode/model-policy";
import { db, schema } from "@/lib/db/client";
import { eq } from "drizzle-orm";
import { readInferenceSettings, syntheticReady } from "@/lib/settings/inference";
import SyntheticPassthrough from "@/components/flatcode/SyntheticPassthrough";
import GatewayOverview from "@/components/flatcode/GatewayOverview";
import { PageHeader } from "@/components/shell/PageHeader";

export const dynamic = "force-dynamic";

export default async function GatewayPage() {
  await requireAdmin();
  const settings = readInferenceSettings();
  const models = catalog();
  const names = new Map(models.map(model => [model.id, model.name]));
  const accounts = await Promise.all(gatewayAccounts().map(async ({ defaultModelId, modelIds, ...account }) => {
    const labels = new Map(names);
    if (modelIds?.includes("default")) {
      const userId = account.id;
      const user = db.select({ agentId: schema.users.agentId }).from(schema.users).where(eq(schema.users.id, userId)).get();
      const choices = await userModelChoices({ userId, agentId: user?.agentId ?? null }, accessFor(userId));
      for (const m of choices.models) labels.set(m.id, m.name);
      modelIds = choices.access.modelIds;
      defaultModelId = choices.access.defaultModelId;
    }
    return { ...account, models: (modelIds ?? []).map(id => ({ id, name: labels.get(id) ?? "Unavailable", preferred: id === defaultModelId })) };
  }));
  return (
    <>
      <PageHeader eyebrow="Admin" title="FlatClaw Gateway"
        description="Manage access to models, company tools and shared folders in FlatCode and FlatCoworker."
        actions={<Link className="fc-btn fc-btn-on-dark" href="/admin/settings#gateway-catalog">
          <Boxes size={17} aria-hidden /> Models and folders
        </Link>} />
      <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
        <nav aria-label="Gateway settings" className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-[hsl(var(--brand-accent-deep))]">
          <Link className="hover:underline" href="/admin/flatcrates">FlatCrates</Link>
          <Link className="hover:underline" href="/admin/settings#inference">Inference</Link>
          <Link className="hover:underline" href="/admin/settings#service-visibility">Company connections</Link>
          <Link className="hover:underline" href="/me/approvals">My approvals</Link>
          <Link className="hover:underline" href="/admin/audit?filter=gateway">Gateway audit log</Link>
        </nav>
        <SyntheticPassthrough ready={syntheticReady(settings)} registered={models.filter(m => m.passthrough).map(m => m.name)} />
        <GatewayOverview accounts={accounts} />
      </div>
    </>
  );
}
