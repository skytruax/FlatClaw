import { bearer, bool, choice, get, id, int, list, object, readPost, service, text, write } from "./operations.mjs";

const sales = "Sales & support";
const marketing = "Marketing";
const finance = "Finance";
const limit = int(1, 50);
const page = { "page?": int(1, 1000000) };
const offsetPage = { "limit?": limit, "offset?": int(0, 1000000) };
const cursor = text("Cursor from the previous page, not the full URL", 2048);
const afterPage = { "limit?": limit, "after?": cursor };
const direction = choice("asc", "desc");
const email = {
  ...text("One email address", 254), pattern: "^[^\\s@,;<>:/]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,63}$", examples: ["person@example.com"],
};
const firstName = text("First name", 100);
const lastName = text("Last name", 100);
const note = text("Internal note", 4000);
const noBody = () => undefined;

const contactFields = "firstname,lastname,email,phone,company,jobtitle,city";
const companyFields = "name,domain,phone,city,country,industry";
const dealFields = "dealname,amount,dealstage,closedate";
const crmSearch = { query: text("Words to match in the record's searchable properties", 500), ...afterPage };
const searchBody = fields => ({ query, limit = 25, after }) => ({ query, limit, after, properties: fields.split(",") });
const crmCreate = properties => ({ properties });
const crmEdit = ({ field, value }) => ({ properties: { [field]: value } });
const hubspot = service({
  id: "hubspot", name: "HubSpot", category: sales, base: "https://api.hubapi.com/crm/v3/objects", verify: "/contacts?limit=1",
  url: "https://developers.hubspot.com/docs/guides/apps/private-apps/overview",
  description: "Search contacts, companies and deals, check linked records and maintain CRM details and deal stages.",
  help: "Use a private app token with crm.objects.contacts.read, crm.objects.companies.read and crm.objects.deals.read. Add the matching .write scopes only for records you want to change.",
}, [
  get("list_contacts", "Look up recent contacts.", "/contacts?limit=25", afterPage),
  get("list_companies", "List companies.", "/companies?limit=25", afterPage),
  get("list_deals", "Track deal amounts and pipeline stages.", `/deals?limit=25&properties=${dealFields}`, afterPage),
  get("get_contact", "Read a contact and linked companies and deals.", `/contacts/{contactId}?properties=${contactFields}&associations=companies,deals`),
  get("get_company", "Read a company and linked contacts and deals.", `/companies/{companyId}?properties=${companyFields}&associations=contacts,deals`),
  get("get_deal", "Inspect a deal, pipeline, owner and linked records.", `/deals/{dealId}?properties=${dealFields},pipeline,hubspot_owner_id&associations=contacts,companies`),
  readPost("search_contacts", "Find contacts by name, phone or email.", "/contacts/search", crmSearch, searchBody(contactFields)),
  readPost("search_companies", "Find companies by name or domain.", "/companies/search", crmSearch, searchBody(companyFields)),
  readPost("search_deals", "Find deals by name and check stages.", "/deals/search", crmSearch, searchBody(`${dealFields},pipeline`)),
  write("create_contact", "Create a CRM contact by email.", "POST", "/contacts", {
    email, "firstname?": firstName, "lastname?": lastName, "company?": text("Company name", 200), "jobtitle?": text("Job title", 150),
  }, crmCreate),
  write("update_contact", "Change one contact detail without replacing other properties.", "PATCH", "/contacts/{contactId}", {
    field: choice("firstname", "lastname", "phone", "company", "jobtitle", "city"), value: text("New value", 200),
  }, crmEdit),
  write("create_company", "Add a company to the CRM.", "POST", "/companies", {
    name: text("Company name", 200), "city?": text("City", 100), "country?": text("Country", 100), "phone?": text("Office phone", 40),
  }, crmCreate),
  write("update_company", "Change one company detail.", "PATCH", "/companies/{companyId}", {
    field: choice("name", "city", "country", "phone"), value: text("New value", 200),
  }, crmEdit),
  write("create_deal", "Create a deal using the internal pipeline and stage IDs.", "POST", "/deals", {
    dealname: text("Deal name", 200), pipeline: id, dealstage: id, "description?": text("Deal description", 2000),
  }, crmCreate),
  write("update_deal_stage", "Move a deal to a stage in its current pipeline.", "PATCH", "/deals/{dealId}",
    { dealstage: id }, ({ dealstage }) => ({ properties: { dealstage } })),
]);

