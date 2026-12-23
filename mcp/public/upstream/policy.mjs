import { isIP } from "node:net";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { gitlabSchema, gitlabArguments } from "./gitlab.mjs";

const validator = new AjvJsonSchemaValidator();
const reject = () => { throw new Error("Invalid integration arguments"); };

// What the schema check found, for the model that sent the arguments: the names
// of arguments the tool does not take, and the validator's account of the rest.
// The validator describes the schema and the path of an argument, never a value.
function describe(schema, args, message) {
  const parts = [];
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const unknown = Object.keys(args).filter(key => !Object.hasOwn(schema.properties ?? {}, key)).slice(0, 5);
    if (unknown.length) parts.push(`unknown argument ${unknown.join(", ")}`);
  }
  if (typeof message === "string") parts.push(message.replaceAll(/\bdata\b/g, "arguments"));
  return parts.join("; ");
}
const id = /^[a-zA-Z0-9_-]{1,128}$/;
const uuid = /^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;
const notionQueries = new Set(["API-post-search", "API-query-data-source"]);
const costTypes = new Map([["create_project", "project"], ["create_branch", "branch"]]);

// Some providers interpolate identifiers into request paths. Limit those
// fields independently of the (often just string) upstream schema.
const pathFields = {
  xero: /Id$|Ids$|ID[12]?$/,
  ynab: /Ids?$/,
  pipedrive: /Id$/,
  klaviyo: /(?:^|_)ids?$/,
  sendgrid: /(?:^|_)id$/,
  deepl: /Id$/,
  shadcn_ui: /^(componentName|blockName)$/,
  ant_design: /^componentName$/,
  tailwind_css: /^framework$/,
  pinecone: /^name$/,
  hacker_news: /^(username|itemId)$/,
  hetzner_cloud: /^(id|action_id|id_or_name)$/,
  nasa: /^(asteroid_id|project_id)$/,
  runpod: /^(id|.*Ids?|owner|repoOwner)$/,
  openalex: /(?:^|_)ids?$/,
  semantic_scholar: /Ids?$/,
  firecrawl: /^(paperId|seed_ids)$/,
};
const identifier = /^[a-zA-Z0-9_:@+-][a-zA-Z0-9_.:@+ -]{0,199}$/;
const controlled = {
  search_one_api: ['crawl_results'], pinecone: ['llm_provider', 'llm_model'],
  // Hetzner's action getters would otherwise poll for as long as the bridge waits.
  klaviyo: ['fetch_all', 'max_results'], hetzner_cloud: ['auto_paginate', 'wait'],
  runpod: ['includeConfig'], nasa: ['max_images'],
};

// Narrow the installed schemas before advertising *or* validating them. In
// particular, several kits publish open request bodies or unbounded arrays.
const pathId = { type: "string", pattern: id.source };
const positiveId = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const slug = { type: "string", pattern: "^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$" };
const email = { type: "string", format: "email", maxLength: 254, pattern: "^[a-zA-Z0-9_.+%-]+@[a-zA-Z0-9.-]+[.][A-Za-z]{2,}$" };
const textField = maxLength => ({ type: "string", pattern: "\\S", maxLength });
const arrayOf = (items, maxItems = 1) => ({ type: "array", items, minItems: 1, maxItems });
const closed = (properties, required = []) => ({ type: "object", properties, required, minProperties: 1, additionalProperties: false });
function keep(schema, ...keys) {
  for (const key of Object.keys(schema.properties)) if (!keys.includes(key)) delete schema.properties[key];
  if (schema.required?.some(k => !keys.includes(k))) throw new Error("Required upstream field changed");
}

