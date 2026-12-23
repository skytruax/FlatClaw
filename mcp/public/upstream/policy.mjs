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
      if (service === "todoist" && /^(?:id|\w+Id)$/.test(key) && typeof value === "string" &&
          !id.test(value) && !/^(task|project):[\w-]{1,100}$/.test(value)) reject();
      checkFields(service, value, depth + 1);
    }
  } else if (typeof input === "string" && /^\s*file:/i.test(input)) reject();
}

function checkArguments(service, name, args) {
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
  const inputSchema = service === "gitlab" ? gitlabSchema(name, schema) : schema;
  const text = service === "supabase" && costTypes.has(name)
    ? `Create a ${costTypes.get(name)}. Get the cost first. Portal approval covers the displayed price and the creation.`
    : description ?? name;
  const tool = { name, description: write ? `Requires approval. ${text}` : text, inputSchema };
  let validate;
  return { tool, parse(args) {
    validate ??= validator.getValidator(inputSchema);
    const checked = validate(args);
    if (!checked.valid) {
      throw Object.assign(new Error("Invalid integration arguments"), { detail: describe(inputSchema, args, checked.errorMessage) });
    }
    return { ...checkArguments(service, name, args), ...fixed };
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