const stripePage = { "limit?": limit, "starting_after?": id };
const form = { form: true };
const stripe = service({
  id: "stripe", name: "Stripe", category: finance, base: "https://api.stripe.com/v1", verify: "/balance",
  url: "https://dashboard.stripe.com/apikeys",
  description: "Review balances, invoices, subscriptions and prices. Maintain customer details and product descriptions without taking payments.",
  help: "Use a restricted key with Balance and Invoices read access. Add Customers, Subscriptions, Products and Prices read as needed. Only Customers or Products need write access for edits. Do not use an unrestricted secret key.",
}, [
  get("get_balance", "Check available and pending balances.", "/balance"),
  get("list_invoices", "Review recent invoices by customer, subscription or status.", "/invoices?limit=10", {
    ...stripePage, "customer?": id, "subscription?": id, "status?": choice("draft", "open", "paid", "uncollectible", "void"),
  }),
  get("get_invoice", "Inspect one invoice and its totals.", "/invoices/{invoiceId}"),
  get("list_invoice_lines", "Review line items on an invoice.", "/invoices/{invoiceId}/lines", stripePage),
  get("list_customers", "Find customers by exact email or browse recent records.", "/customers", { ...stripePage, "email?": email }),
  get("get_customer", "Look up a customer's billing profile.", "/customers/{customerId}"),
  get("list_subscriptions", "Check subscriptions for a customer, price or lifecycle state.", "/subscriptions", {
    ...stripePage, "customer?": id, "price?": id,
    "status?": choice("active", "all", "canceled", "ended", "incomplete", "incomplete_expired", "past_due", "paused", "trialing", "unpaid"),
  }),
  get("get_subscription", "Inspect subscription items and renewal settings.", "/subscriptions/{subscriptionId}"),
  get("list_products", "Browse products by active status.", "/products", { ...stripePage, "active?": bool }),
  get("get_product", "Inspect a product and its default price ID.", "/products/{productId}"),
  get("list_prices", "Find prices for a product by type and active status.", "/prices", {
    ...stripePage, "product?": id, "active?": bool, "type?": choice("one_time", "recurring"),
  }),
  get("get_price", "Check a price's currency, amount and billing interval.", "/prices/{priceId}"),
  write("create_customer", "Create a customer without a payment method or subscription.", "POST", "/customers",
    { email, name: text("Customer name", 200), "description?": text("Customer description") }, undefined, form),
  write("update_customer_name", "Correct the name on a customer record.", "POST", "/customers/{customerId}",
    { name: text("Customer name", 200) }, undefined, form),
  write("update_customer_description", "Replace a customer's internal description.", "POST", "/customers/{customerId}",
    { description: text("Customer description") }, undefined, form),
  write("update_product_description", "Replace a customer-facing product description without changing prices.", "POST", "/products/{productId}",
    { description: text("Product description", 2000) }, undefined, form),
]);

const intercomPage = { "per_page?": limit, "starting_after?": cursor };
const intercomSearch = field => ({ per_page = 20, starting_after, ...filter }) => ({
  query: { field, operator: "=", value: filter[field] }, pagination: { per_page, starting_after },
});
const adminId = { ...id, description: "Your Intercom admin ID from get_profile" };
const intercom = service({
  id: "intercom", name: "Intercom", category: sales, base: "https://api.intercom.io", verify: "/me",
  url: "https://developers.intercom.com/",
  description: "Find support threads and customer histories, add internal notes, tag contacts, assign conversations and resolve cases.",
  help: "Use a US workspace access token with read access to your profile, conversations, contacts, companies and tags. Enable conversation or contact write access only for the changes you need.",
}, [
  get("list_conversations", "Review recent conversations.", "/conversations?per_page=15", intercomPage),
  get("get_conversation", "Read a support thread by ID.", "/conversations/{conversationId}"),
  get("list_contacts", "Find customer records.", "/contacts?per_page=20", intercomPage),
  get("get_profile", "Find the connected admin's ID for notes and assignments.", "/me"),
  get("get_contact", "Read a customer profile by Intercom ID.", "/contacts/{contactId}"),
  get("list_contact_companies", "Find a contact's associated companies.", "/contacts/{contactId}/companies", { ...page, "per_page?": limit }),
  get("list_contact_notes", "Review internal notes on a contact.", "/contacts/{contactId}/notes", { ...page, "per_page?": limit }),
  get("list_contact_tags", "Inspect the tags on one contact.", "/contacts/{contactId}/tags"),
  get("get_tag", "Look up a workspace tag by ID.", "/tags/{tagId}"),
  readPost("search_contacts", "Look up contacts by exact email.", "/contacts/search", { email, ...intercomPage }, intercomSearch("email")),
  readPost("search_conversations", "Find conversations by state.", "/conversations/search",
    { state: choice("open", "closed", "snoozed"), ...intercomPage }, intercomSearch("state")),
  write("add_contact_note", "Add an internal note to a contact.", "POST", "/contacts/{contactId}/notes", { body: note }),
  write("tag_contact", "Apply an existing tag to one contact. This can trigger workflows.", "POST", "/contacts/{contactId}/tags",
    { tagId: id }, ({ tagId }) => ({ id: tagId })),
  write("add_conversation_note", "Add a private note, not a customer reply.", "POST", "/conversations/{conversationId}/reply",
    { admin_id: adminId, body: note }, ({ admin_id, body }) => ({ type: "admin", message_type: "note", admin_id, body })),
  write("assign_conversation", "Assign a thread to an admin or team without reopening closed threads.", "POST", "/conversations/{conversationId}/parts",
    { admin_id: adminId, assignee_id: id, type: choice("admin", "team") },
    ({ admin_id, assignee_id, type }) => ({ message_type: "assignment", type, admin_id, assignee_id, skip_reopen: true })),
  write("set_conversation_state", "Open or close a thread without sending a reply.", "POST", "/conversations/{conversationId}/parts",
    { admin_id: adminId, action: choice("open", "close") },
    ({ admin_id, action }) => ({ message_type: action, admin_id, type: action === "close" ? "admin" : undefined })),
  write("rename_conversation", "Change a conversation's title.", "PUT", "/conversations/{conversationId}", { title: text("Conversation title", 200) }),
]);

