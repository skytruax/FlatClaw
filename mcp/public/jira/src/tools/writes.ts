import { z } from "zod";
import { api, csv, fail, id, issue, project, short, text, type Tools } from "../tool-helpers.js";
import { account, accountId } from "./users.js";
import type { JiraApiClient } from "../jira-client.js";

const key = { issue_key: issue };
const json = z.union([text, z.record(z.string(), z.unknown())]);
const visibility = z.strictObject({ type: z.enum(["group", "role"]), value: short });
const duration = z.string().trim().max(64).regex(/^\d+[wdhm](?:\s+\d+[wdhm])*$/);
const time = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:?\d\d)$/);
const common = {
  description: text.optional(), labels: z.array(short).max(100).optional(), priority_name: short.optional(),
  assignee_account_id: account.nullable().optional(), assignee: short.optional(), components: text.optional(),
  parent_key: issue.nullable().optional(), due_date: z.iso.date().nullable().optional(), additional_fields: json.optional(),
};

function parse(value: z.infer<typeof json>) {
  return z.record(z.string(), z.unknown()).parse(typeof value === "string" ? JSON.parse(value) : value);
}

async function issueFields(a: z.output<z.ZodObject<typeof common>> & { summary?: string; fields?: z.infer<typeof json> }, c: JiraApiClient) {
  const fields = { ...a.fields && parse(a.fields), ...a.additional_fields && parse(a.additional_fields) };
  if (a.summary !== undefined) fields.summary = a.summary;
  if (a.description !== undefined) fields.description = a.description;
  if (a.labels) fields.labels = a.labels;
  if (a.priority_name) fields.priority = { name: a.priority_name };
  if (a.due_date !== undefined) fields.duedate = a.due_date;
  if (a.parent_key !== undefined) fields.parent = a.parent_key ? { key: a.parent_key } : null;
  if (a.components) fields.components = csv(a.components).map(name => ({ name }));
  if (a.assignee_account_id !== undefined) fields.assignee = a.assignee_account_id ? { accountId: a.assignee_account_id } : null;
  if (a.assignee) fields.assignee = { accountId: await accountId(c, a.assignee) };
  if (typeof fields.assignee === "string") fields.assignee = { accountId: await accountId(c, fields.assignee) };
  if (typeof fields.parent === "string") fields.parent = { key: issue.parse(fields.parent) };
  const allowed = /^(?:summary|description|environment|assignee|reporter|duedate|parent|labels|priority|resolution|components|fixVersions|versions|timetracking|customfield_\d+)$/;
  if (Object.keys(fields).some(k => !allowed.test(k))) fail("Unsupported issue field");
  return fields;
}

async function transition(c: JiraApiClient, key: string, value: string) {
  if (id.safeParse(value).success) return value;
  const response = await c.get<{ transitions: { id: string; name: string }[] }>(`${api}/issue/${key}/transitions`);
  const choices = response.transitions.filter(t => t.name.toLowerCase() === value.toLowerCase());
  if (choices.length !== 1) fail("Specify a unique available transition");
  return id.parse(choices[0].id);
}

export function registerWrites(server: Tools) {
  for (const prefix of ["", "jira_"]) {
    server.write(`${prefix}create_issue`, "Create a Jira issue; additional_fields accepts field JSON, not uploads.", {
      ...common, project_key: project, issue_type: short, summary: short,
    }, async (a, c) => ({ project_key: a.project_key, issue_type: a.issue_type, fields: await issueFields(a, c) }));
    server.write(`${prefix}update_issue`, "Edit Jira fields; may append a comment or worklog in the same edit.", {
      ...key, ...common, summary: short.optional(), fields: json.optional(), comment: text.optional(), comment_visibility: json.optional(),
      worklog: duration.optional(), worklog_started: time.optional(),
    }, async (a, c) => {
      const fields = await issueFields(a, c);
      if (!Object.keys(fields).length && !a.comment && !a.worklog) fail("Specify an issue change");
      if ((a.comment_visibility && !a.comment) || (a.worklog_started && !a.worklog)) fail("Missing comment or worklog");
      return { issue_key: a.issue_key, fields, comment: a.comment, visibility: a.comment_visibility && visibility.parse(parse(a.comment_visibility)),
        worklog: a.worklog, started: a.worklog_started };
    });
    server.write(`${prefix}transition_issue`, "Transition an issue by ID or unique name with optional field values and comment.", {
      ...key, transition_id: short, fields: json.optional(), comment: text.optional(),
    }, async (a, c) => ({ issue_key: a.issue_key, transition_id: await transition(c, a.issue_key, a.transition_id),
      fields: await issueFields(a, c), comment: a.comment }));
    server.write(`${prefix}add_comment`, "Comment on an issue; public selects Jira Service Management request visibility.", {
      ...key, body: text, visibility: json.optional(), public: z.boolean().optional(),
    }, a => {
      if (a.public !== undefined && a.visibility) fail("Use public or visibility, not both");
      return { ...a, visibility: a.visibility && visibility.parse(parse(a.visibility)) };
    });
    server.write(`${prefix}add_worklog`, "Log Jira time, e.g. 1h 30m, with optional remaining estimate.", {
      ...key, time_spent: duration, started: time.optional(), started_iso: time.optional(), comment: text.optional(), remaining_estimate: duration.optional(),
    }, ({ started_iso, ...a }) => ({ ...a, started: a.started ?? started_iso }));
    server.write(`${prefix}create_issue_link`, "Create a directional Jira link by type name.", {
      inward_issue_key: issue, outward_issue_key: issue, type_name: short.optional(), link_type: short.optional(),
      comment: text.optional(), comment_visibility: json.optional(),
    }, a => {
      if (!a.comment && a.comment_visibility) fail("Missing link comment");
      return { inward_issue_key: a.inward_issue_key, outward_issue_key: a.outward_issue_key,
        link_type: a.link_type ?? a.type_name ?? fail("Specify a link type"), comment: a.comment,
        visibility: a.comment_visibility && visibility.parse(parse(a.comment_visibility)) };
    });
  }
  server.write("assign_issue", "Assign by account ID or null to unassign.", { ...key, account_id: account.nullable() }, a => a);
  server.write("jira_assign_issue", "Assign by exact identifier or null/empty string to unassign.", {
    ...key, assignee: z.string().trim().max(255).nullable(),
  }, async (a, c) => ({ issue_key: a.issue_key, account_id: a.assignee ? await accountId(c, a.assignee) : null }));
  server.write("jira_add_watcher", "Add a watcher to an issue by account ID.", { ...key, user_identifier: account },
    a => ({ issue_key: a.issue_key, account_id: account.parse(a.user_identifier.replace(/^accountid:/, "")) }));
  server.write("jira_edit_comment", "Update an existing Jira comment.", { ...key, comment_id: id, body: text, visibility: json.optional() },
    a => ({ ...a, visibility: a.visibility && visibility.parse(parse(a.visibility)) }));
}
