import { bool, choice, get, int, list, object, readPost, service, text, write } from "./operations.mjs";

const category = "Sales & support";
const limit = int(1, 50);
const name = text("Name", 200);
const firstName = text("First name", 100);
const lastName = text("Last name", 100);
const jobTitle = text("Job title", 150);
const note = text("Internal note", 4000);
const task = text("Follow-up task", 200);
const email = {
  ...text("One email address", 254), pattern: "^[^\\s@,;<>:/]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,63}$", examples: ["person@example.com"],
};
const domain = {
  ...text("Company domain without a scheme or path", 253), examples: ["example.com"],
  pattern: "^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,63}$",
};
const day = "[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])";
const date = { ...text("Calendar date (YYYY-MM-DD)", 10), pattern: `^${day}$`, examples: ["2027-01-14"] };

const uuid = { type: "string", pattern: "^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$", examples: ["11111111-2222-4333-a444-555555555555"] };
const attioObject = choice("people", "companies", "deals");
const attioRecord = { object: attioObject, recordId: uuid };
const attioPage = { "limit?": limit, "offset?": int(0, 1000000) };
const attioQuery = (attribute, key) => args => ({
  limit: args.limit ?? 20, offset: args.offset, filter: args[key] ? { [attribute]: args[key] } : undefined,
});
const attioValues = values => ({ data: { values } });
const attio = service({
  id: "attio", name: "Attio", category, base: "https://api.attio.com/v2", verify: "/objects/people",
  url: "https://docs.attio.com/rest-api/guides/authentication",
  description: "Search people, companies and deals, trace stage changes, add notes and manage follow-up tasks.",
  help: "Generate a single-workspace API key in Attio developer settings with object_configuration:read and record_permission:read. Add note:read for notes or task:read and user_management:read for tasks. Use :read-write instead of :read only for records, notes or tasks you want to change.",
}, [
  get("get_object", "Inspect a standard CRM object and its ID.", "/objects/{object}", { object: attioObject }),
  get("list_attributes", "Check the fields and required values for a standard object.", "/objects/{object}/attributes?limit=25",
    { object: attioObject, ...attioPage }),
  get("list_deal_stages", "Find active deal stage titles and status IDs.", "/objects/deals/attributes/stage/statuses?show_archived=false"),
  readPost("search_records", "Fuzzy search one object by name, email, domain or label. Results can lag recent changes.", "/objects/records/search",
    { object: attioObject, query: text("Search terms", 256), "limit?": int(1, 25) },
    ({ object, query, limit = 20 }) => ({ query, objects: [object], limit, request_as: { type: "workspace" } })),
  readPost("list_people", "Browse people or match an exact email address.", "/objects/people/records/query",
    { ...attioPage, "email?": email }, attioQuery("email_addresses", "email")),
  readPost("list_companies", "Browse companies or match an exact domain.", "/objects/companies/records/query",
    { ...attioPage, "domain?": domain }, attioQuery("domains", "domain")),
  readPost("list_deals", "Browse deals or filter by stage ID from list_deal_stages.", "/objects/deals/records/query",
    { ...attioPage, "stageId?": uuid }, attioQuery("stage", "stageId")),
  get("get_record", "Read a person, company or deal by record ID.", "/objects/{object}/records/{recordId}", attioRecord),
  get("get_deal_stage_history", "Review previous and current stage values for one deal.",
    "/objects/deals/records/{dealId}/attributes/stage/values?show_historic=true&limit=25", { dealId: uuid, ...attioPage }),
  get("list_notes", "Review notes on a single record.", "/notes?limit=15", { ...attioRecord, ...attioPage },
    ({ object, recordId, limit, offset }) => ({ parent_object: object, parent_record_id: recordId, limit, offset })),
  get("get_note", "Read a note by ID.", "/notes/{noteId}", { noteId: uuid }),
  get("list_tasks", "Find follow-ups by completion state or linked record.", "/tasks?limit=20", {
    ...attioPage, "is_completed?": bool, "record?": object(attioRecord),
  }, ({ record, is_completed, limit, offset }) => ({ linked_object: record?.object, linked_record_id: record?.recordId, is_completed, limit, offset })),
  get("get_task", "Check one task's deadline, assignees and linked records.", "/tasks/{taskId}", { taskId: uuid }),
  write("create_person", "Create one person without overwriting an existing email match.", "POST", "/objects/people/records",
    { firstName, lastName, email, "jobTitle?": jobTitle }, ({ firstName, lastName, email, jobTitle }) => attioValues({
      name: { first_name: firstName, last_name: lastName, full_name: `${firstName} ${lastName}` }, email_addresses: [email], job_title: jobTitle,
    })),
  write("create_company", "Create one company without overwriting an existing domain match.", "POST", "/objects/companies/records",
    { name, domain }, ({ name, domain }) => attioValues({ name, domains: [domain] })),
  write("update_job_title", "Change a person's job title.", "PATCH", "/objects/people/records/{personId}",
    { personId: uuid, jobTitle }, ({ jobTitle }) => attioValues({ job_title: jobTitle })),
  write("update_company_description", "Replace a company's description.", "PATCH", "/objects/companies/records/{companyId}",
    { companyId: uuid, description: text("Company description", 2000) }, ({ description }) => attioValues({ description })),
  write("set_deal_stage", "Move one deal to a status from list_deal_stages. This can trigger workflows.", "PATCH", "/objects/deals/records/{dealId}",
    { dealId: uuid, stageId: uuid }, ({ stageId }) => attioValues({ stage: [{ status: stageId }] })),
  write("create_note", "Add a plain-text note to one record.", "POST", "/notes", { ...attioRecord, title: text("Note title", 200), content: note },
    ({ object, recordId, title, content }) => ({ data: { parent_object: object, parent_record_id: recordId, title, content, format: "plaintext" } })),
  write("create_task", "Create an unassigned follow-up linked to one record.", "POST", "/tasks", {
    ...attioRecord, content: task,
    "deadline_at?": { ...text("UTC deadline (YYYY-MM-DDTHH:mm:ssZ)", 20), pattern: `^${day}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]Z$`, examples: ["2027-01-14T09:00:00Z"] },
  }, ({ object, recordId, content, deadline_at = null }) => ({ data: {
    content, format: "plaintext", deadline_at, is_completed: false, assignees: [], linked_records: [{ target_object: object, target_record_id: recordId }],
  } })),
  write("set_task_completion", "Complete or reopen one task.", "PATCH", "/tasks/{taskId}",
    { taskId: uuid, is_completed: bool }, ({ is_completed }) => ({ data: { is_completed } })),
]);

