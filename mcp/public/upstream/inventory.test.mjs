import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import catalog from "./catalog.json" with { type: "json" };
import probes from "./probes.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };
import lock from "./package-lock.json" with { type: "json" };
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { confirmCost, definition, resultText } from "./policy.mjs";
import { isProblem, problems } from "../problems.mjs";
import { vendorActions } from "../business/vendor-actions.mjs";
import additions from "./test/inventory.json" with { type: "json" };

const root = import.meta.dirname;
const args = ["--import", join(root, "test/offline.mjs"), join(root, pkg.main)];
const forbidden = {
  notion: "API-dispatch", todoist: "execute", gitlab: "gitlab_api_request", supabase: "confirm_cost",
  context7: "fetch", brave_search: "brave_call", tavily: "tavily_call", perplexity: "perplexity_call",
};

// Named exclusions make upgrades fail review if a kit adds a capability.
// Supabase docs requires a network call just to list tools, so it is not
// selected. Cost confirmation is private to the approved creation operation.
// The two Xero tracking creation handlers don't await tenant authentication.
const excluded = {
  ...Object.fromEntries(Object.entries(additions).map(([id, row]) => [id, row.excluded])),
  supabase: ["confirm_cost", "submit_feedback", "delete_feedback"],
  gitlab: [
    "get_pipeline_variables", "list_pipeline_triggers", "get_pipeline_trigger", "create_pipeline_trigger", "trigger_pipeline",
    "get_pipeline_schedule", "get_pipeline_schedule_variable", "create_pipeline_schedule_variable", "update_pipeline_schedule_variable",
    "download_job_artifacts", "upload_markdown", "download_attachment", "download_release_asset", "list_webhooks", "create_webhook",
    "update_webhook", "list_webhook_events", "get_webhook_event", "list_project_variables", "get_project_variable", "create_project_variable",
    "update_project_variable", "list_group_variables", "get_group_variable", "create_group_variable", "update_group_variable", "orbit_query", "discover_tools",
  ],
};

function fixtureToken(id) {
  return ({ sendgrid: 'SG.', klaviyo: 'pk_' }[id] ?? '') + `dummy-${id}`;
}

const uid = "11111111-2222-4333-a444-555555555555";
const email = "fixture@example.invalid";
const line = { description: "Services", quantity: 2, unitAmount: 10, accountCode: "200", taxType: "NONE" };
const timesheetLine = { earningsRateID: uid, date: "2026-01-01", numberOfUnits: 8 };
const journal = { narration: "Correction", manualJournalLines: [{ lineAmount: 5, accountCode: "200" }, { lineAmount: -5, accountCode: "300" }] };
const rr = { id_or_name: "example.invalid", rr_name: "www", rr_type: "A" };
const resource = { id: "tag1", resourceType: "POD", resourceId: "pod1" };
const tag = { tag_id: "tag1", resource_type: "list", resource_id: "list1" };
const campaign = { name: "News", audiences: { included: ["list1"] }, message: { subject: "News", from_email: email, from_label: "News" } };
const version = { template_id: "d-123", name: "News", subject: "News", html_content: "<p>Hi</p>" };
const record = { name: "articles", namespace: "news", records: [{ id: "r1", chunk_text: "Example" }] };
const rename = { id: "resource1", body: { name: "archive" } };
const metadata = { id: 42, body: { name: "staging" } };
const protect = { id: 42, body: { delete: true } };

const lookups = {
  axiom: { getDatasetInfoAndSchema: { dataset: "app-logs" } },
  firecrawl: { firecrawl_credit_usage: { view: "current" }, firecrawl_find_tools: { query: "news" } },
  hetzner_cloud: { hcloud_get_zone_rrset: rr, hcloud_list_firewalls: { per_page: 3 } },
  klaviyo: { klaviyo_templates_render: { template_id: "t1" } },
  linkup: { "linkup-get-research": { id: "research-1" } },
  nasa: { nasa_cmr: { keyword: "cloud", limit: 5 }, jpl_sentry: { limit: 5 }, nasa_trek_layers: { body: "moon" } },
  pinecone: {
    "search-records": { name: "articles", namespace: "news", query: { topK: 3, inputs: { text: "cloud" } } },
    "search-document-index": { name: "articles", scoreBy: [{ type: "text", fields: ["title"], query: "cloud" }], includeFields: ["title"] },
    "rerank-documents": { model: "pinecone-rerank-v0", query: "cloud", documents: ["blue", "white"] },
  },
  rollbar: { "get-version": { version: "v1.2.3", environment: "prod" } },
  runpod: { "list-pods": { limit: 5 }, "endpoint-health": { endpointId: "ep1" } },
  sendgrid: { get_message_details: { msg_id: "msg.123" }, get_ip_address: { ip_address: "192.0.2.1" } },
  shadcn_ui: { get_component_metadata: { componentName: "button" } },
  tailwind_css: { generate_color_palette: { baseColor: "#abcdef", name: "fixture" } },
  voltagent: { list_voltagent_docs: {} },
};

