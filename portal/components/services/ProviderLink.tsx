import { ExternalLink } from "lucide-react";

// Only link to fixed provider pages. Never include a site, client ID, callback or form value.
const destinations = {
  atlassianTokens: "https://id.atlassian.com/manage-profile/security/api-tokens",
  atlassianApps: "https://developer.atlassian.com/console/myapps/",
  firefliesKey: "https://app.fireflies.ai/integrations/custom/fireflies",
  firefliesMcp: "https://docs.fireflies.ai/getting-started/mcp-configuration",
  figmaTokens: "https://help.figma.com/hc/en-us/articles/8085703771159-Manage-personal-access-tokens",
  figmaApps: "https://www.figma.com/developers/apps",
  slackApps: "https://api.slack.com/apps",
  googleApis: "https://console.cloud.google.com/apis/library",
  googleAuth: "https://console.cloud.google.com/auth/overview",
  googleClients: "https://console.cloud.google.com/auth/clients",
};

export function ProviderLink({ to, children }: { to: keyof typeof destinations; children: string }) {
  return (
    <a href={destinations[to]} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
      className="font-medium text-[hsl(var(--brand-accent-deep))] underline underline-offset-2">
      {children}<ExternalLink size={12} aria-hidden className="ml-1 inline" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
