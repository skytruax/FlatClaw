import generated from "./_generated-addons.json";

export type BundledServer = {
  id: string; name: string; description: string; tools: string[]; writes?: string[]; entryEnv: string;
  category?: string; help?: string; url?: string; source?: string; accountless?: boolean;
  probe?: { url: string; headers: Record<string, string>; body?: object };
  private?: boolean; pdfTool?: string; upgradeTeam?: string;
};

export const bundledServers: BundledServer[] = generated as BundledServer[];
// Existing first-party adapters retain their OAuth, vault and approval IDs.
// A plugin is never public simply because it has registered with the Portal.
export const publicAddons = new Map<string, string>([
  ["google", "Productivity"], ["jira", "Project management"], ["fireflies", "Meetings"],
  ["figma", "Design"], ["slack", "Communication"],
]);
for (const item of bundledServers) if (!item.private && item.category) publicAddons.set(item.id, item.category);