// Independent write inventory: a downgrade to read or a move back to the
// exclusion list should fail even though the installed names still match.
const actions = {
  pipedrive: {
    "create-organization": { name: "Example" }, "rename-organization": { organizationId: 1, name: "Example" },
    "create-person": { name: "Example", emails: [{ label: "work", value: email }] }, "update-person": { personId: 1, name: "New" },
    "create-deal": { title: "New" }, "rename-deal": { dealId: 1, title: "New" }, "move-deal": { dealId: 1, stage_id: 2 },
    "create-activity": { subject: "Review", type: "task", deal_id: 1 },
  },
  ynab: {
    ynab_rename_payee: { planId: uid, payeeId: uid, name: "Example" }, ynab_rename_category: { planId: uid, categoryId: uid, name: "New" },
    ynab_set_category_note: { planId: uid, categoryId: uid, note: "Review" },
    ynab_set_month_budget: { planId: uid, categoryId: uid, month: "2026-12-01", budgeted: 1000 },
  },
  deepl: {
    "create-glossary": { name: "New", source_lang: "en", target_lang: "de", terms: [{ source: "red", target: "rot" }] },
    "rename-glossary": { glossaryId: uid, name: "New" },
    "update-glossary-terms": { glossaryId: uid, source_lang: "en", target_lang: "de", terms: [{ source: "red", target: "rot" }] },
  },
  hetzner_cloud: {
    hcloud_update_server: metadata, hcloud_update_volume: metadata, hcloud_update_network: metadata,
    hcloud_update_image: { id: 42, body: { description: "Staging" } }, hcloud_update_primary_ip: metadata,
    hcloud_update_floating_ip: metadata, hcloud_update_load_balancer: metadata, hcloud_update_firewall: metadata,
    hcloud_update_zone: { id_or_name: "example.invalid", body: { labels: { env: "dev" } } },
    hcloud_update_zone_rrset: { ...rr, body: { labels: { env: "dev" } } },
    hcloud_create_placement_group: { body: { name: "staging", type: "spread" } }, hcloud_update_placement_group: metadata,
    hcloud_server_add_to_placement_group_action: { id: 42, body: { placement_group: 7 } },
    hcloud_server_remove_from_placement_group_action: { id: 42 }, hcloud_server_poweron_action: { id: 42 },
    hcloud_server_shutdown_action: { id: 42 }, hcloud_server_reboot_action: { id: 42 },
    hcloud_apply_firewall_to_server: { server_id: 42, firewall_id: 7 },
    hcloud_load_balancer_change_algorithm_action: { id: 42, body: { type: "round_robin" } },
    hcloud_floating_ip_change_protection_action: protect, hcloud_primary_ip_change_protection_action: protect,
    hcloud_image_change_protection_action: protect, hcloud_server_change_protection_action: protect,
    hcloud_load_balancer_change_protection_action: protect, hcloud_network_change_protection_action: protect,
    hcloud_volume_change_protection_action: protect, hcloud_zone_change_protection_action: { id_or_name: "example.invalid", body: { delete: true } },
    hcloud_zone_rrset_change_protection_action: { ...rr, body: { change: true } }, hcloud_zone_rrset_change_ttl_action: { ...rr, body: { ttl: 600 } },
  },
  klaviyo: {
    klaviyo_profiles_create: { email }, klaviyo_profiles_update: { profile_id: "profile1", first_name: "Test" },
    klaviyo_profiles_upsert: { email, location: { city: "London" } },
    klaviyo_profiles_unsubscribe: { list_id: "list1", profiles: [{ email }] }, klaviyo_profiles_suppress: { profiles: [{ email }] },
    klaviyo_lists_create: { name: "News" }, klaviyo_lists_update: { list_id: "list1", name: "News" },
    klaviyo_lists_add_profiles: { list_id: "list1", profile_ids: ["profile1"] }, klaviyo_lists_remove_profiles: { list_id: "list1", profile_ids: ["profile1"] },
    klaviyo_campaigns_create: campaign, klaviyo_campaigns_update: { campaign_id: "c1", name: "News" },
    klaviyo_campaigns_delete: { campaign_id: "c1" }, klaviyo_campaigns_clone: { campaign_id: "c1", new_name: "Copy" },
    klaviyo_campaigns_cancel_send: { send_job_id: "j1" }, klaviyo_campaigns_estimate_recipients: { campaign_id: "c1" },
    klaviyo_campaigns_update_message: { message_id: "m1", subject: "News" },
    klaviyo_campaigns_assign_template: { message_id: "m1", template_id: "t1" }, klaviyo_segments_update: { segment_id: "s1", name: "News" },
    klaviyo_templates_create: { name: "News", html: "<p>News</p>", editor_type: "CODE" },
    klaviyo_templates_update: { template_id: "t1", text: "Updated" }, klaviyo_templates_clone: { template_id: "t1", new_name: "Copy" },
    klaviyo_flows_update: { flow_id: "f1", status: "draft" }, klaviyo_flow_actions_update: { action_id: "a1", status: "draft" },
    klaviyo_tags_create: { name: "News" }, klaviyo_tags_update: { tag_id: "tag1", name: "News" },
    klaviyo_tag_groups_create: { name: "News" }, klaviyo_tag_groups_update: { tag_group_id: "g1", name: "News" },
    klaviyo_tags_add_to_resource: tag, klaviyo_tags_remove_from_resource: tag,
  },
  pinecone: {
    "upsert-records": record, "upsert-documents": { name: "articles", documents: [{ _id: "d1", text: "News" }] },
  },
  rollbar: { "update-item": { itemId: 42, status: "resolved", level: "info" } },
  runpod: {
    "create-tag": { body: { key: "env", value: "dev" } }, "update-tag": { id: "tag1", body: { value: "test" } },
    "attach-tag-resource": resource, "detach-tag-resource": resource, "create-cost-center": { body: { value: "dev" } },
    "update-cost-center": { id: "cc1", body: { value: "test" } }, "delete-cost-center": { id: "cc1" },
    "attach-cost-center-resource": resource, "detach-cost-center-resource": resource, "update-cluster": rename,
    "update-global-volume": rename, "update-network-volume": rename, "update-external-volume": rename,
    "cancel-job": { endpointId: "ep1", jobId: "job1" }, "delete-queued-pod": { id: "q1" }, "pod-action": { id: "p1", body: { action: "stop" } },
  },
  sendgrid: {
    create_email_list: { name: "News" }, update_email_list: { list_id: uid, name: "News" },
    create_contact: { contacts: [{ email }] }, create_contact_with_lists: { contacts: [{ email }], list_ids: [uid] },
    update_contact: { contacts: [{ id: uid, first_name: "Test" }] }, remove_contact_from_lists: { list_id: uid, contact_ids: [uid] },
    delete_contact: { contact_ids: [uid] }, create_custom_field: { name: "Region", field_type: "Text" },
    update_custom_field: { field_id: "f1", name: "Region" }, update_segment: { segment_id: uid, name: "West" },
    update_automation_settings: { automation_id: uid, status: "paused" }, update_automation_step: { automation_id: uid, step_id: uid, step_status: "paused" },
    create_template: { name: "News" }, update_template: { template_id: "d-123", name: "News" }, create_template_version: version,
    create_design: { name: "News", html_content: "<p>Hi</p>" }, update_design: { id: uid, name: "Draft" },
    duplicate_design: { id: uid, name: "Copy" }, duplicate_prebuilt_design: { id: uid, name: "Copy" },
    create_suppression_group: { name: "News", description: "Monthly updates" }, update_suppression_group: { group_id: 1, name: "News" },
    add_group_suppressions: { group_id: 1, recipient_emails: [email] }, add_global_suppression: { recipient_emails: [email] },
  },
  xero: {
    "create-contact": { name: "Demo", email }, "update-contact": { contactId: uid, name: "Demo", address: { addressLine1: "Office" } },
    "create-item": { name: "Services", code: "SVC", salesDetails: { unitPrice: 10 } }, "update-item": { itemId: uid, name: "Services", code: "SVC" },
    "create-invoice": { contactId: uid, type: "ACCREC", lineItems: [line] }, "update-invoice": { invoiceId: uid, reference: "Ref" },
    "create-quote": { contactId: uid, lineItems: [line] }, "update-quote": { quoteId: uid, terms: "30 days" },
    "create-credit-note": { contactId: uid, lineItems: [line] }, "update-credit-note": { creditNoteId: uid, reference: "Ref" },
    "create-manual-journal": journal, "update-manual-journal": { ...journal, manualJournalID: uid, status: "DRAFT" },
    "update-tracking-category": { trackingCategoryId: uid, name: "Country" },
    "update-tracking-options": { trackingCategoryId: uid, options: [{ trackingOptionId: uid, name: "East" }] },
    "create-timesheet": { employeeID: uid, payrollCalendarID: uid, startDate: "2026-01-01", endDate: "2026-01-07", timesheetLines: [timesheetLine] },
    "add-timesheet-line": { timesheetID: uid, timesheetLine }, "update-timesheet-line": { timesheetID: uid, timesheetLineID: uid, timesheetLine },
  },
};

