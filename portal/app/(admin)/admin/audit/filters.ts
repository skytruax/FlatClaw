import { and, like, not, sql } from "drizzle-orm";
import { auditLog } from "@/lib/db/schema";

const toolPolicy = like(auditLog.action, "tool-policy.%");
// Gateway decisions share action names with chat approvals. SQLite IS also
// keeps entries with no origin in the Other filter when negated.
const gateway = sql`(${auditLog.action} like 'flatcode.%' or
  (${auditLog.action} like 'approval.%' and json_extract(${auditLog.metadata}, '$.origin') is 'flatcode'))`;

export const auditFilters = [
  { key: "all", label: "All", where: undefined },
  { key: "gateway", label: "FlatClaw Gateway", where: gateway },
  { key: "tool-policy", label: "Tool policy", where: toolPolicy },
  { key: "other", label: "Other", where: and(not(toolPolicy), not(gateway)) },
];