const typeformPage = { ...page, "page_size?": limit };
const formTitle = text("Form title", 200);
const workspaceName = text("Workspace name", 100);
const typeform = service({
  id: "typeform", name: "Typeform", category: marketing, base: "https://api.typeform.com", verify: "/forms?page_size=1",
  url: "https://admin.typeform.com/account#/section/tokens",
  description: "Search surveys and responses, inspect translations and themes, build private forms and organize workspaces.",
  help: "Use a personal token with forms:read and responses:read. Add themes:read and workspaces:read for lookups, forms:write or workspaces:write for changes.",
}, [
  get("list_forms", "Find forms and surveys by title or workspace.", "/forms?page_size=20", {
    ...typeformPage, "search?": text("Title search", 200), "workspace_id?": id, "sort_by?": choice("created_at", "last_updated_at"), "order_by?": direction,
  }),
  get("list_responses", "Read survey responses. Page by cursor or filter by a time range in Unix seconds.", "/forms/{formId}/responses?page_size=15", {
    "page_size?": limit, "before?": cursor, "after?": cursor, "since?": int(0), "until?": int(0),
    "query?": text("Exact phrase in answers, hidden fields or variables", 200), "response_type?": choice("completed", "partial", "started"),
  }),
  get("get_form", "Inspect questions, logic and form settings.", "/forms/{formId}"),
  get("get_form_messages", "Review a form's labels and validation messages.", "/forms/{formId}/messages"),
  get("get_translation_statuses", "Check translation progress by language.", "/forms/{formId}/translations/status"),
  get("list_workspaces", "Browse workspaces or search by name.", "/workspaces", { ...typeformPage, "search?": text("Workspace search", 100) }),
  get("get_workspace", "Read one workspace and its form count.", "/workspaces/{workspaceId}"),
  get("list_themes", "Find available themes.", "/themes", typeformPage),
  get("get_theme", "Inspect a theme's colors and typography.", "/themes/{themeId}"),
  write("create_form", "Create a private survey with up to 20 questions in the default workspace.", "POST", "/forms", {
    title: formTitle, questions: list(object({
      title: text("Question", 300), type: choice("short_text", "long_text", "yes_no", "email", "number"), "required?": bool,
    }), 20),
  }, ({ title, questions }) => ({
    title, settings: { is_public: false },
    fields: questions.map(({ title, type, required = false }) => ({ title, type, validations: { required } })),
  })),
  write("rename_form", "Change the form title without replacing questions.", "PATCH", "/forms/{formId}",
    { title: formTitle }, ({ title }) => [{ op: "replace", path: "/title", value: title }]),
  write("set_form_theme", "Apply an existing theme to one form.", "PATCH", "/forms/{formId}",
    { themeId: id }, ({ themeId }) => [{ op: "replace", path: "/theme", value: { href: `https://api.typeform.com/themes/${themeId}` } }]),
  write("create_workspace", "Create an empty workspace in your account.", "POST", "/workspaces", { name: workspaceName }),
  write("rename_workspace", "Change a workspace name without changing members.", "PATCH", "/workspaces/{workspaceId}",
    { name: workspaceName }, ({ name }) => [{ op: "replace", path: "/name", value: name }]),
]);