for (const addon of catalog) test(`${addon.id}: every installed tool has a permission decision`, { timeout: 45_000 }, async t => {
  const client = new Client({ name: "inventory-audit", version: "1" });
  t.after(() => client.close());
  const features = addon.id === "supabase" ? ["--features=account,database,debugging,development,functions,branching,storage,notebooks,feedback"] : [];
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--import", join(root, "test/offline.mjs"), join(root, addon.entry), ...features],
    cwd: join(root, "test"), stderr: "ignore",
    env: { HOME: "", GITLAB_DISABLE_VERSION_CHECK: "true", GITLAB_TOOLSETS: "all",
      ...(addon.id === 'weather' && { ENABLED_TOOLS: 'full' }),
      ...(addon.secretEnv && { [addon.secretEnv]: fixtureToken(addon.id) }) },
  }));
  const result = await client.listTools();
  assert.equal(result.nextCursor, undefined, "New provider pagination requires review");
  // A package cannot silently take over one of our direct vendor routes.
  const operations = [...result.tools, ...vendorActions(addon.id)?.operations ?? []];
  assert.deepEqual(operations.map(t => t.name).sort(), [...addon.tools, ...addon.writes ?? [], ...excluded[addon.id] ?? []].sort());
  if (additions[addon.id]) {
    const samples = actions[addon.id] ?? {};
    assert.deepEqual(Object.keys(samples).sort(), [...addon.writes ?? []].sort());
    const validator = new AjvJsonSchemaValidator();
    for (const [name, sample] of Object.entries({ ...samples, ...lookups[addon.id] })) {
      const item = operations.find(t => t.name === name);
      const write = Object.hasOwn(samples, name);
      if (!write) assert.ok(addon.tools.includes(name), name);
      const { parse } = definition(addon.id, item, write);
      const fields = parse(sample);
      assert.ok(validator.getValidator(item.inputSchema)(fields).valid, name);
      if (item.inputSchema.properties.wait) assert.equal(fields.wait, false);
      if (name.endsWith("manual-journal")) assert.equal(fields.status, "DRAFT");
      if (name === "create_template_version") assert.equal(fields.active, 0);
    }
  }
});
const invalid = {
  notion: [["API-post-search", { query: "docs", filter: { url: "https://example.invalid" } }],
    ["API-post-search", { query: '{"headers":{"Authorization":"mine"}}' }], ["API-retrieve-a-page", { page_id: "../users/me" }]],
  todoist: [["find-sections", { projectId: "https://example.invalid" }]],
  gitlab: [["get_issue", { project_id: "1", issue_iid: "2%2fnotes" }], ["list_commits", { project_id: "1", path: "package.json" }]],
  supabase: [["get_project", { id: ".." }]],
  context7: [["query-docs", { libraryId: "/org/../lib", query: "example" }]],
  brave_search: [["brave_web_search", { query: "docs", goggles: ["https://example.invalid"] }]],
  tavily: [["tavily_search", { query: "docs", api_key: "mine" }], ["tavily_crawl", { url: "file:///etc/hosts" }]],
  perplexity: [["perplexity_search", { query: "docs", headers: { Authorization: "mine" } }], ["perplexity_context", { urls: ["http://127.0.0.1/"] }]],
  axiom: [["getDatasetInfoAndSchema", { dataset: "../users" }]],
  firecrawl: [["firecrawl_search", { query: "fixture", scrapeOptions: { headers: { x: "raw" } } }],
    ["firecrawl_credit_usage", { byApiKey: true }], ["firecrawl_find_tools", { urls: ["https://example.invalid"] }]],
  linkup: [["linkup-get-research", { id: "a%2fb" }]],
  nasa: [["nasa_cmr", { response_mode: "raw" }], ["jpl_scout", { file: "mpc", limit: 1 }], ["jpl_sentry", { limit: 51 }]],
  shadcn_ui: [["get_component", { componentName: "../private" }], ["get_component_metadata", { componentName: "../private" }]],
  tailwind_css: [["generate_color_palette", { baseColor: "#ffffff", name: "x", shades: Array(13).fill(100) }]],
  voltagent: [["list_voltagent_docs", { section: ".." }], ["search_voltagent_docs", { section: "../", query: "file" }]],
  hetzner_cloud: [
    ["hcloud_get_zone_rrset", { ...rr, rr_name: "../records" }], ["hcloud_get_zone_rrset", { ...rr, rr_type: "TXT" }],
    ["hcloud_list_firewalls", { auto_paginate: true }], ["hcloud_get_certificate_action", { id: 1, action_id: 2, wait: true }],
    ["hcloud_update_server", { id: 42, body: { user_data: "no", name: "web" } }],
    ["hcloud_update_server", { id: 42, body: { labels: { env: "prod" } } }],
    ["hcloud_update_network", { id: 42, body: { expose_routes_to_vswitch: true } }],
    ["hcloud_update_volume", { id: 42, body: { labels: { password: "bad" } } }],
    ["hcloud_update_image", { id: 42, body: { type: "snapshot" } }],
    ["hcloud_server_change_protection_action", { id: 42, body: { delete: false } }],
    ["hcloud_server_reboot_action", { id: 42, wait: true }], ["hcloud_apply_firewall_to_server", { server_id: 42, firewall_name: "all" }],
    ["hcloud_zone_rrset_change_ttl_action", { ...rr, body: { ttl: null } }],
  ],
  klaviyo: [
    ["klaviyo_metrics_list", { fetch_all: true }], ["klaviyo_profiles_get", { profile_id: "../lists" }],
    ["klaviyo_profiles_create", { first_name: "test" }], ["klaviyo_profiles_create", { email, properties: { url: "hi" } }],
    ["klaviyo_profiles_update", { profile_id: "p1", location: { headers: {} } }],
    ["klaviyo_profiles_suppress", { profiles: [{ email }, { email }] }], ["klaviyo_lists_add_profiles", { list_id: "l1", profile_ids: ["one", "two"] }],
    ["klaviyo_campaigns_create", { ...campaign, send_strategy: { method: "immediate" } }],
    ["klaviyo_campaigns_create", { ...campaign, audiences: { included: ["a?b"] } }],
    ["klaviyo_campaigns_update", { campaign_id: "c1", tracking_options: {} }], ["klaviyo_flow_actions_update", { action_id: "a1", status: "live" }],
    ["klaviyo_segments_update", { segment_id: "s1", definition: {} }], ["klaviyo_templates_render", { template_id: "t1", context: { x: 1 } }],
    ["klaviyo_templates_update", { template_id: "t1", html: "<img src='https://example.invalid'>" }],
  ],
  pinecone: [
    ["list-indexes", { llm_provider: "private" }], ["upsert-records", { ...record, namespace: "../admin" }],
    ["upsert-records", { ...record, records: [...record.records, ...record.records] }],
    ["upsert-records", { ...record, records: [{ id: "a", _id: "b", text: "hi" }] }],
    ["upsert-records", { ...record, records: [{ id: "a", text: "hi", token: "private" }] }],
    ["upsert-documents", { name: "idx", documents: [{ _id: "a", text: { url: "remote" } }] }],
    ["search-records", { name: "idx", namespace: "all", query: { topK: 100, inputs: { text: "test" } } }],
    ["search-document-index", { name: "idx", scoreBy: [{ type: "query_string", query: "*", fields: ["title"] }], includeFields: ["title"] }],
    ["rerank-documents", { model: "pinecone-rerank-v0", documents: ["test"], query: "test", options: { topN: 2 } }],
  ],
  rollbar: [["get-version", { version: "../items" }], ["get-item-details", { counter: 1, max_tokens: 500 }],
    ["update-item", { itemId: 1 }], ["update-item", { itemId: -1, status: "resolved" }], ["update-item", { itemId: 1, teamId: 0 }]],
  runpod: [
    ["get-cost-center", { id: "a?query=x" }], ["list-pods", { includeConfig: true }], ["get-pod", { id: "../secret" }],
    ["create-tag", { body: { key: "env", value: "dev", resources: [] } }], ["attach-tag-resource", { ...resource, resourceId: "../pod" }],
    ["update-network-volume", { ...rename, body: { size: 40 } }], ["update-cluster", { ...rename, body: { env: {} } }],
    ["pod-action", { id: "p1", body: { action: "start" } }], ["pod-action", { id: "p1", body: { action: "terminate" } }],
    ["cancel-job", { endpointId: "ep1", jobId: "*" }],
  ],
  sendgrid: [
    ["get_message_details", { msg_id: "../users" }], ["get_ip_address", { ip_address: "../pools" }],
    ["create_contact", { contacts: [{ email }, { email }] }], ["create_contact", { contacts: [{ email, custom_fields: { x: 1 } }] }],
    ["update_contact", { contacts: [{ id: uid }] }], ["create_contact_with_lists", { contacts: [{ email }], list_ids: [uid, uid] }],
    ["delete_contact", { contact_ids: ["1&delete_all_contacts=true"] }], ["delete_contact", { contact_ids: ["a,b"] }],
    ["update_segment", { segment_id: uid, query_dsl: "all" }], ["update_automation_settings", { automation_id: uid, status: "active" }],
    ["create_template_version", { ...version, active: 1 }], ["update_design", { id: uid, html_content: "<script>alert(1)</script>" }],
    ["add_global_suppression", { recipient_emails: [email, email] }], ["add_group_suppressions", { group_id: 1, recipient_emails: ["a,b@c.com"] }],
  ],
  xero: [
    ["create-contact", { name: " " }], ["update-contact", { contactId: "../payments", name: "test" }],
    ["create-invoice", { contactId: uid, type: "ACCREC", lineItems: [{ ...line, status: "AUTHORISED" }] }],
    ["create-invoice", { contactId: uid, type: "ACCREC", lineItems: [{ ...line, tracking: [{ trackingCategoryID: "../tracking", name: "a", option: "b" }] }] }],
    ["create-quote", { contactId: uid, lineItems: Array(21).fill(line) }], ["update-invoice", { invoiceId: uid }],
    ["create-manual-journal", { ...journal, status: "POSTED" }], ["create-manual-journal", { ...journal, url: "https://example.invalid" }],
    ["create-manual-journal", { ...journal, manualJournalLines: Array(2).fill(journal.manualJournalLines[0]) }],
    ["add-timesheet-line", { timesheetID: uid, timesheetLine: { ...timesheetLine, numberOfUnits: 25 } }],
    ["create-timesheet", { ...actions.xero["create-timesheet"], startDate: "2026-01-02" }],
    ["update-tracking-options", { trackingCategoryId: uid, options: [{ trackingOptionId: "../other", name: "East" }] }],
  ],
  yahoo_finance: [["yahoo_get_stock_info", { ticker: "../private" }]],
};