const closeId = prefix => ({ type: "string", pattern: `^${prefix}_[A-Za-z0-9_-]{1,128}$`, examples: [`${prefix}_abc123`] });
const leadId = closeId("lead");
const contactId = closeId("cont");
const opportunityId = closeId("oppo");
const statusId = closeId("stat");
const taskId = closeId("task");
const closePage = { "limit?": limit, "skip?": int(0, 15000) };
const closeQuery = ({ limit = 20, skip, ...filters }) => ({ _limit: limit, _skip: skip, ...filters });
const leadFields = "id,display_name,status_id,status_label,date_updated";
const contactFields = "id,lead_id,name,title,emails,phones";
const opportunityFields = "id,lead_id,lead_name,pipeline_id,status_id,status_label,status_type,confidence,value_formatted,date_won";
const noteFields = "id,lead_id,contact_id,title,note,user_name,activity_at";
const taskFields = "id,lead_id,text,date,is_complete,assigned_to_name";
const close = service({
  id: "close", name: "Close", category, base: "https://api.close.com/api/v1", verify: "/me/?_fields=id",
  url: "https://developer.close.com/api/overview/api-key-authentication", headers: { Authorization: "Basic {basic}" },
  description: "Find leads and contacts, inspect pipelines and opportunities, record notes and track lead tasks.",
  help: "In Close, open Settings > Developer > API Keys. Enter just the API key for the intended organization, not a Basic header. Use Read only for lookups. Approved changes require the Read, write, and delete key scope and the user's corresponding access.",
}, [
  get("list_leads", "Browse leads by latest update.", `/lead/?_fields=${leadFields}`, closePage, closeQuery),
  readPost("search_leads", "Search leads by text. Continue with the returned cursor within 30 seconds.", "/data/search/", {
    query: text("Words to match", 200), "limit?": limit, "cursor?": text("Cursor from the preceding search", 2048),
  }, ({ query, limit = 20, cursor }) => ({
    query: { type: "and", queries: [{ type: "object_type", object_type: "lead" }, { type: "text", mode: "full_words", value: query }] },
    _fields: { lead: leadFields.split(",") }, _limit: limit, cursor,
  })),
  get("get_lead", "Read a lead's status, description and contact IDs.", `/lead/{leadId}/?_fields=${leadFields},description,contact_ids`, { leadId }),
  get("list_lead_statuses", "Find the organization's lead status IDs and labels.", "/status/lead/"),
  get("list_contacts", "List contacts belonging to one lead.", `/contact/?_fields=${contactFields}`, { lead_id: leadId, ...closePage }, closeQuery),
  get("get_contact", "Read a contact's title, email addresses and phone numbers.", `/contact/{contactId}/?_fields=${contactFields}`, { contactId }),
  get("list_pipelines", "Find pipelines and their opportunity statuses.", "/pipeline/"),
  get("list_opportunities", "Filter opportunities by lead, status ID or outcome.", `/opportunity/?_fields=${opportunityFields}`, {
    ...closePage, "lead_id?": leadId, "status_id?": statusId, "status_type?": choice("active", "won", "lost"),
  }, closeQuery),
  get("get_opportunity", "Inspect an opportunity's value, status and note.", `/opportunity/{opportunityId}/?_fields=${opportunityFields},note`, { opportunityId }),
  get("list_notes", "Review recent notes on a lead.", `/activity/note/?_fields=${noteFields}`, { lead_id: leadId, ...closePage }, closeQuery),
  get("get_note", "Read a note without HTML or attachments.", `/activity/note/{noteId}/?_fields=${noteFields}`, { noteId: closeId("acti") }),
  get("list_tasks", "Find lead tasks by lead or completion state.", `/task/?_type=lead&_fields=${taskFields}`,
    { ...closePage, "lead_id?": leadId, "is_complete?": bool }, closeQuery),
  get("get_task", "Check one lead task's due date and completion state.", `/task/{taskId}/?_fields=${taskFields}`, { taskId }),
  write("create_lead", "Create one lead, optionally with a lead status.", "POST", "/lead/",
    { name, "description?": text("Lead description", 2000), "status_id?": statusId }),
  write("set_lead_status", "Move one lead to a status from list_lead_statuses. This can trigger workflows.", "PUT", "/lead/{leadId}/",
    { leadId, status_id: statusId }),
  write("create_contact", "Add a contact with a work email to an existing lead.", "POST", "/contact/",
    { lead_id: leadId, name, email, "title?": jobTitle }, ({ lead_id, name, email, title }) => ({ lead_id, name, title, emails: [{ email, type: "office" }] })),
  write("update_contact_title", "Correct a contact's job title.", "PUT", "/contact/{contactId}/", { contactId, title: jobTitle }),
  write("create_opportunity", "Add an opportunity to one lead using a status from list_pipelines.", "POST", "/opportunity/",
    { lead_id: leadId, status_id: statusId, note }),
  write("set_opportunity_status", "Move an opportunity to an existing status. This can trigger workflows.", "PUT", "/opportunity/{opportunityId}/",
    { opportunityId, status_id: statusId }),
  write("create_note", "Add a plain-text note to a lead.", "POST", "/activity/note/", { lead_id: leadId, note }),
  write("create_task", "Create a follow-up on a lead for the connected user without an email notification.", "POST", "/task/",
    { lead_id: leadId, text: task, date }, ({ lead_id, text, date }) => ({ _type: "lead", lead_id, text, date, disable_notification: true })),
  write("set_task_completion", "Complete or reopen one lead task.", "PUT", "/task/{taskId}/", { taskId, is_complete: bool }),
]);