const locale = { "localeId?": id };
const cmsLocale = { "cmsLocaleId?": id };
const cmsItems = { ...offsetPage, ...cmsLocale, "name?": text("Exact item name", 200), "slug?": text("Exact item slug", 200) };
const itemName = text("Item name", 200);
const webflow = service({
  id: "webflow", name: "Webflow", category: marketing, base: "https://api.webflow.com/v2", verify: "/sites",
  url: "https://developers.webflow.com/data/docs/authentication",
  description: "Compare staged and live CMS items, review pages, assets and form submissions, and edit drafts and metadata without publishing.",
  help: "Use a site token with sites:read, pages:read and cms:read. Add assets:read or forms:read for those lists and cms:write, pages:write or assets:write only for edits.",
}, [
  get("list_sites", "Find sites.", "/sites"),
  get("list_pages", "Review website pages by locale.", "/sites/{siteId}/pages?limit=25", { ...offsetPage, ...locale }),
  get("list_collections", "Inspect CMS collections.", "/sites/{siteId}/collections"),
  get("get_site", "Find site and CMS locale IDs.", "/sites/{siteId}"),
  get("get_page", "Read page metadata and SEO settings.", "/pages/{pageId}", locale),
  get("get_page_content", "Read a page of static content nodes.", "/pages/{pageId}/dom?limit=25", { ...offsetPage, ...locale }),
  get("get_collection", "Check collection field types and required fields.", "/collections/{collectionId}"),
  get("list_items", "Browse staged collection items by name or slug.", "/collections/{collectionId}/items?limit=25", cmsItems),
  get("get_item", "Inspect a single staged collection item.", "/collections/{collectionId}/items/{itemId}", cmsLocale),
  get("list_live_items", "List currently published collection items.", "/collections/{collectionId}/items/live?limit=25", cmsItems),
  get("get_live_item", "Read the live version of an item for comparison.", "/collections/{collectionId}/items/{itemId}/live", cmsLocale),
  get("list_forms", "List forms defined on a site.", "/sites/{siteId}/forms?limit=25", offsetPage),
  get("get_form", "Inspect a form and its fields.", "/forms/{formId}"),
  get("list_form_submissions", "Review submissions to one form.", "/sites/{siteId}/forms/{formId}/submissions?limit=15", offsetPage),
  get("list_assets", "Review assets and image alt text by folder or locale.", "/sites/{siteId}/assets?limit=25", { ...offsetPage, ...locale, "folderId?": id }),
  write("create_draft_item", "Create one primary-locale draft in a collection requiring only name and slug.", "POST", "/collections/{collectionId}/items/insert", {
    name: itemName, slug: { ...text("Lowercase words separated by hyphens", 200), pattern: "^[a-z0-9]+(-[a-z0-9]+)*$", examples: ["new-item"] },
  }, ({ name, slug }) => ({ items: [{ isDraft: true, fieldData: { name, slug } }] })),
  write("rename_item", "Save a new CMS item name as a draft without changing its slug or live version.", "PATCH", "/collections/{collectionId}/items",
    { itemId: id, name: itemName, ...cmsLocale }, ({ itemId, name, cmsLocaleId }) => ({ items: [{ id: itemId, cmsLocaleId, isDraft: true, fieldData: { name } }] })),
  write("update_page_title", "Change the title in a page's settings.", "PUT", "/pages/{pageId}", { title: text("Page title", 200) }),
  write("update_asset_alt_text", "Set descriptive alt text on an image asset.", "PATCH", "/assets/{assetId}", { altText: text("Image description", 500) }),
]);

const resendPage = { "limit?": limit, "after?": { ...id, description: "ID of the last record on the previous page" } };
const resend = service({
  id: "resend", name: "Resend", category: marketing, base: "https://api.resend.com", verify: "/domains",
  url: "https://resend.com/api-keys",
  description: "Check delivery status and domains, review contact preferences, and maintain contacts and segments without sending broadcasts.",
  help: "Use a dedicated Full access API key for reads and contact or segment changes. Resend's Sending access keys cannot read account data.",
}, [
  get("list_emails", "Review email delivery status.", "/emails?limit=20", resendPage),
  get("list_domains", "Check verified sending domains.", "/domains", resendPage),
  get("list_contacts", "Browse contacts and unsubscribe status.", "/contacts", resendPage),
  get("get_contact", "Look up one contact by ID.", "/contacts/{contactId}"),
  get("list_segments", "Find audience segments.", "/segments", resendPage),
  get("get_segment", "Inspect a segment by ID.", "/segments/{segmentId}"),
  get("list_segment_contacts", "Browse contacts in one segment.", "/segments/{segmentId}/contacts", resendPage),
  get("list_contact_segments", "Check which segments contain a contact.", "/contacts/{contactId}/segments", resendPage),
  get("list_topics", "Review available subscription topics.", "/topics", resendPage),
  get("list_contact_topics", "Check a contact's topic preferences.", "/contacts/{contactId}/topics", resendPage),
  get("list_broadcasts", "Review broadcast statuses without sending messages.", "/broadcasts", resendPage),
  write("create_contact", "Create one contact who has already opted in.", "POST", "/contacts", { email, "first_name?": firstName, "last_name?": lastName }),
  write("update_contact_name", "Correct a contact's name without changing subscriptions.", "PATCH", "/contacts/{contactId}",
    { first_name: firstName, "last_name?": lastName }),
  write("unsubscribe_contact", "Unsubscribe one contact from all broadcasts.", "PATCH", "/contacts/{contactId}", {}, () => ({ unsubscribed: true })),
  write("create_segment", "Create an empty contact segment.", "POST", "/segments", { name: text("Segment name", 100) }),
  write("add_contact_to_segment", "Add one contact to a segment. This can trigger automations.", "POST", "/contacts/{contactId}/segments/{segmentId}", {}, noBody),
  write("remove_contact_from_segment", "Remove one segment membership without deleting the contact.", "DELETE", "/contacts/{contactId}/segments/{segmentId}", {}, noBody),
]);

