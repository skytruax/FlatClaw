const guidance = {
  jira_project: "Check the Jira project key and your access to that project.",
  jira_type: "Use an issue type name or ID available in this Jira project.",
  jira_fields: "Check the required fields and allowed values for this Jira project and issue type.",
  jira_access: "Check the connected Jira account and its Create Issues permission in this project.",
  jira_limit: "Jira is limiting requests. Wait for the limit to reset.",
};

export class JiraRejection extends Error {
  constructor(readonly reason: keyof typeof guidance) {
    super("Jira issue creation was rejected");
    this.name = "JiraRejection";
  }
}

export function jiraReason(reason: unknown): string | undefined {
  if (typeof reason === "string" && Object.hasOwn(guidance, reason)) return guidance[reason as keyof typeof guidance];
}