const capsulePage = { "page?": int(1, 100000), "perPage?": limit };
const capsuleParent = { entity: choice("parties", "opportunities"), entityId: int() };
const capsuleLink = ({ entity, entityId }) => entity === "parties" ? { party: { id: entityId } } : { opportunity: { id: entityId } };
const capsule = service({
  id: "capsule", name: "Capsule CRM", category, base: "https://api.capsulecrm.com/api/v2", verify: "/users/current",
  url: "https://developer.capsulecrm.com/v2/overview/authentication",
  description: "Look up people and organisations, check opportunity milestones, add notes and schedule follow-ups.",
  help: "Generate a token under My Preferences > API Authentication Tokens in Capsule. Use read access for searches and lookups. Add write access only to maintain contacts, opportunities, notes or tasks.",
}, [
  get("list_parties", "Browse people and organisations.", "/parties?perPage=20", capsulePage),
  get("search_parties", "Find people or organisations by name, postcode or phone number.", "/parties/search?perPage=20",
    { q: text("Contact search", 200), ...capsulePage }),
  get("get_party", "Read one person or organisation and its tags.", "/parties/{partyId}?embed=tags", { partyId: int() }),
  get("list_employees", "Browse the people associated with an organisation.", "/parties/{organisationId}/people?perPage=20",
    { organisationId: int(), ...capsulePage }),
  get("list_opportunities", "Browse the sales opportunities in Capsule.", "/opportunities?perPage=20", capsulePage),
  get("search_opportunities", "Find opportunities by search term.", "/opportunities/search?perPage=20", { q: text("Opportunity search", 200), ...capsulePage }),
  get("list_party_opportunities", "Find opportunities for one person or organisation.", "/parties/{partyId}/opportunities?perPage=20",
    { partyId: int(), ...capsulePage }),
  get("get_opportunity", "Read a sale with its main contact and milestone.", "/opportunities/{opportunityId}?embed=party,milestone", { opportunityId: int() }),
  get("list_pipelines", "Find active sales pipelines.", "/pipelines?perPage=25", capsulePage),
  get("list_milestones", "Find milestone IDs for a specific pipeline.", "/pipelines/{pipelineId}/milestones?perPage=25", { pipelineId: int(), ...capsulePage }),
  get("list_entries", "Read activity history for one party or opportunity.", "/{entity}/{entityId}/entries?perPage=15", { ...capsuleParent, ...capsulePage }),
  get("get_entry", "Read an individual history entry.", "/entries/{entryId}", { entryId: int() }),
  get("list_tasks", "Review tasks by status. Defaults to open.", "/tasks?perPage=20", { ...capsulePage, "status?": choice("open", "completed", "pending") }),
  get("get_task", "Inspect one task and its due date.", "/tasks/{taskId}", { taskId: int() }),
  write("create_person", "Create one person, optionally at an existing organisation.", "POST", "/parties",
    { firstName, lastName, email, "jobTitle?": jobTitle, "organisationId?": int() }, ({ firstName, lastName, email, jobTitle, organisationId }) => ({ party: {
      type: "person", firstName, lastName, jobTitle, emailAddresses: [{ type: "Work", address: email }], organisation: organisationId ? { id: organisationId } : undefined,
    } })),
  write("create_organisation", "Create one organisation.", "POST", "/parties", { name, "about?": text("Organisation description", 2000) },
    ({ name, about }) => ({ party: { type: "organisation", name, about } })),
  write("update_party_about", "Replace a person or organisation's description.", "PUT", "/parties/{partyId}",
    { partyId: int(), about: text("Contact description", 2000) }, ({ about }) => ({ party: { about } })),
  write("set_opportunity_milestone", "Move one opportunity to a milestone from its pipeline. This can trigger workflows.", "PUT", "/opportunities/{opportunityId}",
    { opportunityId: int(), milestoneId: int() }, ({ milestoneId }) => ({ opportunity: { milestone: { id: milestoneId } } })),
  write("set_expected_close_date", "Update the forecast close date for one opportunity.", "PUT", "/opportunities/{opportunityId}",
    { opportunityId: int(), expectedCloseOn: date }, ({ expectedCloseOn }) => ({ opportunity: { expectedCloseOn } })),
  write("create_note", "Record a note on one contact or opportunity.", "POST", "/entries", { ...capsuleParent, content: note },
    args => ({ entry: { ...capsuleLink(args), type: "note", content: args.content } })),
  write("create_task", "Schedule one follow-up for a party or opportunity.", "POST", "/tasks", { ...capsuleParent, description: task, dueOn: date },
    args => ({ task: { ...capsuleLink(args), description: args.description, dueOn: args.dueOn } })),
  write("set_task_status", "Complete or reopen a task.", "PUT", "/tasks/{taskId}",
    { taskId: int(), status: choice("COMPLETED", "OPEN") }, ({ status }) => ({ task: { status } })),
]);

