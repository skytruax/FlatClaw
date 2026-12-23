// Dependency-free: the Portal also compiles this inventory before npm ci.
export const bearer = { Authorization: "Bearer {token}" };
export const raw = { Authorization: "{token}" };
export const text = (description, maxLength = 500) => ({ type: "string", minLength: 1, maxLength, description });
export const id = { type: "string", pattern: "^[A-Za-z0-9_=@!-][A-Za-z0-9_.:@=!-]{0,255}$" };
export const graphBase = "https://graph.microsoft.com/v1.0";
// Graph can return standard Base64 (Outlook), not just URL-safe IDs. Only
// accept slashes in the opaque Base64 form, never mixed with dots or escapes.
export const graphId = { type: "string", maxLength: 1024,
  pattern: "^(?:[A-Za-z0-9_=@!+-][A-Za-z0-9_.:@=~!+-]*|[A-Za-z0-9+/]+={0,2})$" };
export const int = (minimum = 1, maximum = Number.MAX_SAFE_INTEGER) => ({ type: "integer", minimum, maximum });
export const bool = { type: "boolean" };
export const choice = (...values) => ({ type: "string", enum: values });
export const list = (items, maxItems = 50) => ({ type: "array", items, minItems: 1, maxItems });

// Suffix an optional field with '?'. Nested objects are closed too.
export function object(fields) {
  const properties = {}, required = [];
  for (const [key, value] of Object.entries(fields)) {
    properties[key.replace(/\?$/, "")] = value;
    if (!key.endsWith("?")) required.push(key);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export const slots = /\{(\w+)\}/g;
function operation(write, method, name, description, path, fields, body, { query, headers, form } = {}) {
  const params = Object.fromEntries(Array.from(path.matchAll(slots), ([, key]) => [key, id]));
  return { name, description, write, method, path, inputSchema: object({ ...params, ...fields }),
    body, query, headers, form };
}

// Default encoders forward only non-path fields. Custom encoders get all
// validated arguments and can build nested payloads or fixed GraphQL variables.
export const get = (name, description, path, fields = {}, query, headers) =>
  operation(false, "GET", name, description, path, fields, undefined, { query, headers });
export const readPost = (name, description, path, fields, body, headers) =>
  operation(false, "POST", name, description, path, fields, body, { headers });
export const write = (name, description, method, path, fields = {}, body, options) =>
  operation(true, method, name, description, path, fields, body, options);

export function service({ id: serviceId, name, category, base, url, help, description, verify, headers = bearer }, operations) {
  if (base === graphBase) {
    for (const op of operations) {
      for (const [, field] of op.path.matchAll(slots)) {
        if (op.inputSchema.properties[field] === id) op.inputSchema.properties[field] = graphId;
      }
    }
  }
  const probe = typeof verify === "string" ? { url: base + verify, headers } :
    verify && { url: base + verify.path, headers, body: verify.body };
  const tools = operations.filter(op => !op.write).map(op => op.name);
  const writes = operations.filter(op => op.write).map(op => op.name);
  return { id: serviceId, name, category, base, url, help, description, headers, probe, operations, tools, writes };
}
