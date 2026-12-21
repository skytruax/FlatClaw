import { ApprovalsInbox } from "@/components/approvals/ApprovalsPanel";
import { PageHeader } from "@/components/shell/PageHeader";
import { loadUser, requireUser } from "@/lib/auth/guards";
import { isManagedApprovalId } from "@/lib/flatcode/approvals";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{request?: string}> }) {
  const { request } = await searchParams;
  const id = typeof request === "string" && isManagedApprovalId(request) ? request : undefined;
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
        {id && <Link className="mb-3 inline-block text-sm underline" href="/me/approvals">All approvals</Link>}
        <div className="fc-card">
          {user?.agentId ? (
            <ApprovalsInbox agentId={user.agentId} requestId={id} />
          ) : (
            <p className="p-4 text-sm">This account has no agent. Approvals are available once an agent is assigned.</p>
          )}
        </div>
      </div>
    </>
  );
}