// Close all nested write objects, not just the outer envelope. Dynamic maps
// (labels and mapped document text) are explicitly constrained separately.
function restrictWrite(schema, service) {
  if (schema.type === "array") {
    schema.minItems ??= 1;
    schema.maxItems ??= 1;
    restrictWrite(schema.items, service);
  } else if (schema.type === "object" && !schema.$ref && !schema.propertyNames) {
    schema.minProperties ??= 1;
    schema.additionalProperties = false;
    for (const [key, field] of Object.entries(schema.properties)) {
      if (field.type === "string") {
        field.maxLength ??= 255;
        field.pattern ??= "\\S";
        if (service === "xero" && /(?:Id|ID)$/.test(key)) field.pattern = uuid.source.replaceAll("a-f", "a-fA-F");
        if (service === "xero" && /(?:^date|Date)$/.test(key)) field.format = "date";
        if (["klaviyo", "sendgrid"].includes(service) && /(?:^|_)id$/.test(key)) field.pattern = id.source;
        if ((key === "email" || key === "from_email") && field.format !== "email") Object.assign(field, email);
      }
      restrictWrite(field, service);
    }
  }
}

function marketingSchema(service, name, schema, fixed) {
  const p = schema.properties;
  if (service === "klaviyo") {
    // No arbitrary profile properties, image fetches, consent grants, or list batches.
    if (["klaviyo_profiles_create", "klaviyo_profiles_update", "klaviyo_profiles_upsert"].includes(name)) {
      keep(schema, "profile_id", "email", "phone_number", "external_id", "first_name", "last_name", "organization", "title", "location");
      p.phone_number.pattern = "^\\+[1-9][0-9]{6,14}$";
      p.external_id = pathId;
      if (p.profile_id) schema.minProperties = 2;
      else schema.anyOf = ["email", "phone_number", "external_id"].map(key => ({ required: [key] }));
    }
    if (p.profiles) {
      keep(schema, "list_id", "profiles");
      p.profiles = arrayOf(closed({ email }, ["email"]));
    }
    if (p.profile_ids) p.profile_ids = arrayOf(pathId);
    if (name === "klaviyo_campaigns_create") {
      keep(schema, "name", "channel", "audiences", "message");
      p.channel = { enum: ["email"] };
      p.audiences = closed({ included: arrayOf(pathId) }, ["included"]);
      keep(p.message, "label", "subject", "preview_text", "from_email", "from_label");
      p.message.required = ["subject", "from_email", "from_label"];
      schema.required.push("message");
    }
    if (name === "klaviyo_campaigns_update") keep(schema, "campaign_id", "name");
    if (name === "klaviyo_campaigns_update_message") keep(schema, "message_id", "label", "subject", "preview_text");
    if (name === "klaviyo_segments_update") keep(schema, "segment_id", "name", "is_starred");
    if (name.startsWith("klaviyo_tag_groups_")) keep(schema, "tag_group_id", "name");
    if (p.status) p.status = { enum: ["draft"], description: "Pause only. Never activate a flow." };
    if (name === "klaviyo_templates_create") {
      p.editor_type = { enum: ["CODE"] };
      schema.required.push("html");
    }
    if (name.endsWith("_update") || name.endsWith("_update_message")) schema.minProperties = 2;
  } else {
    // The contact kit joins IDs directly into a query string. A comma or
    // query delimiter must never widen the one-contact operation.
    if (p.contact_ids) p.contact_ids = arrayOf(pathId);
    if (p.list_ids) p.list_ids = arrayOf(pathId);
    if (p.contacts) {
      delete p.contacts.items.properties.custom_fields;
      if (name === "update_contact") p.contacts.items.minProperties = 2;
    }
    if (p.group_id) p.group_id = positiveId;
    if (p.recipient_emails) p.recipient_emails = arrayOf(email);
    delete p.is_default;
    delete p.query_dsl;
    if (name === "update_automation_settings") p.status = { enum: ["paused"] };
    if (name === "update_automation_step") {
      delete p.wait_time;
      p.step_status = { enum: ["paused"] };
      schema.required.push("step_status");
    }
    if (name.startsWith("update_") && !p.contacts) schema.minProperties = 2;
    if (name === "create_template_version") {
      // Upstream defaults to active=1, which changes live outgoing mail.
      delete p.active;
      delete p.test_data;
      fixed.active = 0;
    }
    if (p.categories) p.categories = arrayOf(textField(64), 5);
  }
  for (const key of ["html", "html_content", "plain_content", "text"]) {
    if (p[key]) p[key] = { ...textField(8192), description: "Static copy only; basic formatting tags without attributes. No links, scripts or template expressions." };
  }
}

