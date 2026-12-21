import { redirect } from "next/navigation";
import { ApprovalsInbox } from "@/components/approvals/ApprovalsPanel";
import { auth, signOut } from "@/lib/auth/config";
import { liveMember } from "@/lib/flatcode/member-access";
import { isManagedApprovalId } from "@/lib/flatcode/approvals";

// Keep the desktop review surface independent of the main Portal navigation.
export default async function DesktopApprovals({ searchParams }: { searchParams: Promise<{request?: string}> }) {
  const { request } = await searchParams;
  const id = typeof request === "string" && isManagedApprovalId(request) ? request : undefined;
  const session = await auth();
  if (!session?.user) redirect(`/login?approvals=1${id ? `&request=${id}` : ""}`);
  const member = liveMember(session.user.id);
  async function logout() {
    "use server";
    await signOut({ redirectTo: "/login?approvals=1" });
  }
  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 wrap-anywhere">
          <h1 className="fc-title text-xl">Approvals</h1>
          <p className="text-sm">{session.user.email}</p>
        </div>
        <form action={logout}><button className="fc-btn fc-btn-secondary">Sign out</button></form>
      </header>
      {id && <a className="mb-3 inline-block text-sm underline" href="/desktop/approvals">All approvals</a>}
      <div className="fc-card">
        {member?.agentId ? <ApprovalsInbox agentId={member.agentId} requestId={id} /> : <p className="p-4">This account has no assigned agent.</p>}
      </div>
    </main>
  );
}
