import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.mjs";

await createServer(process.env.FLATCLAW_ADDON, process.env.ADDON_TOKEN).connect(new StdioServerTransport());