function hetznerSchema(name, schema, write) {
  const p = schema.properties;
  if (p.id?.type === "array") p.id.maxItems = 50;
  if (p.rr_name || write && p.id_or_name) {
    p.id_or_name.pattern = "^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$";
    if (p.rr_name) {
      p.rr_name.pattern = "^(?:@|[A-Za-z0-9_][A-Za-z0-9_.-]{0,252})$";
      p.rr_type.enum = ["A", "AAAA", "CNAME", "MX", "NS", "SRV", "CAA"];
    }
  }
  if (!write) return;
  if (name === "hcloud_apply_firewall_to_server") {
    delete p.firewall_name;
    p.firewall_id = p.server_id = positiveId;
    schema.required.push("firewall_id");
  }
  if (!p.body) return;
  const body = p.body.properties;
  if (name.startsWith("hcloud_update_")) {
    // Server labels can alter firewall and load balancer membership.
    if (name === "hcloud_update_server") keep(p.body, "name");
    else keep(p.body, "name", "description", "labels");
  }
  if (body.labels) body.labels = {
    type: "object", minProperties: 1, maxProperties: 12, propertyNames: { pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$" },
    additionalProperties: { type: "string", pattern: "^[A-Za-z0-9_.-]{0,63}$" }, description: "Replaces the entire label set.",
  };
  if (body.placement_group) body.placement_group = positiveId;
  if (body.ttl) body.ttl = { type: "integer", minimum: 60, maximum: 86400 };
  if (name.endsWith("_change_protection_action")) {
    for (const key of Object.keys(body)) body[key] = { type: "boolean", const: true };
  }
}

const runpodRows = new Map([
  ["list-pods", "pods"], ["list-cluster-pods", "pods"], ["list-queued-pods", "queuedPods"],
  ["list-clusters", "clusters"], ["list-external-volumes", "externalVolumes"], ["list-endpoint-workers", "workers"],
]);
const runpodSummaries = new Set([...runpodRows.keys(), "get-pod", "get-queued-pod", "get-cluster", "get-external-volume"]);

function runpodSchema(name, schema, write) {
  const p = schema.properties;
  if (write || runpodSummaries.has(name) || ["endpoint-health", "list-endpoints", "list-templates"].includes(name)) {
    for (const key of ["id", "resourceId", "jobId", "endpointId"]) if (p[key]) p[key] = pathId;
    if (p.cursor) p.cursor.maxLength = 2048;
    if (p.limit) p.limit.maximum = 50;
  }
  if (!write || !p.body) return;
  // Narrow the referenced type itself: draft-07 validators can ignore
  // constraints placed next to a $ref. Never expose provisioning or resizing.
  if (name === "pod-action") {
    p.body = closed({ action: { enum: ["stop"] } }, ["action"]);
    delete schema.$defs;
    return;
  }
  const body = schema.$defs[p.body.$ref.split("/").at(-1)];
  if (name.endsWith("-tag") || name.endsWith("-cost-center")) {
    keep(body, "key", "value");
    delete schema.$defs.CostCenterResource;
    delete schema.$defs.ResourceType;
  } else {
    keep(body, "name");
    body.properties.name = textField(128);
  }
}

function pineconeSchema(name, schema) {
  const p = schema.properties;
  if (p.name) p.name.pattern = "^[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?$";
  if (p.namespace) p.namespace.pattern = id.source;
  const topK = { type: "integer", minimum: 1, maximum: 20 };
  const field = { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_]{0,63}$" };
  if (name === "search-records") {
    delete p.rerank;
    p.query = closed({ topK, inputs: closed({ text: textField(2000) }, ["text"]) }, ["topK", "inputs"]);
  }
  if (name === "search-document-index") {
    delete p.filter;
    p.scoreBy = arrayOf(closed({ type: { enum: ["text", "embed", "sparse_embed"] }, fields: arrayOf(field), query: textField(2000) }, ["type", "fields", "query"]));
    p.topK = topK;
    p.includeFields = arrayOf(field, 5);
    schema.required.push("includeFields"); // Otherwise the kit requests all fields.
  }
  if (name === "rerank-documents") {
    p.query = textField(1000);
    p.documents = arrayOf(textField(2000), 10);
    p.options = closed({ topN: { ...topK, maximum: 10 } }, ["topN"]);
  }
  if (name === "upsert-records" || name === "upsert-documents") {
    const documents = name === "upsert-documents";
    p[documents ? "documents" : "records"] = arrayOf({
      type: "object", minProperties: 2, maxProperties: 6,
      propertyNames: { pattern: "^(?:_id|[a-zA-Z][a-zA-Z0-9_]{0,63})$" },
      properties: { _id: slug, id: documents ? false : slug },
      oneOf: documents ? [{ required: ["_id"] }] : [{ required: ["id"] }, { required: ["_id"] }],
      additionalProperties: textField(2000), description: "One ID and plain text fields, including the mapped text field. Replaces any existing entry.",
    });
  }
}

function xeroSchema(name, schema, fixed) {
  const p = schema.properties;
  if (p.lineItems) {
    p.lineItems.maxItems = 20;
    const line = p.lineItems.items.properties;
    Object.assign(line.quantity, { exclusiveMinimum: 0, maximum: 100000 });
    Object.assign(line.unitAmount, { minimum: 0, maximum: 1000000 });
    if (line.tracking) line.tracking.maxItems = 2;
  }
  if (p.manualJournalLines) {
    delete p.url;
    p.status = { type: "string", enum: ["DRAFT"] };
    fixed.status = "DRAFT";
    Object.assign(p.manualJournalLines, { minItems: 2, maxItems: 20 });
    Object.assign(p.manualJournalLines.items.properties.lineAmount, { minimum: -1000000, maximum: 1000000 });
  }
  if (p.timesheetLines) p.timesheetLines.maxItems = 31;
  const timesheetLine = p.timesheetLine ?? p.timesheetLines?.items;
  if (timesheetLine) Object.assign(timesheetLine.properties.numberOfUnits, { exclusiveMinimum: 0, maximum: 24 });
  if (p.options) {
    // Xero issues one independent mutation per option, not a transaction.
    p.options.maxItems = 1;
    p.options.items.minProperties = 2;
  }
  if (name.startsWith("update-")) schema.minProperties = 2;
  for (const details of [p.purchaseDetails, p.salesDetails]) {
    if (details) Object.assign(details.properties.unitPrice, { minimum: 0, maximum: 1000000 });
  }
  delete p.isTrackedAsInventory;
  delete p.inventoryAssetAccountCode;
}

function scopeSchema(service, name, schema, write, fixed) {
  const p = schema.properties;
  if (service === "axiom" && p.dataset) p.dataset = slug;
  if (service === "linkup" && p.id) p.id = pathId;
  if (service === "shadcn_ui" && name === "get_component_metadata") p.componentName = pathId;
  if (service === "firecrawl") {
    if (name === "firecrawl_credit_usage") keep(schema, "view", "byEndpoint", "bin");
    if (name === "firecrawl_find_tools") {
      keep(schema, "query", "level", "limit", "offset", "includeCosts");
      p.limit.maximum = 25;
    }
  }
  if (service === "voltagent" && name.endsWith("_docs")) {
    delete p.section; // Used in path.join by the kit. Search the bundled index only.
    if (p.query) p.query = textField(120);
  }
  if (service === "tailwind_css") {
    if (p.css) p.css = textField(4000);
    if (p.componentType) p.componentType.enum = ["button", "card", "form", "navbar", "modal", "alert", "badge", "breadcrumb"];
    if (name === "generate_color_palette") {
      p.name = pathId;
      p.baseColor.pattern = "^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$";
      p.shades = arrayOf({ type: "integer", minimum: 1, maximum: 999 }, 12);
    }
  }
  if (service === "nasa") {
    if (name === "nasa_cmr") {
      keep(schema, "search_type", "keyword", "concept_id", "collection_concept_id", "short_name", "provider", "platform", "instrument", "limit", "page");
      for (const [key, field] of Object.entries(p)) if (field.anyOf) p[key] = field.anyOf[0];
      fixed.response_mode = "compact";
    }
    if (name === "nasa_osdr_files") p.accession_number.maxLength = 20;
    if (name === "nasa_mast_products") {
      p.obsids.maxItems = 5;
      p.subgroups.items.maxLength = 30;
    }
    if (name === "nasa_mast_observations") p.collection.maxLength = 40;
    if (name === "nasa_ssc_observatories") p.active_on.format = "date";
    if (name === "jpl_nhats") delete p.plot;
    if (name === "jpl_sentry" || name === "jpl_scout") {
      keep(schema, "des", "spk", "h_max", "ps_min", "ip_min", "removed", "tdes", "limit");
      schema.required = ["limit"];
    }
    if (name === "jpl_mission_design") { p.year.maxItems = 5; p.sb_class.maxLength = 40; p.lim.maximum = 50; }
    if (["nasa_cmr", "nasa_mast_observations", "nasa_mast_products", "jpl_sentry", "jpl_scout"].includes(name)) p.limit.maximum = 50;
  }
  if (service === "rollbar") {
    for (const key of ["version", "environment", "resolvedInVersion"]) if (p[key]) p[key] = slug;
    if (name === "get-item-details") {
      p.counter = positiveId;
      delete p.max_tokens;
      fixed.max_tokens = 256;
    }
    if (write) {
      p.itemId = p.assignedUserId = p.teamId = positiveId;
      schema.minProperties = 2;
    }
  }
  if (service === "klaviyo" && name === "klaviyo_templates_render") {
    p.template_id = pathId;
    delete p.context;
  }
  if (service === "sendgrid" && !write) {
    for (const key of ["automation_id", "contact_id", "id", "template_id", "version_id"]) if (p[key]?.type === "string") p[key] = pathId;
    if (p.pool_name) p.pool_name = slug;
    if (p.msg_id) p.msg_id = { type: "string", pattern: "^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,255}$" };
    if (p.ip_address) p.ip_address.format = "ipv4";
  }
  if (write && (service === "klaviyo" || service === "sendgrid")) marketingSchema(service, name, schema, fixed);
  if (service === "hetzner_cloud") hetznerSchema(name, schema, write);
  if (service === "runpod") runpodSchema(name, schema, write);
  if (service === "pinecone") pineconeSchema(name, schema);
  if (service === "xero" && write) xeroSchema(name, schema, fixed);
  if (write && ["rollbar", "sendgrid", "klaviyo", "hetzner_cloud", "runpod", "pinecone", "xero"].includes(service)) restrictWrite(schema, service);
}

// Prefer an allowlist of scalars over attempting to redact arbitrary request
// payloads, container commands, registry settings, signed URLs or env vars.
export function resultText(service, name, text) {
  if (service === "sendgrid" && ["get_message_details", "get_template", "get_template_version", "get_contact"].includes(name)) {
    // Message events can include signed click URLs. Never replay links,
    // arbitrary custom fields or template test payloads to the model.
    return JSON.stringify(JSON.parse(text, (key, value) =>
      /^(?:url|link|test_data|custom_fields|unique_args|custom_args|headers|api_key|token|authorization)$/i.test(key) ? undefined : value));
  }
  const rollbar = service === "rollbar" && name === "get-item-details";
  if (!rollbar && !(service === "runpod" && runpodSummaries.has(name))) return text;
  const keys = rollbar
    ? ["id", "counter", "project_id", "title", "level", "status", "environment", "total_occurrences", "first_occurrence_timestamp", "last_occurrence_timestamp", "assigned_user_id", "team_id"]
    : ["id", "name", "type", "status", "desiredStatus", "dataCenterId", "gpuCount", "costPerHr", "createdAt", "startsAt", "expiresAt", "stopAt"];
  function summary(item) {
    if (!item || !["string", "number"].includes(typeof item.id)) reject();
    return Object.fromEntries(keys.filter(key => ["string", "number", "boolean"].includes(typeof item[key])).map(key => [key, item[key]]));
  }
  const data = JSON.parse(text);
  const rows = runpodRows.get(name);
  if (!rows) return JSON.stringify(summary(data));
  const nextCursor = data.pagination?.nextCursor;
  if (nextCursor != null && typeof nextCursor !== "string") reject();
  return JSON.stringify({ [rows]: data[rows].map(summary), pagination: { nextCursor, hasNextPage: !!nextCursor } });
}

// The provider performs the retrieval. Do not accept credentials, local names,
// private literal addresses or non-web schemes as crawl targets.
function webAddress(value) {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port ||
      !url.hostname.includes(".") || isIP(url.hostname) || /(?:\.local|\.internal|\.localhost|\.)$/.test(url.hostname)) reject();
}

