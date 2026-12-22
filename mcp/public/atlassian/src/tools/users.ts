import { z } from "zod";
import type { JiraApiClient } from "../jira-client.js";
import { api, fail, issue, limit, project, short, start, type Tools } from "../tool-helpers.js";

interface User { accountId: string; displayName?: string; emailAddress?: string }
export const account = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);

export async function accountId(client: JiraApiClient, identifier: string) {
  if (identifier.startsWith("accountid:")) return account.parse(identifier.slice(10));
  if (identifier === "me") return account.parse((await client.get<User>(`${api}/myself`)).accountId);
  if (account.safeParse(identifier).success && /[:0-9]/.test(identifier)) return identifier;
  const users = await client.get<User[]>(`${api}/user/search`, { query: identifier, maxResults: 100 });
  const matches = users.filter(u => [u.accountId, u.emailAddress, u.displayName].some(v => v?.toLowerCase() === identifier.toLowerCase()));
  if (matches.length !== 1) fail("No unique exact match; provide accountid:<id>");
  return account.parse(matches[0].accountId);
}

export function registerUserTools(server: Tools) {
  server.read("myself", "Connected Atlassian profile.", {}, (_, c) => c.get(`${api}/myself`));
  server.read("jira_get_user_profile", "Find a user by accountid:<id>, email, display name, or me.", {
    user_identifier: short, expand: short.optional(),
  }, async ({ user_identifier, expand }, c) => user_identifier === "me" ? c.get(`${api}/myself`, { expand })
    : c.get(`${api}/user`, { accountId: await accountId(c, user_identifier), expand }));
  server.read("lookup_user_by_email", "Look up an email and return the exact match and alternatives.", { email: short }, async ({ email }, c) => {
    const users = await c.get<User[]>(`${api}/user/search`, { query: email, maxResults: 5 });
    const match = users.find(u => u.emailAddress?.toLowerCase() === email.toLowerCase());
    return { match: match ?? null, others: users.filter(u => u !== match) };
  });
  server.read("search_users", "Search Jira users by name or email.", { query: short, max: limit, start_at: start },
    ({ query, max, start_at }, c) => c.get(`${api}/user/search`, { query, maxResults: max ?? 25, startAt: start_at }));
  for (const name of ["list_assignable_users", "jira_search_assignable_users"]) {
    server.read(name, "Search assignable users for one issue or project.", {
      issue_key: issue.optional(), project_key: project.optional(), query: short.optional(), max: limit, limit, start_at: start,
    }, (a, c) => {
      if (!!a.issue_key === !!a.project_key) fail("Provide exactly one issue or project");
      return c.get(`${api}/user/assignable/search`, { issueKey: a.issue_key, project: a.project_key, query: a.query,
        maxResults: a.limit ?? a.max ?? 25, startAt: a.start_at });
    });
  }
}