const copperPage = { "page_number?": int(1, 100000), "page_size?": limit };
const copperSearch = ({ page_number = 1, page_size = 20, ...filters }) => ({ page_number, page_size, ...filters });
const copperParent = object({ type: choice("person", "company", "lead", "opportunity"), id: int() });
const copperNote = { category: "user", id: 0 };
const copperTaskStatus = choice("Open", "Completed");
const copper = service({
  id: "copper", name: "Copper CRM", category, base: "https://api.copper.com/developer_api/v1", verify: "/users/me",
  url: "https://developer.copper.com/introduction/authentication.html",
  headers: { "X-PW-UserEmail": "{email}", "X-PW-AccessToken": "{token}", "X-PW-Application": "developer_api", "Content-Type": "application/json" },
  description: "Find leads, people, companies and opportunities, inspect pipelines, log notes and manage follow-up tasks.",
  help: "In Copper, go to System settings > API Keys and generate a dedicated key. Enter email:token using the email of the user who generated it. The key uses that user's access, so limit it to the CRM records and changes you need.",
}, [
  readPost("search_people", "Find people by full name or company IDs.", "/people/search", { ...copperPage, "name?": name, "company_ids?": list(int(), 10) }, copperSearch),
  readPost("get_person_by_email", "Look up one person by exact email address.", "/people/fetch_by_email", { email }),
  get("get_person", "Read a person's contact and company details.", "/people/{personId}", { personId: int() }),
  readPost("search_companies", "Browse companies or filter by full name.", "/companies/search", { ...copperPage, "name?": name }, copperSearch),
  get("get_company", "Read a company by ID.", "/companies/{companyId}", { companyId: int() }),
  readPost("search_leads", "Find leads by name or lead status. Converted leads are excluded by default.", "/leads/search",
    { ...copperPage, "name?": name, "status_ids?": list(int(), 10), "include_converted_leads?": bool }, copperSearch),
  get("get_lead", "Inspect one lead and its qualification status.", "/leads/{leadId}", { leadId: int() }),
  get("list_lead_statuses", "Find lead status IDs for filtering.", "/lead_statuses"),
  get("list_pipelines", "Find pipelines and their IDs.", "/pipelines"),
  get("list_pipeline_stages", "Check stage IDs for one pipeline.", "/pipeline_stages/pipeline/{pipelineId}", { pipelineId: int() }),
  readPost("search_opportunities", "Find opportunities by name, company, pipeline or stage.", "/opportunities/search", {
    ...copperPage, "name?": name, "company_ids?": list(int(), 10), "pipeline_ids?": list(int(), 10), "pipeline_stage_ids?": list(int(), 10),
  }, copperSearch),
  get("get_opportunity", "Check a sale's status and pipeline stage.", "/opportunities/{opportunityId}", { opportunityId: int() }),
  readPost("search_tasks", "Find tasks by status or assignee.", "/tasks/search",
    { ...copperPage, "statuses?": list(copperTaskStatus, 2), "assignee_ids?": list(int(), 10) }, copperSearch),
  get("get_task", "Inspect a task's status, due date and related record.", "/tasks/{taskId}", { taskId: int() }),
  readPost("list_notes", "Review note activities on one CRM record.", "/activities/search", { parent: copperParent, ...copperPage },
    args => ({ ...copperSearch(args), activity_types: [copperNote] })),
  write("create_person", "Create one person with a work email, optionally linked to a company.", "POST", "/people",
    { name, email, "title?": jobTitle, "company_id?": int() }, ({ name, email, title, company_id }) => ({ name, title, company_id, emails: [{ email, category: "work" }] })),
  write("update_person_title", "Correct a person's job title.", "PUT", "/people/{personId}", { personId: int(), title: jobTitle }),
  write("create_company", "Add a company with an optional email domain and description.", "POST", "/companies",
    { name, "email_domain?": domain, "details?": text("Company description", 2000) }),
  write("create_lead", "Create one unconverted lead with a work email.", "POST", "/leads", { name, email, "title?": jobTitle },
    ({ name, email, title }) => ({ name, title, email: { email, category: "work" } })),
  write("set_opportunity_stage", "Move one opportunity to a stage in its pipeline. This can trigger workflows.", "PUT", "/opportunities/{opportunityId}",
    { opportunityId: int(), pipeline_stage_id: int() }),
  write("create_note", "Log one internal note on a CRM record.", "POST", "/activities", { parent: copperParent, details: note },
    ({ parent, details }) => ({ parent, type: copperNote, details })),
  write("create_task", "Create a follow-up linked to a CRM record.", "POST", "/tasks", {
    name: task, related_resource: copperParent, "due_date?": { ...int(1, 4102444800), description: "Due time in Unix seconds", examples: [1800000000] },
  }),
  write("set_task_status", "Complete or reopen a task.", "PUT", "/tasks/{taskId}", { taskId: int(), status: copperTaskStatus }),
]);

export default [attio, close, capsule, copper];
