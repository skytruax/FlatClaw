// These three pinned servers only implement reads. Route selected changes to
// the vendor with the same credential, not through a second public service.
import { bearer, choice, int, list, object, text, write } from "./operations.mjs";

const title = text("Deal title", 255);
const name = text("Name", 255);
const pipedrive = {
  base: "https://api.pipedrive.com/api/v2", headers: { "x-api-token": "{token}" },
  operations: [
    write("create-organization", "Add a CRM organization.", "POST", "/organizations", { name }),
    write("rename-organization", "Rename a CRM organization.", "PATCH", "/organizations/{organizationId}", { organizationId: int(), name }),
    write("create-person", "Create a contact, optionally at an organization.", "POST", "/persons", { name, "org_id?": int(), "emails?": list(object({ value: text("Email address", 254), label: choice("work", "home", "other") }), 3) }),
    write("update-person", "Update a contact name or company.", "PATCH", "/persons/{personId}", { personId: int(), name, "org_id?": int() }),
    write("create-deal", "Open a deal linked to a person or organization.", "POST", "/deals", { title, "person_id?": int(), "org_id?": int(), "stage_id?": int() }),
    write("rename-deal", "Change a deal title.", "PATCH", "/deals/{dealId}", { dealId: int(), title }),
    write("move-deal", "Move a deal to another stage.", "PATCH", "/deals/{dealId}", { dealId: int(), stage_id: int() }),
    write("create-activity", "Schedule a follow-up for a deal.", "POST", "/activities", { deal_id: int(), subject: text("Subject"), type: choice("task", "call", "meeting"), "due_date?": text("YYYY-MM-DD", 10) }),
  ],
};

const uuid = { type: "string", pattern: "^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$", examples: ["11111111-1111-1111-1111-111111111111"] };
const plan = { planId: { ...uuid, description: "Explicit plan UUID from ynab_list_plans" } };
const ynab = {
  base: "https://api.ynab.com/v1", headers: bearer,
  operations: [
    write("ynab_rename_payee", "Rename a payee in one plan.", "PATCH", "/plans/{planId}/payees/{payeeId}",
      { ...plan, payeeId: uuid, name }, ({ name }) => ({ payee: { name } })),
    write("ynab_rename_category", "Rename a budget category.", "PATCH", "/plans/{planId}/categories/{categoryId}",
      { ...plan, categoryId: uuid, name }, ({ name }) => ({ category: { name } })),
    write("ynab_set_category_note", "Replace a category note.", "PATCH", "/plans/{planId}/categories/{categoryId}",
      { ...plan, categoryId: uuid, note: text("Note", 1000) }, ({ note }) => ({ category: { note } })),
    write("ynab_set_month_budget", "Set the amount assigned to a category in milliunits (1000 = one currency unit). Does not transfer funds.", "PATCH",
      "/plans/{planId}/months/{month}/categories/{categoryId}", { ...plan, categoryId: uuid,
        month: { type: "string", pattern: "^20[0-9]{2}-(0[1-9]|1[012])-01$", examples: ["2026-12-01"] }, budgeted: int(0) },
      ({ budgeted }) => ({ category: { budgeted } })),
  ],
};

const term = { ...text("A single term", 255), pattern: "^[^\\t\\n\\r]+$" };
const words = {
  source_lang: text("Source language code, e.g. en", 7), target_lang: text("Target language code, e.g. de", 7),
  terms: list(object({ source: term, target: term })),
};
function dictionary({ source_lang, target_lang, terms }) {
  return { source_lang, target_lang, entries_format: "tsv", entries: terms.map(t => `${t.source}\t${t.target}`).join("\n") };
}
const deepl = {
  base: "https://api.deepl.com/v3", headers: { Authorization: "DeepL-Auth-Key {token}" },
  operations: [
    write("create-glossary", "Create a multilingual glossary with one dictionary.", "POST", "/glossaries", { name, ...words },
      args => ({ name: args.name, dictionaries: [dictionary(args)] })),
    write("rename-glossary", "Rename a glossary.", "PATCH", "/glossaries/{glossaryId}", { glossaryId: uuid, name }),
    write("update-glossary-terms", "Add or replace the listed translations in a glossary.", "PATCH", "/glossaries/{glossaryId}",
      { glossaryId: uuid, ...words }, args => ({ dictionaries: [dictionary(args)] })),
  ],
};

export function vendorActions(id, token) {
  if (id === "deepl") return token?.endsWith(":fx") ? { ...deepl, base: "https://api-free.deepl.com/v3" } : deepl;
  if (id === "ynab") return ynab;
  if (id === "pipedrive") return pipedrive;
}
