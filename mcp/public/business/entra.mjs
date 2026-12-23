import { get, graphBase, int, list, readPost, service, text, write } from "./operations.mjs";

const guid = {
  type: "string", pattern: "^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$",
  examples: ["11111111-2222-4333-a444-555555555555"], description: "Entra object ID from a directory lookup",
};
const user = { userId: guid }, group = { groupId: guid }, unit = { unitId: guid };
const page = { "limit?": int(1, 50), "skipToken?": text("nextSkipToken from the previous page with the same filters", 4096) };
const personFields = "id,displayName,mail,userPrincipalName";
const groupFields = "id,displayName,mail,description,groupTypes,securityEnabled,visibility";
const unitFields = "id,displayName,description,visibility";
const label = text("Display name", 128), description = text("Description", 1000);
const prefix = text("Display name starts with", 100);
const quote = value => value.replaceAll("'", "''");
const directoryPage = ({ limit = 25, skipToken, prefix, department }) => ({
  $top: limit, $skiptoken: skipToken,
  $filter: [prefix && `startsWith(displayName,'${quote(prefix)}')`, department && `department eq '${quote(department)}'`]
    .filter(Boolean).join(" and ") || undefined,
});
const groupPage = { ...group, ...page };
const profileList = list(text("Profile entry", 120), 25);

