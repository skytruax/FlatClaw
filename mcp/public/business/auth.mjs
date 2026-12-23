// Shared by the credential probe and the stdio connector. Only these literal
// header templates can contain a credential. No URL or payload substitution.
export function providerAuth(service, templates, secret) {
  if (typeof secret !== "string" || !/^[\x21-\x7e]{8,8192}$/.test(secret)) throw new Error("Invalid integration credential");
  const values = { token: secret };
  if (service === "harvest" || service === "copper") {
    const pair = service === "harvest" ? /^([1-9][0-9]{0,18}):([^:]{8,})$/.exec(secret) :
      /^([^:@,;<>]+@[^:@,;<>]+\.[^:@,;<>]+):([^:]{8,})$/.exec(secret);
    if (!pair) throw new Error(service === "harvest" ? "Enter Harvest account ID:token" : "Enter Copper email:API key");
    values[service === "harvest" ? "account" : "email"] = pair[1];
    values.token = pair[2];
  } else if (service === "close") {
    if (secret.includes(":")) throw new Error("Enter just the Close API key");
    values.basic = Buffer.from(`${secret}:`).toString("base64");
  } else if (service === "trello") {
    const pair = /^([a-zA-Z0-9_-]{8,128}):([a-zA-Z0-9_.~-]{8,1024})$/.exec(secret);
    if (!pair) throw new Error("Enter the Trello API key and token separated by a colon");
    values.key = pair[1];
    values.token = pair[2];
  } else if (service === "toggl") {
    if (secret.includes(":")) throw new Error("Enter just the Toggl API token");
    values.toggl = Buffer.from(`${secret}:api_token`).toString("base64");
  } else if (service === "discord") {
    const bot = secret.startsWith("bot:");
    if (bot) values.token = secret.slice(4);
    if (values.token.length < 8) throw new Error("Invalid Discord credential");
    values.discord = `${bot ? "Bot" : "Bearer"} ${values.token}`;
  }
  const headers = new Headers({ Accept: "application/json" });
  for (const [key, template] of Object.entries(templates)) {
    headers.set(key, template.replace(/\{(\w+)\}/g, (_, field) => {
      if (!Object.hasOwn(values, field)) throw new Error("Unknown credential field");
      return values[field];
    }));
  }
  // An account ID or login email can legitimately appear in a vendor result.
  return { headers, secrets: Object.entries(values).filter(([key]) => key !== "account" && key !== "email").map(([, value]) => value) };
}
