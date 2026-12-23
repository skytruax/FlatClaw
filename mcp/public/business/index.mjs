import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.mjs";

const { FLATCLAW_ADDON, ADDON_TOKEN, FLATCLAW_ADDON_MODE } = process.env;
await createServer(FLATCLAW_ADDON, ADDON_TOKEN, fetch, FLATCLAW_ADDON_MODE).connect(new StdioServerTransport());