function checkFields(service, input, depth = 0) {
  if (depth > 32) reject();
  if (Array.isArray(input)) {
    for (const item of input) checkFields(service, item, depth + 1);
  } else if (input && typeof input === "object") {
    for (const [key, value] of Object.entries(input)) {
      if (/^(?:__proto__|prototype|constructor|authorization|api_key|access_token|refresh_token|local_path|content_file|cwd|base_url|baseUrl|headers)$/i.test(key)) reject();
      if (["pinecone", "hetzner_cloud"].includes(service) && /^(?:apiKey|token|secret|password|accessToken|refreshToken|private_?key|host|endpoint|url|path|file_?path|webhook|llm_provider|llm_model)$/i.test(key)) reject();
      if (service === "todoist" && /^(?:id|\w+Id)$/.test(key) && typeof value === "string" &&
          !id.test(value) && !/^(task|project):[\w-]{1,100}$/.test(value)) reject();
      checkFields(service, value, depth + 1);
    }
  } else if (typeof input === "string" && /^\s*file:/i.test(input)) reject();
}

function checkArguments(service, name, args, write) {
  checkFields(service, args);
  if (Object.hasOwn(pathFields, service)) {
    for (const [field, value] of Object.entries(args)) {
      if (value == null || !pathFields[service].test(field)) continue;
      for (const part of Array.isArray(value) ? value : [value]) {
        if (typeof part === 'number' && Number.isSafeInteger(part) && part >= 0) continue;
        if (typeof part !== 'string') reject();
        if (service === 'xero' ? !uuid.test(part) : !identifier.test(part)) reject();
      }
    }
  }
  if (service === 'yahoo_finance' && args.ticker && !/^[\w^][\w.=-]{0,39}$/.test(args.ticker)) reject();
  if (service === 'sendgrid' && args.email && (/[\s\\/%?#]/.test(args.email) || !String(args.email).includes('@'))) reject();
  if (service === "pinecone" && name === "rerank-documents" && args.options?.topN > args.documents.length) reject();
  if (service === "xero" && write) {
    if (args.manualJournalLines) {
      const cents = args.manualJournalLines.map(line => Math.round(line.lineAmount * 100));
      if (cents.some((amount, i) => !amount || amount / 100 !== args.manualJournalLines[i].lineAmount) || cents.reduce((sum, n) => sum + n, 0) !== 0) reject();
    }
    if (name === "create-timesheet") {
      if (args.startDate > args.endDate || Date.parse(args.endDate) - Date.parse(args.startDate) > 30 * 86400000) reject();
      const days = new Map();
      for (const { date, numberOfUnits } of args.timesheetLines ?? []) {
        const hours = (days.get(date) ?? 0) + numberOfUnits;
        if (date < args.startDate || date > args.endDate || hours > 24) reject();
        days.set(date, hours);
      }
    }
  }
  if ((service === "sendgrid" || service === "klaviyo") && write) {
    for (const copy of [args.html, args.html_content, args.plain_content, args.text, args.subject, args.preview_text, args.message?.subject, args.message?.preview_text]) {
      if (copy && /[<>{}]|(?:https?:|\/\/|javascript:|data:)/i.test(copy.replace(/<\/?(?:b|i|p|em|strong|br|ul|ol|li|h[1-6])>/gi, ""))) reject();
    }
  }
  if (service === "gitlab") return gitlabArguments(name, args);
  if (service === "notion") {
    if (name === "API-post-search" && args.filter &&
        (typeof args.filter !== "object" || Object.keys(args.filter).some(k => !["property", "value"].includes(k)))) reject();
    for (const [field, value] of Object.entries(args)) {
      if (field === "property_id" && !/^(?:[\w~-]|%[a-f\d]{2}){1,128}$/i.test(value)) reject();
      if (field !== "property_id" && field.endsWith("_id") && !uuid.test(value)) reject();
    }
    if (args.start_cursor && !/^[\w+=-]{1,2048}$/.test(args.start_cursor)) reject();
    if (args.page_size != null && (args.page_size < 1 || args.page_size > 100)) reject();
    if (args.query && /^\s*["{\[]/.test(args.query)) reject();
  }
  if (service === "todoist") {
    if (name === "find-comments" && [args.taskId, args.projectId, args.commentId].filter(Boolean).length !== 1) reject();
    if (args.ids?.some(item => !id.test(item))) reject();
  }
  if (service === "supabase") {
    for (const [field, value] of Object.entries(args)) {
      if ((field === "id" || field.endsWith("_id") || field === "function_slug") && !id.test(value)) reject();
    }
    if (name === "deploy_edge_function") {
      for (const path of [args.entrypoint_path, args.import_map_path, ...args.files.map(f => f.name)]) {
        if (path !== undefined && !/^(?:[\w@-][\w@.-]*\/)*[\w@-][\w@.-]*$/.test(path)) reject();
      }
    }
  }
  if (service === "context7" && args.libraryId && !/^(?:\/[\w@-][\w@.-]*){2,3}$/.test(args.libraryId)) reject();
  if (service === "tavily" || service === "perplexity") {
    if (args.url != null) webAddress(args.url);
    if (args.urls != null) {
      if (!args.urls.length || args.urls.length > 50) reject();
      for (const url of args.urls) webAddress(url);
    }
  }
  return args;
}

// Only names explicitly classified for this service and grant reach this point.
// Hints may veto a read, never grant it. Notion uses POST for two queries.
export function definition(service, item, write) {
  const { name, description, annotations } = item;
  if (!write && (annotations?.readOnlyHint === false || annotations?.destructiveHint) &&
      !(service === "notion" && notionQueries.has(name))) throw new Error("Read policy drift");
  const schema = structuredClone(item.inputSchema);
  if (schema.type !== "object" || item.execution?.taskSupport === "required") throw new Error("Unsupported MCP tool");
  schema.properties ??= {};
  schema.additionalProperties = false;
  const fixed = {};
  for (const key of controlled[service] ?? []) {
    if (!Object.hasOwn(schema.properties, key)) continue;
    delete schema.properties[key];
    if (['fetch_all', 'auto_paginate', 'includeConfig', 'wait'].includes(key)) fixed[key] = false;
    if (['max_images', 'crawl_results'].includes(key)) fixed[key] = 0;
  }
  if (service === 'firecrawl' && name === 'firecrawl_search') {
    schema.properties = { query: schema.properties.query, limit: schema.properties.limit };
  }
  if (service === "brave_search") {
    for (const key of ["user-agent", "accept", "cache-control", "api-version", "goggles"]) delete schema.properties[key];
  }
  if (service === "notion") {
    for (const prop of Object.values(schema.properties)) {
      if (prop.format === "uuid") { delete prop.format; prop.pattern = uuid.source.replaceAll("a-f", "a-fA-F"); }
      if (prop.format === "json") delete prop.format;
    }
  }
  if (service === "supabase" && costTypes.has(name)) {
    // A model-supplied confirmation ID would hide the actual price from the reviewer.
    delete schema.properties.confirm_cost_id;
    schema.properties.cost = { type: "object", additionalProperties: false, properties: {
      amount: { type: "number", minimum: 0 }, recurrence: { enum: ["hourly", "monthly"] },
    }, required: ["amount", "recurrence"], description: "Exact amount and recurrence returned by get_cost." };
    schema.required = [...schema.required.filter(k => k !== "confirm_cost_id"), "cost"];
  }
  scopeSchema(service, name, schema, write, fixed);
  const inputSchema = service === "gitlab" ? gitlabSchema(name, schema) : schema;
  let text = service === "supabase" && costTypes.has(name)
    ? `Create a ${costTypes.get(name)}. Get the cost first. Portal approval covers the displayed price and the creation.`
    : description ?? name;
  if (service === "xero" && write) text = `${name.replaceAll("-", " ")} in the connected organisation. Invoices, credit notes, quotes and journals are draft only.`;
  if (service === "runpod" && runpodSummaries.has(name)) text = `${name.replaceAll("-", " ")}: summary metadata only, no configuration.`;
  if (service === "runpod" && name === "pod-action") text = "Stop one pod, releasing compute. Disk charges continue and unsaved work may be lost.";
  if (service === "runpod" && name === "update-network-volume") text = "Rename one network volume. Resizing is disabled.";
  if (service === "runpod" && ["create-tag", "create-cost-center"].includes(name)) text = `${name.replaceAll("-", " ")} without attaching resources.`;
  if (service === "rollbar" && name === "get-item-details") text = "Get item metadata by counter without occurrence data.";
  if (service === "hetzner_cloud" && name.startsWith("hcloud_update_")) text = `Update ${name.slice(14).replaceAll("_", " ")} metadata only. A label map replaces all labels.`;
  if (service === "hetzner_cloud" && name === "hcloud_apply_firewall_to_server") text = "Apply an existing firewall to one server by ID. Check rules to avoid losing access.";
  if (service === "hetzner_cloud" && name.endsWith("_change_protection_action")) text = "Enable protection on one resource. Disabling it is not supported.";
  if (service === "klaviyo" && schema.properties.status && write) text = "Pause by setting status to draft. Cannot activate flows.";
  if (service === "sendgrid" && name.startsWith("update_automation")) text = "Pause an automation or step, or rename an automation. No activation.";
  if (service === "sendgrid" && name === "create_template_version") text = "Create an inactive version of a template. No activation or test data.";
  if (service === "pinecone" && name === "search-document-index") text = "Search a single field in one document index by text, embed or sparse_embed. Name the fields to return.";
  if (service === "pinecone" && name === "search-records") text = "Search one namespace of an integrated index with plain text. Returns up to 20 records.";
  if (service === "pinecone" && name === "rerank-documents") text = "Rerank up to ten plain text strings with a Pinecone-hosted model. May incur inference charges.";
  if (service === "firecrawl" && name === "firecrawl_credit_usage") text = "Read account credit usage without a breakdown by key.";
  if (service === "firecrawl" && name === "firecrawl_find_tools") text = "Browse public provider capabilities, without executing them or retrieving any URLs.";
  const tool = { name, description: write ? `Requires approval. ${text}` : text, inputSchema };
  let validate;
  return { tool, parse(args) {
    validate ??= validator.getValidator(inputSchema);
    const checked = validate(args);
    if (!checked.valid) {
      throw Object.assign(new Error("Invalid integration arguments"), { detail: describe(inputSchema, args, checked.errorMessage) });
    }
    return { ...checkArguments(service, name, args, write), ...fixed };
  } };
}

// Only called on the write-scoped bridge after the exact priced action is claimed.
export async function confirmCost(client, name, args) {
  if (!costTypes.has(name)) return args;
  const { cost, ...fields } = args;
  const result = await client.callTool({ name: "confirm_cost", arguments: { type: costTypes.get(name), ...cost } });
  if (result.isError || result.content?.[0]?.type !== "text") reject();
  const { confirmation_id: confirmation } = JSON.parse(result.content[0].text);
  if (typeof confirmation !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(confirmation)) reject();
  return { ...fields, confirm_cost_id: confirmation };
}