const brevoPage = { ...offsetPage, "sort?": direction };
const listName = text("List name", 100);
const oneEmail = ({ email }) => ({ emails: [email] });
const brevo = service({
  id: "brevo", name: "Brevo", category: marketing, base: "https://api.brevo.com/v3", verify: "/contacts/lists?limit=1",
  url: "https://app.brevo.com/settings/keys/api", headers: { "api-key": "{token}" },
  description: "Find contacts and lists, check campaign and delivery results, and organize list membership one contact at a time.",
  help: "Generate a dedicated API key under SMTP & API, not an SMTP key. Brevo keys have broad access. These tools read contacts, campaigns and reports and change only contacts and lists.",
}, [
  get("list_contacts", "Browse contacts by creation order, optionally in a segment.", "/contacts?limit=25", { ...brevoPage, "segmentId?": int() }),
  get("get_contact", "Look up a contact by numeric ID and check list memberships.", "/contacts/{contactId}?identifierType=contact_id"),
  get("list_folders", "Find folders that contain contact lists.", "/contacts/folders", brevoPage),
  get("get_folder", "Inspect one contact folder.", "/contacts/folders/{folderId}"),
  get("list_folder_lists", "Browse lists in a specific folder.", "/contacts/folders/{folderId}/lists", brevoPage),
  get("list_contact_lists", "Browse contact lists across folders.", "/contacts/lists", brevoPage),
  get("get_list", "Inspect a list and its parent folder.", "/contacts/lists/{listId}"),
  get("list_members", "Page through the members of one contact list.", "/contacts/lists/{listId}/contacts?limit=25", brevoPage),
  get("list_email_campaigns", "Review campaign status and aggregate results without HTML bodies.", "/emailCampaigns?limit=20&statistics=globalStats&excludeHtmlContent=true", {
    ...brevoPage, "type?": choice("classic", "trigger"), "status?": choice("draft", "queued", "sent", "suspended", "archive", "inProcess", "inReview", "cancelled"),
  }),
  get("get_email_campaign", "Check one campaign's global engagement statistics.", "/emailCampaigns/{campaignId}?statistics=globalStats&excludeHtmlContent=true"),
  get("get_delivery_report", "Summarize transactional email delivery over the last 1 to 90 days.", "/smtp/statistics/aggregatedReport",
    { days: int(1, 90), "tag?": text("Transactional email tag", 100) }),
  write("create_contact", "Create one opted-in contact without overwriting an existing record.", "POST", "/contacts", { email }),
  write("update_contact_name", "Update the standard FIRSTNAME and LASTNAME attributes of one contact.", "PUT", "/contacts/{contactId}?identifierType=contact_id",
    { firstName, lastName }, ({ firstName, lastName }) => ({ attributes: { FIRSTNAME: firstName, LASTNAME: lastName } })),
  write("create_list", "Create an empty contact list in a folder.", "POST", "/contacts/lists", { folderId: int(), name: listName }),
  write("rename_list", "Rename a list without moving it.", "PUT", "/contacts/lists/{listId}", { name: listName }),
  write("add_contact_to_list", "Add one existing contact to a list. This can trigger automations.", "POST", "/contacts/lists/{listId}/contacts/add", { email }, oneEmail),
  write("remove_contact_from_list", "Remove one list membership without deleting the contact.", "POST", "/contacts/lists/{listId}/contacts/remove", { email }, oneEmail),
]);

const mailerPage = { ...page, "limit?": limit };
const subscriberPage = { "limit?": limit, "cursor?": cursor, "status?": choice("active", "unsubscribed", "unconfirmed", "bounced", "junk") };
const subscribersQuery = ({ cursor, status, limit }) => ({ cursor, limit, "filter[status]": status });
const mailerGroupName = text("Group name", 255);
const mailerlite = service({
  id: "mailerlite", name: "MailerLite", category: marketing, base: "https://connect.mailerlite.com/api", verify: "/groups?limit=1",
  url: "https://dashboard.mailerlite.com/integrations/api",
  description: "Review subscribers, groups, forms, segments and campaign results. Correct names, handle unsubscribes and organize groups.",
  help: "Generate a token under Integrations > MailerLite API. Use a user with read access to the audience, forms and campaigns and edit access to subscribers and groups only if needed.",
}, [
  get("list_subscribers", "Find subscribers by status. Continue with meta.next_cursor.", "/subscribers?limit=25", subscriberPage, subscribersQuery),
  get("get_subscriber", "Read one subscriber's fields, status and groups by ID.", "/subscribers/{subscriberId}"),
  get("list_groups", "Find groups by partial name.", "/groups?limit=25", { ...mailerPage, "name?": mailerGroupName },
    ({ page, limit, name }) => ({ page, limit, "filter[name]": name })),
  get("list_group_subscribers", "Page through members of a group by status.", "/groups/{groupId}/subscribers?limit=25", subscriberPage, subscribersQuery),
  get("list_segments", "Browse dynamic segments and engagement rates.", "/segments?limit=25", mailerPage),
  get("list_segment_subscribers", "Find subscribers matching a segment.", "/segments/{segmentId}/subscribers?limit=25", subscriberPage, subscribersQuery),
  get("list_fields", "Inspect subscriber field names, keys and types.", "/fields?limit=25", mailerPage),
  get("list_forms", "Find signup forms by type.", "/forms/{type}?limit=25", { type: choice("popup", "embedded", "promotion"), ...mailerPage }),
  get("get_form", "Inspect signup form details and conversions.", "/forms/{formId}"),
  get("list_form_subscribers", "Review signups from one form.", "/forms/{formId}/subscribers?limit=25", subscriberPage, subscribersQuery),
  get("list_campaigns", "Browse campaigns and delivery statistics by status.", "/campaigns?limit=15",
    { ...mailerPage, "status?": choice("draft", "ready", "sent") }, ({ page, limit, status }) => ({ page, limit, "filter[status]": status })),
  get("get_campaign", "Review delivery and engagement results for one campaign.", "/campaigns/{campaignId}"),
  write("update_subscriber_name", "Correct a subscriber's name without replacing their groups.", "PUT", "/subscribers/{subscriberId}",
    { firstName, lastName }, ({ firstName, lastName }) => ({ fields: { name: firstName, last_name: lastName } })),
  write("unsubscribe_subscriber", "Mark one subscriber as unsubscribed.", "PUT", "/subscribers/{subscriberId}", {}, () => ({ status: "unsubscribed" })),
  write("create_group", "Create an empty subscriber group.", "POST", "/groups", { name: mailerGroupName }),
  write("rename_group", "Change the name of a group.", "PUT", "/groups/{groupId}", { name: mailerGroupName }),
  write("add_subscriber_to_group", "Add one subscriber to a group. This can trigger automations.", "POST", "/subscribers/{subscriberId}/groups/{groupId}", {}, noBody),
  write("remove_subscriber_from_group", "Remove one membership, keeping the subscriber.", "DELETE", "/subscribers/{subscriberId}/groups/{groupId}", {}, noBody),
]);

