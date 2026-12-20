import { ApprovalsInbox } from "@/components/approvals/ApprovalsPanel";
import { PageHeader } from "@/components/shell/PageHeader";
import { loadUser, requireUser } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const me = await requireUser();
  const user = await loadUser(me.id);
  return (
    <>
      <PageHeader
        eyebrow="Activity"
        title="Approvals"
        description="Review requests from your agent or from FlatCode and FlatCoworker through FlatClaw Gateway. Check recent decisions below."
      />
      <div className="mx-auto max-w-4xl p-4 sm:p-6">
        <div className="fc-card">
          {user?.agentId ? (
            <ApprovalsInbox agentId={user.agentId} />
          ) : (
            <p className="p-4 text-sm">This account has no agent. Approvals are available once an agent is assigned.</p>
          )}
        </div>
      </div>
    </>
  );
}