test("the catalog is a closed set of pinned npm executables with reviewed licenses", () => {
  assert.equal(catalog.length, 38);
  assert.deepEqual(catalog.map(a => a.id).sort(), [...Object.keys(forbidden), ...Object.keys(additions)].sort());
  assert.deepEqual(lock.packages[""].dependencies, pkg.dependencies);
  const notices = readFileSync(join(root, "THIRD_PARTY_NOTICES.txt"), "utf8");
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.equal(version, lock.packages[`node_modules/${name}`].version);
    assert.ok(notices.includes(`${name}@${version}`), name);
  }
  const licenses = new Set([
    "MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0", "Unlicense", "Python-2.0",
    "0BSD", "BlueOak-1.0.0", "(MIT OR CC0-1.0)", "(MPL-2.0 OR Apache-2.0)",
  ]);
  for (const [path, info] of Object.entries(lock.packages)) {
    if (!path) continue;
    assert.match(info.resolved, /^https:\/\/registry\.npmjs\.org\//, path);
    assert.match(info.integrity, /^sha512-/, path);
    const publicDomain = path === 'node_modules/uri-templates' && info.version === '0.2.0' &&
      info.license === 'http://geraintluff.github.io/tv4/LICENSE.txt';
    assert.ok(licenses.has(info.license) || publicDomain, `${path}: ${info.license}`);
    assert.ok(!info.hasInstallScript, path);
  }
  for (const addon of catalog) {
    assert.deepEqual(Object.keys(addon).filter(k => k !== "writes").sort(), ["id", "name", "category", "description", "help", "url", "tools", "secretEnv", "entry", "source"].sort());
    assert.match(addon.id, /^[a-z0-9_]+$/);
    assert.match(addon.secretEnv, /^(?:[A-Z][A-Z0-9_]*)?$/);
    assert.equal(new URL(addon.url).protocol, "https:");
    assert.equal(new URL(addon.source).protocol, "https:");
    assert.ok(addon.name && addon.category && addon.help && addon.description && addon.tools.length);
    const all = addon.tools.concat(addon.writes ?? []);
    assert.equal(new Set(all).size, all.length);
    const name = Object.keys(pkg.dependencies).find(name => addon.entry.startsWith(`node_modules/${name}/`));
    assert.ok(name, addon.entry);
    const dir = join(root, "node_modules", name);
    const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    assert.equal(meta.version, pkg.dependencies[name]);
    const bins = typeof meta.bin === 'string' ? [meta.bin] : Object.values(meta.bin);
    assert.ok(bins.some(bin => join(dir, bin) === realpathSync(join(root, addon.entry))), addon.entry);
    assert.ok(["MIT", "Apache-2.0", "ISC"].includes(meta.license));
    const copyright = { clarity: 'Copyright (c) Microsoft Corporation.', voltagent: 'Copyright (c) 2025 VoltAgent Inc.' }[addon.id];
    if (copyright) assert.ok(notices.includes(copyright));
    else {
      const notice = readFileSync(join(dir, name === "tavily-mcp" ? "LICENCE" : "LICENSE"), "utf8");
      assert.match(notice, { MIT: /Permission is hereby granted/i, ISC: /Permission to use/i, 'Apache-2.0': /Apache License/ }[meta.license]);
    }
  }
  for (const [id, probe] of Object.entries(probes)) {
    assert.ok(catalog.find(a => a.id === id)?.secretEnv);
    assert.equal(new URL(probe.url).protocol, "https:");
    assert.ok(!probe.url.includes("{token}"));
    assert.ok(Object.values(probe.headers).some(value => /^(Bearer )?\{token\}$/.test(value)));
  }
});