const kitPage = { "per_page?": limit, "after?": { ...cursor, description: "end_cursor from the preceding page" } };
const kitSubscribers = { ...kitPage, "status?": choice("active", "inactive", "bounced", "complained", "cancelled", "all") };
const tagName = text("Tag name", 100);
const kit = service({
  id: "kit", name: "Kit (ConvertKit)", category: marketing, base: "https://api.kit.com/v4", verify: "/tags?per_page=1",
  url: "https://app.kit.com/account_settings/developer_settings", headers: { "X-Kit-Api-Key": "{token}" },
  description: "Find subscribers and signups, review sequences and email performance, and maintain tags or honor unsubscribe requests.",
  help: "Create a restricted V4 API key with tags:read, subscribers:read and forms:read, segments:read, custom_fields:read or emails:read as needed. Changes use tags:write, subscribers:write or subscribers:unsubscribe, not emails:send.",
}, [
  get("list_subscribers", "Find subscribers by email and status. Use all to include inactive addresses.", "/subscribers?per_page=25",
    { ...kitSubscribers, "email_address?": email }),
  get("get_subscriber", "Inspect one subscriber's status and fields.", "/subscribers/{subscriberId}"),
  get("get_subscriber_stats", "Review a subscriber's engagement statistics.", "/subscribers/{subscriberId}/stats"),
  get("list_tags", "Browse subscriber tags and their IDs.", "/tags?per_page=25", kitPage),
  get("list_subscriber_tags", "Check the tags on one subscriber.", "/subscribers/{subscriberId}/tags?per_page=25", kitPage),
  get("list_tag_subscribers", "Find subscribers with a tag.", "/tags/{tagId}/subscribers?per_page=25", kitSubscribers),
  get("list_segments", "Browse saved subscriber segments.", "/segments?per_page=25", kitPage),
  get("list_custom_fields", "Review available subscriber custom fields.", "/custom_fields?per_page=25", kitPage),
  get("list_forms", "Find signup forms and landing pages by status.", "/forms?per_page=25",
    { ...kitPage, "status?": choice("active", "archived", "trashed", "all") }),
  get("list_form_subscribers", "Review signups from one form.", "/forms/{formId}/subscribers?per_page=25", kitSubscribers),
  get("list_sequences", "Find email sequences.", "/sequences?per_page=25", kitPage),
  get("list_sequence_subscribers", "Review subscribers enrolled in a sequence.", "/sequences/{sequenceId}/subscribers?per_page=25", kitSubscribers),
  get("list_broadcasts", "Browse broadcast summaries by status.", "/broadcasts?per_page=20&slim=true",
    { ...kitPage, "status?": choice("draft", "scheduled", "sending", "completed", "aborted") }),
  get("get_broadcast_stats", "Review the results of a single broadcast.", "/broadcasts/{broadcastId}/stats"),
  write("create_tag", "Create a subscriber tag.", "POST", "/tags", { name: tagName }),
  write("rename_tag", "Rename an existing tag.", "PUT", "/tags/{tagId}", { name: tagName }),
  write("tag_subscriber", "Apply a tag to one subscriber. This can trigger automations.", "POST", "/tags/{tagId}/subscribers/{subscriberId}", {}, noBody),
  write("untag_subscriber", "Remove a tag from one subscriber.", "DELETE", "/tags/{tagId}/subscribers/{subscriberId}", {}, noBody),
  write("unsubscribe_subscriber", "Unsubscribe one subscriber from Kit emails.", "POST", "/subscribers/{subscriberId}/unsubscribe", {}, noBody),
]);

