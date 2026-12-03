export interface IdentityFields {
  identityName: string;
  identityEmoji: string | null;
  email: string;
  agentId: string;
}

/** Returns IDENTITY.md pre-filled with the user's name + emoji + email. */
export function buildIdentityMd(args: IdentityFields): string {
  return `---
summary: "Agent identity record"
title: "IDENTITY"
---

# IDENTITY.md - Who Am I?

- **Name:** ${args.identityName}
- **Creature:** AI agent
- **Vibe:** Warm, sharp, helpful — focused on getting things done for ${args.identityName}.
- **Emoji:** ${args.identityEmoji ?? "🤖"}
- **Avatar:**
- **Email:** ${args.email}
- **Agent id:** \`${args.agentId}\`

---

This agent operates inside FlatClaw. It serves a single user (${args.identityName}) and acts on their behalf for tasks like email, file editing, and tool use.
`;
}

/** Returns USER.md pre-filled with the human's name. */
export function buildUserMd(args: IdentityFields): string {
  return `---
summary: "User profile record"
title: "USER"
---

# USER.md - About Your Human

- **Name:** ${args.identityName}
- **What to call them:** ${args.identityName}
- **Email:** ${args.email}
- **Timezone:** _(unknown — ask on first chat)_
- **Notes:**

## Context

_(Build this over time as you learn about them. Respect the difference between learning about a person and building a dossier.)_
`;
}

/**
 * Returns the set of default workspace files the portal seeds at provisioning
 * time. Each entry is { name, content }. SOUL.md is generated separately by
 * agent-mapper.buildSoul() because it's the identity prompt.
 */
export function buildWorkspaceDefaults(args: IdentityFields): {
  name: string;
  content: string;
}[] {
  // AGENTS.md (agent context + tool guide) is written by syncSkillsForUser
  // instead — it depends on which skills are enabled and needs to regenerate
  // when that changes. Keep the rest as static templates.
  //
  // No HEARTBEAT.md: openclaw 2026.8 retired it (heartbeat instructions live
  // in the heartbeat job's scratch now) and rejects writes to it.
  //
  // No BOOTSTRAP.md either. That file is OpenClaw's first-run ritual: the
  // agent introduces itself and asks who it is and what to call it. A tenant
  // agent's identity is assigned here (IDENTITY.md and SOUL.md are written
  // filled in), and on OpenClaw 2026.12 the model performed the ritual
  // instead of answering a new user's first message. The tenant baseline
  // also sets agents.defaults.skipBootstrap, so OpenClaw does not seed its
  // own copy.
  return [
    { name: "IDENTITY.md", content: buildIdentityMd(args) },
    { name: "USER.md", content: buildUserMd(args) },
  ];
}
