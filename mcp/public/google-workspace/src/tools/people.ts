import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { GoogleApiClient } from "../google-client.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { base64, id, name, page, paging, required, tools } from "./workspace.js";

const PEOPLE = "https://people.googleapis.com/v1";
const contact = z.string().regex(/^people\/[\w-]+$/).max(256);

const PERSON_FIELDS =
  "names,emailAddresses,phoneNumbers,addresses,organizations,biographies,birthdays,urls,memberships,metadata";

const emailSchema = z.object({
  value: z.string(),
  type: z.string().optional().describe("e.g. 'home', 'work'."),
});

const phoneSchema = z.object({
  value: z.string(),
  type: z.string().optional(),
});

export function registerPeopleTools(server: McpServer, api: GoogleApiClient): void {
  const tool = tools(server);
  const groups = `${PEOPLE}/contactGroups`;
  tool("list_contact_groups", "List contact groups with pagination.", page, a => api.request(groups, { query: paging(a) }));
  tool("get_contact_group", "Read a contact group and member resource names.", { group_id: id, max_members: z.int().min(1).max(1000).optional() }, a =>
    api.request(`${groups}/${a.group_id}`, { query: { maxMembers: a.max_members ?? 100 } }));
  const members = z.array(contact).min(1).max(100);
  tool("manage_contact_group", "Create, rename, delete a contact group or change its membership using people/... names.", {
    action: z.enum(["create", "update", "delete", "modify_members"]), group_id: id.optional(), name: name.optional(), etag: name.optional(),
    add_contact_ids: members.optional(), remove_contact_ids: members.optional(), delete_contacts: z.boolean().optional(),
  }, a => {
    if (a.action === "create") return api.request(groups, { method: "POST", json: { contactGroup: { name: required(a.name, "name") } } });
    const resourceName = `contactGroups/${required(a.group_id, "group_id")}`, url = `${PEOPLE}/${resourceName}`;
    if (a.action === "delete") return api.request(url, { method: "DELETE", query: { deleteContacts: a.delete_contacts ?? false } });
    if (a.action === "update") return api.request(url, { method: "PUT", json: { contactGroup: { resourceName, name: required(a.name, "name"), etag: a.etag } } });
    if (!a.add_contact_ids && !a.remove_contact_ids) throw new Error("No membership changes supplied");
    return api.request(`${url}/members:modify`, { method: "POST", json: { resourceNamesToAdd: a.add_contact_ids, resourceNamesToRemove: a.remove_contact_ids } });
  });
  tool("contacts_photo", "Set an inline JPEG/PNG contact photo or delete it.", { resource_name: contact, action: z.enum(["set", "delete"]), photo_base64: base64.optional() }, a =>
    a.action === "delete" ? api.request(`${PEOPLE}/${a.resource_name}:deleteContactPhoto`, { method: "DELETE" })
      : api.request(`${PEOPLE}/${a.resource_name}:updateContactPhoto`, { method: "PATCH", json: { photoBytes: required(a.photo_base64, "photo_base64") } }));
  const section = z.enum(["names", "phoneNumbers", "emailAddresses", "organizations", "nicknames", "urls", "userDefined", "relations", "biographies", "addresses", "birthdays"]);
  const person = z.partialRecord(section, z.array(z.record(z.string(), z.unknown())).max(100));
  tool("manage_contacts_batch", "Batch create, update a single section or delete contacts using native People fields and current etags.", {
    action: z.enum(["create", "update", "delete"]), contact_ids: members.optional(), contacts: z.array(person).min(1).max(100).optional(),
    updates: z.array(z.strictObject({ resource_name: contact, etag: name, values: z.array(z.record(z.string(), z.unknown())) })).min(1).max(100).optional(), field: section.optional(),
  }, a => {
    const method = `${PEOPLE}/people:batch`;
    if (a.action === "delete") return api.request(method + "DeleteContacts", { method: "POST", json: { resourceNames: required(a.contact_ids, "contact_ids") } });
    if (a.action === "create") return api.request(method + "CreateContacts", { method: "POST", json: { contacts: required(a.contacts, "contacts").map(contactPerson => ({ contactPerson })), readMask: PERSON_FIELDS } });
    const field = required(a.field, "field");
    const contacts = Object.fromEntries(required(a.updates, "updates").map(u => [u.resource_name, { etag: u.etag, [field]: u.values }]));
    return api.request(method + "UpdateContacts", { method: "POST", json: { contacts, updateMask: field, readMask: PERSON_FIELDS } });
  });
  server.tool(
    "contacts_list",
    "List the user's Google Contacts (My Contacts collection). Paginated; default 100.",
    {
      max: z.number().int().min(1).max(1000).optional(),
      page_token: z.string().optional(),
    },
    async ({ max, page_token }) =>
      handleToolCall(async () => {
        const r = await api.request(`${PEOPLE}/people/me/connections`, {
          query: {
            personFields: PERSON_FIELDS,
            pageSize: max ?? 100,
            pageToken: page_token,
            sortOrder: "LAST_MODIFIED_DESCENDING",
          },
        });
        return formatData(r);
      }),
  );

  server.tool(
    "contacts_search",
    "Search the user's Contacts by free-text query (matches across name/email/phone/org).",
    {
      query: z.string(),
      max: z.number().int().min(1).max(30).optional(), source: z.enum(["saved", "other"]).optional(),
    },
    async ({ query, max, source }) =>
      handleToolCall(async () => {
        if (source === "other") return formatData(await api.request(`${PEOPLE}/otherContacts:search`, { query: { query, pageSize: max ?? 30, readMask: "names,emailAddresses,phoneNumbers" } }));
        const r = await api.request(`${PEOPLE}/people:searchContacts`, {
          query: {
            query,
            pageSize: max ?? 30,
            readMask: PERSON_FIELDS,
          },
        });
        return formatData(r);
      }),
  );

  server.tool(
    "contacts_get",
    "Fetch a single Google Contact by resource name (e.g. 'people/c12345').",
    {
      resource_name: contact,
    },
    async ({ resource_name }) =>
      handleToolCall(async () => {
        const r = await api.request(
          `${PEOPLE}/${resource_name}`,
          { query: { personFields: PERSON_FIELDS } },
        );
        return formatData(r);
      }),
  );

  server.tool(
    "contacts_create",
    "Create a new Google Contact in the user's My Contacts collection.",
    {
      given_name: z.string().optional(),
      family_name: z.string().optional(),
      full_name: z
        .string()
        .optional()
        .describe(
          "Display name. If omitted, derived from given_name + family_name.",
        ),
      emails: z.array(emailSchema).optional(),
      phones: z.array(phoneSchema).optional(),
      organization: z.string().optional(),
      title: z.string().optional(),
      notes: z.string().optional(),
    },
    async (args) =>
      handleToolCall(async () => {
        const body: Record<string, unknown> = {};
        const names: Record<string, unknown> = {};
        if (args.given_name) names.givenName = args.given_name;
        if (args.family_name) names.familyName = args.family_name;
        if (args.full_name) names.displayName = args.full_name;
        if (Object.keys(names).length) body.names = [names];
        if (args.emails?.length) body.emailAddresses = args.emails;
        if (args.phones?.length) body.phoneNumbers = args.phones;
        if (args.organization || args.title) {
          body.organizations = [
            { name: args.organization, title: args.title },
          ];
        }
        if (args.notes) body.biographies = [{ value: args.notes }];
        const r = await api.request(`${PEOPLE}/people:createContact`, {
          method: "POST",
          json: body,
        });
        return formatSuccess(
          `contact created: ${args.full_name ?? args.given_name ?? args.family_name ?? "(unnamed)"}`,
          r,
        );
      }),
  );

  server.tool(
    "contacts_update",
    "Update fields on an existing contact. Pass only the fields you want to change. The People API requires `update_person_fields` listing which sections you're touching — this tool fills it in automatically based on which args you supplied.",
    {
      resource_name: contact,
      etag: z
        .string()
        .describe(
          "Required by Google for optimistic concurrency. Get it from contacts_get.",
        ),
      given_name: z.string().optional(),
      family_name: z.string().optional(),
      full_name: z.string().optional(),
      emails: z.array(emailSchema).optional(),
      phones: z.array(phoneSchema).optional(),
      organization: z.string().optional(),
      title: z.string().optional(),
      notes: z.string().optional(),
    },
    async (args) =>
      handleToolCall(async () => {
        const body: Record<string, unknown> = { etag: args.etag };
        const fieldsTouched: string[] = [];
        const names: Record<string, unknown> = {};
        if (args.given_name) names.givenName = args.given_name;
        if (args.family_name) names.familyName = args.family_name;
        if (args.full_name) names.displayName = args.full_name;
        if (Object.keys(names).length) {
          body.names = [names];
          fieldsTouched.push("names");
        }
        if (args.emails) {
          body.emailAddresses = args.emails;
          fieldsTouched.push("emailAddresses");
        }
        if (args.phones) {
          body.phoneNumbers = args.phones;
          fieldsTouched.push("phoneNumbers");
        }
        if (args.organization || args.title) {
          body.organizations = [{ name: args.organization, title: args.title }];
          fieldsTouched.push("organizations");
        }
        if (args.notes !== undefined) {
          body.biographies = [{ value: args.notes }];
          fieldsTouched.push("biographies");
        }
        if (fieldsTouched.length === 0) {
          throw new Error("contacts_update: at least one field must be supplied");
        }
        const r = await api.request(
          `${PEOPLE}/${args.resource_name}:updateContact`,
          {
            method: "PATCH",
            query: { updatePersonFields: fieldsTouched.join(",") },
            json: body,
          },
        );
        return formatSuccess(`contact updated`, r);
      }),
  );

  server.tool(
    "contacts_delete",
    "Delete a Google Contact by resource name.",
    {
      resource_name: contact,
    },
    async ({ resource_name }) =>
      handleToolCall(async () => {
        await api.request(
          `${PEOPLE}/${resource_name}:deleteContact`,
          { method: "DELETE" },
        );
        return formatSuccess(`contact ${resource_name} deleted`);
      }),
  );

  server.tool(
    "contacts_list_directory",
    "Search the user's Workspace directory (other people in the same Google Workspace org). Read-only.",
    {
      query: z.string(),
      max: z.number().int().min(1).max(500).optional(),
    },
    async ({ query, max }) =>
      handleToolCall(async () => {
        const r = await api.request(`${PEOPLE}/people:searchDirectoryPeople`, {
          query: {
            query,
            readMask: PERSON_FIELDS,
            sources: "DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE",
            pageSize: max ?? 50,
          },
        });
        return formatData(r);
      }),
  );

  server.tool(
    "contacts_me",
    "Fetch the connected Google account's own profile.",
    {},
    async () =>
      handleToolCall(async () => {
        const r = await api.request(`${PEOPLE}/people/me`, {
          query: { personFields: PERSON_FIELDS },
        });
        return formatData(r);
      }),
  );
}