// Help Scout uses cursor pagination for v3 searches, but still takes v2 single-field patches for edits.
const scoutSearch = { "cursor?": cursor, "sortField?": choice("createdAt", "modifiedAt", "number", "waitingSince"), "sortOrder?": direction };
const scoutPatch = (path, value) => ({ op: "replace", path, value });
const helpscout = service({
  id: "helpscout", name: "Help Scout", category: sales, base: "https://api.helpscout.net", verify: "/v2/users/me",
  url: "https://developer.helpscout.com/mailbox-api/overview/authentication/",
  description: "Search support conversations, inspect threads and customers, add notes and update assignment, subject or status.",
  help: "Use an Inbox API OAuth access token from My Apps, not the app secret. Limit the user to the inboxes and directory they need. Changes need conversation edit access. Renew expired tokens.",
}, [
  get("get_profile", "Identify the connected Help Scout user.", "/v2/users/me"),
  get("list_inboxes", "Find accessible inboxes and their IDs.", "/v2/mailboxes", page),
  get("get_inbox", "Inspect a single inbox.", "/v2/mailboxes/{inboxId}"),
  get("list_users", "Look up agents by inbox or exact email.", "/v2/users", { ...page, "mailbox?": int(), "email?": email }),
  get("list_teams", "Find teams for assignment.", "/v2/teams", page),
  get("list_tags", "Browse tags and usage counts.", "/v2/tags", page),
  get("list_customers", "Find customers by name or exact email.", "/v3/customers",
    { "firstName?": firstName, "lastName?": lastName, "email?": email, "cursor?": cursor }),
  get("get_customer", "Read a customer profile.", "/v2/customers/{customerId}"),
  get("list_conversations", "Filter conversations by inbox, customer, tag, assignee or status. Defaults to active.", "/v3/conversations", {
    ...scoutSearch, "inboxId?": int(), "contactId?": int(), "assignedId?": int(), "tag?": tagName, "number?": int(),
    "status?": choice("active", "open", "pending", "closed", "spam", "all"),
  }),
  get("search_conversations", "Search across fields using Help Scout search syntax.", "/v3/conversations/search",
    { query: text("Search expression, e.g. subject:refund AND status:active", 400), ...scoutSearch }),
  get("get_conversation", "Inspect a conversation's status, assignee and customer.", "/v3/conversations/{conversationId}"),
  get("list_threads", "Read a conversation's replies and notes, newest first.", "/v3/conversations/{conversationId}/threads", page),
  write("add_note", "Add an internal note to one conversation.", "POST", "/v2/conversations/{conversationId}/notes", { text: note }),
  write("assign_conversation", "Set the conversation owner to one agent or team.", "PATCH", "/v2/conversations/{conversationId}",
    { assigneeId: int() }, ({ assigneeId }) => scoutPatch("/assignTo", assigneeId)),
  write("update_subject", "Change the conversation subject.", "PATCH", "/v2/conversations/{conversationId}",
    { subject: text("New subject", 200) }, ({ subject }) => scoutPatch("/subject", subject)),
  write("set_conversation_status", "Mark a conversation active, pending or closed.", "PATCH", "/v2/conversations/{conversationId}",
    { status: choice("active", "pending", "closed") }, ({ status }) => scoutPatch("/status", status)),
]);

const frontPage = { "limit?": limit, "page_token?": text("page_token value from _pagination.next", 1024) };
const frontFilter = { ...frontPage, "status?": choice("assigned", "unassigned", "archived") };
const frontQuery = ({ limit, page_token, status }) => ({ limit, page_token, "q[statuses]": status });
const frontTag = ({ tagId }) => ({ tag_ids: [tagId] });
const front = service({
  id: "front", name: "Front", category: sales, base: "https://api2.frontapp.com", verify: "/conversations?limit=1",
  url: "https://dev.frontapp.com/docs/create-and-revoke-api-tokens",
  description: "Triage shared inboxes, read messages and comments, and assign, tag or archive conversations without replying to customers.",
  help: "Create an API token limited to the needed inboxes. Grant conversations:read plus read scopes for inboxes, teammates, messages, comments, tags and contacts as needed. Changes use conversations:write or comments:write.",
}, [
  get("list_inboxes", "Find inboxes accessible to the token.", "/inboxes"),
  get("get_inbox", "Inspect one inbox.", "/inboxes/{inboxId}"),
  get("list_inbox_teammates", "Find possible assignees for one inbox.", "/inboxes/{inboxId}/teammates"),
  get("list_tags", "Browse tags for filtering and triage.", "/tags?limit=25", frontPage),
  get("list_conversations", "Find conversations by assignment or archive status.", "/conversations?limit=20", frontFilter, frontQuery),
  get("list_inbox_conversations", "Browse conversations in one inbox.", "/inboxes/{inboxId}/conversations?limit=20", frontFilter, frontQuery),
  get("list_tag_conversations", "Browse conversations carrying one tag.", "/tags/{tagId}/conversations?limit=20", frontFilter, frontQuery),
  get("get_conversation", "Inspect one conversation and its assignee.", "/conversations/{conversationId}"),
  get("list_messages", "Review a conversation's message history.", "/conversations/{conversationId}/messages?limit=15", frontPage),
  get("get_message", "Read an individual message.", "/messages/{messageId}"),
  get("list_comments", "Review the internal comments on a conversation.", "/conversations/{conversationId}/comments"),
  get("list_contacts", "Browse Front contact records.", "/contacts?limit=25", frontPage),
  get("get_contact", "Look up a single contact by ID.", "/contacts/{contactId}"),
  write("add_comment", "Add an internal comment to the conversation.", "POST", "/conversations/{conversationId}/comments", { body: note }),
  write("assign_conversation", "Assign a conversation to one teammate.", "PUT", "/conversations/{conversationId}/assignee", { assignee_id: id }),
  write("set_conversation_status", "Open or archive a conversation.", "PATCH", "/conversations/{conversationId}", { status: choice("open", "archived") }),
  write("add_conversation_tag", "Apply a tag without replacing other tags.", "POST", "/conversations/{conversationId}/tags", { tagId: id }, frontTag),
  write("remove_conversation_tag", "Remove one tag from a conversation.", "DELETE", "/conversations/{conversationId}/tags", { tagId: id }, frontTag),
]);