test("Notion POST exceptions are only the two reviewed query routes", () => {
  const { paths } = JSON.parse(readFileSync(join(root, "node_modules/@notionhq/notion-mcp-server/scripts/notion-openapi.json"), "utf8"));
  const exposed = Object.entries(paths).flatMap(([path, methods]) => Object.entries(methods)
    .filter(([verb, op]) => verb !== "get" && catalog.find(a => a.id === "notion").tools.includes(`API-${op.operationId}`))
    .map(([verb, op]) => [verb, path, op.operationId]));
  assert.deepEqual(exposed, [
    ["post", "/v1/search", "post-search"],
    ["post", "/v1/data_sources/{data_source_id}/query", "query-data-source"],
  ]);
});

test("unknown IDs, missing credentials and header injection fail before launch", () => {
  for (const [id, token] of [["../notion", "dummy"], ["constructor", "dummy"], ["notion", ""], ["notion", "dummy\r\nheader"]]) {
    const result = spawnSync(process.execPath, args, {
      env: { FLATCLAW_ADDON: id, ADDON_TOKEN: token, NOTION_TOKEN: "must-not-inherit" },
      encoding: "utf8", timeout: 10_000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /FLATCLAW_ADDON|ADDON_TOKEN/);
    assert.doesNotMatch(result.stderr, /must-not-inherit|dummy/);
  }
});

for (const addon of catalog) for (const write of addon.writes ? [false, true] : [false]) {
  test(`${addon.id} ${write ? "read/write" : "read"}: exact offline stdio inventory and restricted dispatch`, { timeout: 60_000 }, async t => {
    const client = new Client({ name: "offline-preflight", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath, args, cwd: join(root, "test"), stderr: "pipe",
      env: {
        FLATCLAW_ADDON: addon.id, ...(addon.secretEnv && { ADDON_TOKEN: fixtureToken(addon.id) }),
        ...(write && { FLATCLAW_ADDON_MODE: "write" }),
        PERPLEXITY_BASE_URL: "must-not-inherit", BRAVE_API_KEY_FILE: "must-not-inherit", HOME: "must-not-inherit",
        GITLAB_API_URL: "must-not-inherit", NOTION_TOKEN: "must-not-inherit", CONTEXT7_API_KEY: "must-not-inherit",
      },
    });
    let errors = "";
    transport.stderr.on("data", chunk => { errors += chunk; });
    t.after(async () => {
      await client.close();
      assert.equal(errors, "");
    });
    await client.connect(transport);
    assert.deepEqual(Object.keys(client.getServerCapabilities()), ["tools"]);
    const inventory = await client.listTools();
    assert.equal(inventory.nextCursor, undefined);
    assert.deepEqual(inventory.tools.map(tool => tool.name), write ? addon.tools.concat(addon.writes) : addon.tools);
    const validator = new AjvJsonSchemaValidator();
    if (additions[addon.id]) {
      const sample = additions[addon.id].sample;
      assert.ok(validator.getValidator(inventory.tools[0].inputSchema)(sample).valid, addon.id);
      if (addon.writes) assert.ok(addon.secretEnv, addon.id);
      assert.ok(!JSON.stringify(inventory).includes(fixtureToken(addon.id)));
    }
    for (const { name, inputSchema, annotations } of inventory.tools) {
      assert.equal(annotations.readOnlyHint, addon.tools.includes(name));
      assert.equal(annotations.destructiveHint, !addon.tools.includes(name));
      assert.equal(inputSchema.additionalProperties, false);
      assert.doesNotThrow(() => validator.getValidator(inputSchema), name);
      for (const field of Object.keys(inputSchema.properties)) assert.doesNotMatch(field, /^(path|local_path|file_path|api_key|token|endpoint|headers|proxy|goggles|jmespath)$/i);
      const rejected = await client.callTool({ name, arguments: { endpoint: "https://example.invalid" } });
      // The model learns which argument the tool does not take, never the value it sent.
      const said = rejected.content[0].text;
      assert.ok(rejected.isError && isProblem(said) && said.startsWith(`${problems.arguments} Details: unknown argument endpoint`), name);
      assert.doesNotMatch(said, /example\.invalid/, name);
    }
    for (const [name, input] of invalid[addon.id] ?? []) {
      if (!write && addon.writes?.includes(name)) continue;
      const rejected = await client.callTool({ name, arguments: input });
      const said = rejected.content[0].text;
      assert.ok(rejected.isError && isProblem(said) && said.startsWith(problems.arguments), name);
      assert.doesNotMatch(said, /example\.invalid/, name);
    }
    for (const name of [forbidden[addon.id] ?? 'raw_request', ...excluded[addon.id] ?? [], "constructor", "__proto__", ...(write ? [] : addon.writes ?? [])]) {
      const rejected = await client.callTool({ name, arguments: Object.hasOwn(actions[addon.id] ?? {}, name) ? actions[addon.id][name] : {} });
      assert.equal(rejected.isError, true);
      assert.equal(rejected.content[0].text, "Tool not allowed");
    }
    if (write) {
      const name = {
        pipedrive: "move-deal", ynab: "ynab_set_month_budget", deepl: "create-glossary",
        sendgrid: "create_template_version", hetzner_cloud: "hcloud_update_server", klaviyo: "klaviyo_lists_create",
        rollbar: "update-item", runpod: "create-tag", pinecone: "upsert-records", xero: "create-contact",
      }[addon.id];
      if (name) {
        const response = await client.callTool({ name, arguments: actions[addon.id][name] });
        assert.deepEqual(response.content, [{ type: "text", text: "Action completed." }]);
      }
      if (addon.id === "xero") {
        const failed = await client.callTool({ name, arguments: { name: "Fail" } });
        assert.ok(failed.isError && isProblem(failed.content[0].text));
        assert.doesNotMatch(JSON.stringify(failed), /Private failure|dummy-xero/);
      }
    }
    if (addon.id === "rollbar") {
      const response = await client.callTool({ name: "get-item-details", arguments: { counter: 7 } });
      assert.deepEqual(JSON.parse(response.content[0].text), { id: 42, counter: 7, status: "active" });
    }
    if (addon.id === "runpod") {
      const response = await client.callTool({ name: "get-pod", arguments: { id: "p1" } });
      assert.deepEqual(JSON.parse(response.content[0].text), { id: "p1", name: "staging" });
    }
    if (addon.id === "voltagent" || addon.id === "tailwind_css") {
      const local = addon.id === "voltagent" ? { name: "search_voltagent_docs", arguments: { query: "agent" } }
        : { name: "generate_component_template", arguments: { componentType: "card" } };
      const response = await client.callTool(local);
      assert.ok(!response.isError && response.content[0].text.length > 5, addon.id);
    }
    if (['time', 'ant_design', 'voltagent'].includes(addon.id)) {
      const response = await client.callTool({ name: addon.tools[0], arguments: additions[addon.id].sample });
      assert.ok(!response.isError && response.content[0].text.length > 5, addon.id);
    }
    if (addon.id === "perplexity" || addon.id === "tavily") {
      const response = await client.callTool({ name: addon.tools[0], arguments: { query: "fixture" } });
      assert.match(response.content[0].text, /Offline result/);
      assert.doesNotMatch(JSON.stringify(response), /dummy-/);
    }
    if (addon.id === "perplexity") {
      const failed = await client.callTool({ name: "perplexity_search", arguments: { query: "fail" } });
      assert.equal(failed.isError, true);
      assert.ok(isProblem(failed.content[0].text));
      assert.doesNotMatch(JSON.stringify(failed), /Private failure|dummy-perplexity/);
    }
  });
}

test("resource projection drops configuration and fails closed if provider shape changes", () => {
  const page = { pods: [{ id: "p1", env: { PASSWORD: "private" }, name: { nested: "private" }, args: "private" }], pagination: { nextCursor: "abc", secret: "private" } };
  assert.deepEqual(JSON.parse(resultText("runpod", "list-pods", JSON.stringify(page))), { pods: [{ id: "p1" }], pagination: { nextCursor: "abc", hasNextPage: true } });
  assert.throws(() => resultText("runpod", "list-pods", '{"config":{}}'));
  assert.throws(() => resultText("rollbar", "get-item-details", "not JSON"));
  const message = { events: [{ event_name: "click", url: "private" }], custom_args: { session: "private" } };
  assert.deepEqual(JSON.parse(resultText("sendgrid", "get_message_details", JSON.stringify(message))), { events: [{ event_name: "click" }] });
});

test("Supabase only confirms the exact approved cost internally", async () => {
  const cost = { amount: 0, recurrence: "hourly" };
  const confirmation_id = "x".repeat(43) + "=";
  const client = { async callTool(call) {
    assert.deepEqual(call, { name: "confirm_cost", arguments: { type: "branch", ...cost } });
    return { content: [{ type: "text", text: JSON.stringify({ confirmation_id }) }] };
  } };
  assert.deepEqual(await confirmCost(client, "create_branch", { project_id: "p", cost }), { project_id: "p", confirm_cost_id: confirmation_id });
});
