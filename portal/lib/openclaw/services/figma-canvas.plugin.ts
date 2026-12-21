import { registerManagedMcpService } from "../managed-mcp";
import { canvasStatus, canvasTools, disconnectCanvas } from "./figma-canvas";

registerManagedMcpService({
  service: "figma_canvas", label: "Figma Canvas", description: "Pair the open Figma document from My FlatCrates.",
  prefix: "figma-canvas-", capabilityScope: "figma_canvas.token", crateOnly: true,
  auth: { kind: "form", fields: [] },
  toolGroups: [false, true].map(write => ({ id: write ? "write" : "read", label: write ? "Edit" : "Inspect",
    description: "Only the paired Figma document", tools: canvasTools.filter(t => t.write === write).map(t => t.tool.name) })),
  readStatus: async (userId, crateId) => canvasStatus(userId, crateId),
  deleteCredential: async userId => { disconnectCanvas(userId); },
});