const squarePage = { "cursor?": cursor, "limit?": limit };
const requestId = text("Unique idempotency key for this creation. Reuse only when retrying the same request.", 45);
const customerGroupName = text("Customer group name", 100);
const square = service({
  id: "square", name: "Square", category: finance, base: "https://connect.squareup.com/v2", verify: "/customers?limit=1",
  url: "https://developer.squareup.com/apps", headers: { ...bearer, "Square-Version": "2026-12-16" },
  description: "Look up customers, groups, locations, catalog items and inventory. Maintain customer profiles and groups without payment operations.",
  help: "Use a production OAuth access token with CUSTOMERS_READ. Add MERCHANT_PROFILE_READ, ITEMS_READ and INVENTORY_READ for those lookups and CUSTOMERS_WRITE for directory changes. Renew it when it expires.",
}, [
  get("list_locations", "Find merchant locations and their IDs.", "/locations"),
  get("get_location", "Review one location's hours and business details.", "/locations/{locationId}"),
  get("list_customers", "Browse customers in name or creation order.", "/customers?limit=25",
    { ...squarePage, "sort_field?": choice("DEFAULT", "CREATED_AT"), "sort_order?": choice("ASC", "DESC") }),
  get("get_customer", "Inspect a customer and their current record version.", "/customers/{customerId}"),
  readPost("search_customers", "Look up customers by exact email.", "/customers/search", { email, ...squarePage },
    ({ email, limit = 25, cursor }) => ({ query: { filter: { email_address: { exact: email } } }, limit, cursor })),
  get("list_customer_groups", "Find customer groups.", "/customers/groups?limit=25", squarePage),
  get("get_customer_group", "Read one customer group.", "/customers/groups/{groupId}"),
  readPost("list_group_customers", "Browse members of one customer group.", "/customers/search", { groupId: id, ...squarePage },
    ({ groupId, limit = 25, cursor }) => ({ query: { filter: { group_ids: { any: [groupId] } } }, limit, cursor })),
  get("list_customer_segments", "Find dynamic customer segments.", "/customers/segments?limit=25", squarePage),
  get("get_customer_segment", "Read one customer segment.", "/customers/segments/{segmentId}"),
  get("list_catalog", "Browse a page of catalog items, variations, categories or modifiers.", "/catalog/list?types=ITEM",
    { "cursor?": cursor, "types?": choice("ITEM", "ITEM_VARIATION", "CATEGORY", "MODIFIER_LIST", "MODIFIER") }),
  get("get_catalog_object", "Inspect one catalog object by ID.", "/catalog/object/{objectId}"),
  readPost("search_items", "Search the item catalog by text, optionally at one location.", "/catalog/search-catalog-items",
    { text_filter: text("Search terms", 200), "locationId?": id, ...squarePage },
    ({ text_filter, locationId, limit = 25, cursor }) => ({ text_filter, enabled_location_ids: locationId ? [locationId] : undefined, limit, cursor })),
  get("get_inventory_count", "Check stock for a catalog variation, optionally at one location.", "/inventory/{variationId}", { "location_ids?": id, "cursor?": cursor }),
  write("create_customer", "Create a directory entry for one customer.", "POST", "/customers",
    { idempotency_key: requestId, email_address: email, "given_name?": firstName, "family_name?": lastName, "company_name?": text("Company name", 200) }),
  write("update_customer_name", "Correct a name if the customer version still matches.", "PUT", "/customers/{customerId}",
    { given_name: firstName, family_name: lastName, version: int(0) }),
  write("create_customer_group", "Create an empty customer group.", "POST", "/customers/groups",
    { idempotency_key: requestId, name: customerGroupName }, ({ idempotency_key, name }) => ({ idempotency_key, group: { name } })),
  write("rename_customer_group", "Rename a customer group.", "PUT", "/customers/groups/{groupId}",
    { name: customerGroupName }, ({ name }) => ({ group: { name } })),
  write("add_customer_to_group", "Add one customer to a group.", "PUT", "/customers/{customerId}/groups/{groupId}", {}, noBody),
  write("remove_customer_from_group", "Remove a group membership without deleting the customer.", "DELETE", "/customers/{customerId}/groups/{groupId}", {}, noBody),
]);

export default [hubspot, stripe, intercom, typeform, webflow, resend, brevo, mailerlite, kit, helpscout, front, square];