export default service({
  id: "entra", name: "Microsoft Entra ID", category: "Identity", base: graphBase,
  url: "https://learn.microsoft.com/graph/permissions-reference", verify: "/me?$select=id",
  description: "Look up people, reporting lines, groups, licenses and administrative units. Maintain profiles and group records without changing roles or access grants.",
  help: "Use a delegated work token for the intended tenant. Start with User.Read. Add User.ReadBasic.All, User.Read.All, GroupMember.Read.All, LicenseAssignment.Read.All or AdministrativeUnit.Read.All as needed. Changes need the relevant User.ReadWrite, User.ReadWrite.All, Group.ReadWrite.All or AdministrativeUnit.ReadWrite.All scope and an authorized operator. Renew expired tokens.",
}, [
  get("get_organization", "Check the connected organization and tenant ID before making changes.", "/organization?$select=id,displayName,verifiedDomains"),
  get("get_my_profile", "Review your own work profile and expertise before replacing a profile list.",
    `/me?$select=${personFields},preferredLanguage,aboutMe,interests,skills,pastProjects,responsibilities,schools`),
  get("list_users", "Find users by display name prefix or department. Department filtering needs access beyond basic profiles.",
    `/users?$select=${personFields}`, { ...page, "prefix?": prefix, "department?": text("Exact department", 64) }, directoryPage),
  get("get_user", "Get the work profile of a user by object ID.",
    `/users/{userId}?$select=${personFields},userType,jobTitle,department,companyName,officeLocation,city,state,postalCode,country,preferredLanguage`, user),
  get("get_manager", "Find a user's immediate manager.", `/users/{userId}/manager?$select=${personFields}`, user),
  get("list_direct_reports", "List people reporting directly to a user.", `/users/{userId}/directReports?$select=${personFields}`,
    { ...user, ...page }, directoryPage),
  get("list_user_groups", "Review a user's direct group memberships.", "/users/{userId}/memberOf/microsoft.graph.group?$select=id,displayName,mail",
    { ...user, ...page }, directoryPage),
  readPost("check_group_membership", "Check up to 20 explicit group IDs for direct or inherited membership without changing access.",
    "/users/{userId}/checkMemberGroups", { ...user, groupIds: list(guid, 20) }),
  get("list_user_licenses", "Inspect a user's license SKUs and service plan provisioning status.", "/users/{userId}/licenseDetails", user),
  get("list_subscribed_skus", "Compare tenant subscriptions, consumed seats and available units without changing licenses.",
    "/subscribedSkus?$select=skuId,skuPartNumber,consumedUnits,prepaidUnits,capabilityStatus"),
  get("list_groups", "Find collaboration and directory groups by display name prefix.", `/groups?$select=${groupFields}`,
    { ...page, "prefix?": prefix }, directoryPage),
  get("get_group", "Inspect group details and expiration date.", `/groups/{groupId}?$select=${groupFields},expirationDateTime,mailNickname`, group),
  get("list_group_members", "List direct members of a group, including nested group references.",
    "/groups/{groupId}/members?$select=id,displayName", groupPage, directoryPage),
  get("list_transitive_members", "Expand nested memberships to check who belongs to a group indirectly.",
    "/groups/{groupId}/transitiveMembers?$select=id,displayName", groupPage, directoryPage),
  get("list_group_owners", "Identify group owners to contact about access requests.",
    "/groups/{groupId}/owners?$select=id,displayName", groupPage, directoryPage),
  get("list_administrative_units", "Find administrative units in this directory.", `/directory/administrativeUnits?$select=${unitFields}`,
    page, directoryPage),
  get("list_unit_members", "List the users, groups and devices in a directory administrative unit.",
    "/directory/administrativeUnits/{unitId}/members?$select=id,displayName", { ...unit, ...page }, directoryPage),

  // These SharePoint-backed profile collections must each be patched alone.
  write("update_my_bio", "Replace your own profile biography.", "PATCH", "/me", { aboutMe: text("Biography", 2000) }),
  ...["skills", "interests", "responsibilities", "schools", "pastProjects"].map(field => {
    const name = field === "pastProjects" ? "past_projects" : field;
    return write(`set_my_${name}`, `Replace the complete list of ${name.replaceAll("_", " ")} on your own work profile.`,
      "PATCH", "/me", { [field]: profileList });
  }),
  write("set_my_language", "Set your own preferred language.", "PATCH", "/me",
    { preferredLanguage: { ...text("Language tag, for example en-US", 5), pattern: "^[a-z]{2}(-[A-Z]{2})?$", examples: ["en-US"] } }),
  write("update_user_job", "Change a user's job title and optionally department and company. Attributes may affect dynamic groups.",
    "PATCH", "/users/{userId}", { ...user, jobTitle: text("Job title", 128), "department?": text("Department", 64), "companyName?": text("Company", 64) }),
  write("update_user_office", "Change one user's office location. Attributes may affect dynamic groups.", "PATCH", "/users/{userId}",
    { ...user, officeLocation: text("Office or building", 128) }),
  write("update_user_address", "Update one user's work address, not their license usage location.", "PATCH", "/users/{userId}",
    { ...user, streetAddress: text("Street", 1024), city: text("City", 128), "state?": text("State or province", 128),
      postalCode: text("Postal code", 40), country: text("Country or region", 128) }),
  write("create_private_group", "Create a private Microsoft 365 collaboration group. This can provision a mailbox and site.", "POST", "/groups",
    { displayName: label, mailNickname: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$" }, "description?": description },
    args => ({ ...args, groupTypes: ["Unified"], mailEnabled: true, securityEnabled: false, visibility: "Private" })),
  write("update_group_details", "Edit a group's description and optionally its name. Does not edit owners or members.",
    "PATCH", "/groups/{groupId}", { ...group, description, "displayName?": label }),
  write("renew_group", "Renew a Microsoft 365 group under the tenant's expiration policy.", "POST", "/groups/{groupId}/renew", group),
  write("favorite_group", "Add a Microsoft 365 group to your own favorites.", "POST", "/groups/{groupId}/addFavorite", group),
  write("unfavorite_group", "Remove a group from your favorites without leaving it.", "POST", "/groups/{groupId}/removeFavorite", group),
  write("subscribe_to_group_mail", "Receive group mail in your own inbox as an existing member.", "POST", "/groups/{groupId}/subscribeByMail", group),
  write("unsubscribe_from_group_mail", "Stop group mail in your inbox without leaving the group.", "POST", "/groups/{groupId}/unsubscribeByMail", group),
  write("mark_group_seen", "Reset your unseen conversation count for one group.", "POST", "/groups/{groupId}/resetUnseenCount", group),
  write("create_administrative_unit", "Create an empty administrative unit without members or role assignments.",
    "POST", "/directory/administrativeUnits", { displayName: label, "description?": description }),
  write("update_administrative_unit", "Edit administrative unit metadata, not membership or roles.",
    "PATCH", "/directory/administrativeUnits/{unitId}", { ...unit, displayName: label, "description?": description }),
]);
