import Link from "next/link";
import { loadUser, requireUser } from "@/lib/auth/guards";
import { accessFor } from "@/lib/flatcode/access";
import ChatPanel from "@/components/chat/ChatPanel";
import GatewayChat from "@/components/chat/GatewayChat";
import { SidebarTabs } from "@/components/sidebar/SidebarTabs";

export const dynamic = "force-dynamic";

/**
 * Pick one composer on the server. Archived session links never switch a
 * Gateway member back to the OpenClaw send path.
 */
export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const user = await loadUser(me.id);
  const sp = await searchParams;

  if (!user?.agentId) {
    return (
      <div className="mx-auto max-w-2xl p-6 pt-10">
        <div className="fc-card p-6">
          <div className="fc-eyebrow mb-2">Chat</div>
          <h1 className="fc-title text-xl">
            {me.role === "admin" ? "This account has no agent of its own" : "Your agent is not set up yet"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
            {me.role === "admin" ? (
              <>
                Administrators manage users and chat as them from{" "}
                <Link href="/admin/users" className="font-medium text-[hsl(var(--brand-accent-deep))] hover:underline">
                  Admin → Users
                </Link>
                .
              </>
            ) : (
              "Your administrator has created your account but your agent is still being provisioned. Try again in a minute, or ask them to open your user page and choose Provision agent."
            )}
          </p>
        </div>
      </div>
    );
  }

  const requested = typeof sp.session === "string" ? sp.session : undefined;
  // Only this agent's sessions can be opened here; anything else falls back to main.
  const history = requested?.startsWith(`agent:${user.agentId}:`) ? requested : undefined;
  const activeSessionKey = history ?? `agent:${user.agentId}:main`;

  if (accessFor(user.id).enabled) {
    return <GatewayChat key={JSON.stringify([user.id, user.agentId])} account={user.id} agent={user.agentId}
      identity={user.identityName ?? user.email} history={history} admin={me.role === "admin"} />;
  }

  return (
    <div className="mx-auto grid h-[calc(100dvh-6rem)] min-h-[560px] w-full max-w-[1500px] grid-cols-1 gap-4 p-4 lg:grid-cols-[340px_1fr]">
      <SidebarTabs
        agentId={user.agentId}
        targetUserId={user.id}
        activeSessionKey={activeSessionKey}
        className="hidden h-full min-h-0 lg:flex"
      />
      <ChatPanel
        targetUserId={user.id}
        agentId={user.agentId}
        identityName={user.identityName ?? user.email}
        sessionKey={activeSessionKey}
        className="h-full min-h-[520px]"
        own
      />
    </div>
  );
}
