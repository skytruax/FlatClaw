import { bearer, choice, get, int, list, object, readPost, service, text, write } from "./operations.mjs";

const category = "Publishing";
const page = { "page?": int(1, 10000) };
const direction = choice("asc", "desc");
const cursor = description => ({ ...text(description, 2048), pattern: /^(?!.*\/\/)[A-Za-z0-9_.:+=/-]+$/.source });
const slug = { ...text("Lowercase slug, not a URL", 120), pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" };
const uuid = "[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}";
const exampleUuid = "11111111-2222-4333-a444-555555555555";

// Forem can take publication settings from YAML. Keep drafts to simple prose
// and Markdown formatting, without front matter, templates, links or embeds.
const prose = /^(?!\s*---)(?=[\s\S]*\S)(?![\s\S]*(?:\/\/|[Ww]{3}\.|\b[A-Za-z][A-Za-z0-9+.-]{0,20}:\S|\{[%{#]))/.source;
const line = (description, maxLength) => ({ ...text(description, maxLength), pattern: prose + /[^<>\[\]\\\x00-\x1f\x7f]+$/.source });
const markdown = { ...text("Simple Markdown without front matter, HTML, links, embeds or template tags", 20000),
  pattern: prose + /[^<>\[\]\\\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/.source };

const devPage = { ...page, "per_page?": int(1, 30) };
const devId = int(1, 2147483647);
const devName = { ...text("DEV username", 50), pattern: "^[A-Za-z0-9_-]+$" };
const devTag = { ...text("Tag without a leading #", 30), pattern: "^[a-z0-9]+$" };
const devStats = { "article_id?": devId, "organization_id?": devId };
// Forem's article_params permits tags as an array, despite the CSV example in its API reference.
const devDraft = { title: line("Article title", 128), body_markdown: markdown, "description?": line("Article summary", 160),
  "tags?": list(devTag, 4), "series?": line("Series name", 100) };
const devBody = ({ title, body_markdown, description, tags, series }) => ({
  article: { title, body_markdown, description, tags, series, published: false },
});
const devto = service({
  id: "devto", name: "DEV Community", category, base: "https://dev.to/api", url: "https://dev.to/settings/extensions",
  headers: { "api-key": "{token}", Accept: "application/vnd.forem.api-v1+json" }, verify: "/users/me",
  description: "Research DEV articles, authors and tags, check readership, follow sources and prepare unpublished articles.",
  help: "In DEV Settings > Extensions, generate an API key for your author account. Enter only the key. Use list_drafts to find the article ID before editing; updating a live article as a draft unpublishes it. Publish manually on DEV.",
}, [
  get("get_profile", "Check the connected DEV author.", "/users/me"),
  get("get_user", "Look up a DEV user by numeric ID.", "/users/{userId}", { userId: devId }),
  get("list_articles", "Browse popular articles, optionally by tag and top time window in days.", "/articles",
    { ...devPage, "tag?": devTag, "top?": int(1, 365) }),
  get("list_author_articles", "List articles published by a DEV username, newest first.", "/articles", { username: devName, ...devPage }),
  get("list_latest_articles", "Browse the chronological feed rather than the popularity feed.", "/articles/latest", devPage),
  get("search_articles", "Search article titles, tags and content. Set top to limit results to the last N days.", "/articles/search",
    { q: line("Search terms", 200), "top?": int(1, 365), ...devPage }),
  get("list_my_articles", "List your published articles.", "/articles/me/published", devPage),
  get("list_drafts", "Find your unpublished articles and IDs, newest first.", "/articles/me/unpublished", devPage),
  get("get_reading_list", "Read your saved articles.", "/readinglist", devPage),
  get("list_tags", "Discover popular tags for an article.", "/tags", devPage),
  get("list_followed_tags", "Read your followed tags and weights.", "/follows/tags"),
  get("list_followers", "Page through your followers in follow date order.", "/followers/users",
    { ...devPage, "sort?": choice("-created_at", "created_at") }),
  get("get_organization", "Find an organization by username.", "/organizations/{username}", { username: devName }),
  get("list_organization_articles", "Read articles from an organization.", "/organizations/{organizationId}/articles", { organizationId: devId, ...devPage }),
  get("list_organization_members", "Find authors in an organization.", "/organizations/{organizationId}/users", { organizationId: devId, ...devPage }),
  get("get_analytics_totals", "Check lifetime views, comments and reactions for your account, article or organization.", "/analytics/totals", devStats),
  get("get_past_day_analytics", "Inspect hourly engagement over the last 24 hours.", "/analytics/past_day", devStats),
  write("create_draft", "Save a new unpublished DEV article.", "POST", "/articles", devDraft, devBody),
  write("update_draft", "Replace title and body and save as unpublished. A published ID will take that article offline.",
    "PUT", "/articles/{articleId}", { articleId: devId, ...devDraft }, devBody),
  write("follow_source", "Follow one author or organization from your own DEV account.", "POST", "/follows",
    { source: choice("author", "organization"), sourceId: devId },
    ({ source, sourceId }) => source === "author" ? { user_ids: [sourceId] } : { organization_ids: [sourceId] }),
]);

// Buttondown accepts a UUID or the resource's prefixed TypeID.
const buttonId = prefix => ({ type: "string", maxLength: 50, examples: [exampleUuid],
  pattern: `^(?:${uuid}|${prefix}_(?:${uuid}|[0-7][0-9abcdefghjkmnpqrstvwxyz]{25}))$` });
const emailId = buttonId("em");
const tagId = buttonId("sub_tag");
const buttonPage = { ...page, "page_size?": int(1, 50) };
const emailDraft = { subject: line("Subject line", 250), body: markdown, "description?": line("Archive summary", 300) };
// Omitting status on POST would send the newsletter.
const emailBody = ({ subject, body, description }) => ({ subject, body, description, status: "draft" });
const tagName = { ...text("Tag name", 100), pattern: "^[A-Za-z0-9][A-Za-z0-9 _-]*$" };
const color = { ...text("Hex tag color", 7), pattern: "^#[A-Fa-f0-9]{6}$", examples: ["#336699"] };
const buttondown = service({
  id: "buttondown", name: "Buttondown", category, base: "https://api.buttondown.com/v1", url: "https://buttondown.com/keys",
  headers: { Authorization: "Token {token}", "X-API-Version": "2026-11-10" }, verify: "/emails?status=draft&excluded_fields=body",
  description: "Review newsletter metadata, analytics, comments and surveys. Write drafts and editorial notes and organize tags without sending.",
  help: "Create a dedicated key under API > Keys for the intended newsletter. Enter the key without Token. Allow email read for setup, email write for drafts, subscriber access for tags and segments, and survey read as needed. Leave sending access off.",
}, [
  get("list_emails", "Find email IDs and metadata without bodies. Filter by status, subject substring or one email ID.", "/emails?excluded_fields=body",
    { ...page, "status?": choice("draft", "scheduled", "sent", "paused", "errored", "imported"), "subject?": line("Subject contains", 200),
      "ids?": emailId, "ordering?": choice("-creation_date", "-modification_date", "-publish_date", "subject") }),
  get("get_email_analytics", "Read delivery, open and click counts for one email.", "/emails/{emailId}/analytics", { emailId }),
  get("list_subject_history", "Review past subject lines for one email.", "/emails/{emailId}/history?field=subject",
    { emailId, ...buttonPage, "ordering?": choice("-creation_date", "creation_date") }),
  get("list_email_notes", "Read internal notes attached to one email.", "/notes?model_type=email",
    { emailId, ...page }, ({ emailId, page }) => ({ model_id: emailId, page })),
  get("list_comments", "Browse newsletter comments by email or moderation status.", "/comments",
    { ...page, "email_id?": emailId, "status?": choice("active", "pending", "spammy") }),
  get("get_comment", "Read one comment and its parent ID.", "/comments/{commentId}", { commentId: buttonId("com") }),
  get("list_tags", "List the newsletter's subscriber tags.", "/tags", buttonPage),
  get("get_tag", "Read one tag's name, description and color.", "/tags/{tagId}", { tagId }),
  get("get_tag_analytics", "Read aggregate engagement for a tag.", "/tags/{tagId}/analytics", { tagId }),
  get("list_segments", "Browse saved audience segments.", "/segments", page),
  get("get_segment", "Inspect the filters defining one segment.", "/segments/{segmentId}", { segmentId: buttonId("segment") }),
  get("list_surveys", "Find surveys by status and sort by date or response count.", "/surveys",
    { ...page, "status?": choice("active", "inactive"), "ordering?": choice("-creation_date", "-response_count", "question") }),
  get("get_survey", "Read a survey's question, answers and response count.", "/surveys/{surveyId}", { surveyId: buttonId("srv") }),
  write("create_draft", "Create a newsletter draft without sending or scheduling it.", "POST", "/emails", emailDraft, emailBody),
  write("update_draft", "Replace subject and body and set status to draft. Use a draft ID, not a scheduled email.",
    "PATCH", "/emails/{emailId}", { emailId, ...emailDraft }, emailBody),
  write("add_email_note", "Attach an internal editorial note to an email.", "POST", "/notes",
    { emailId, body: line("Internal note", 2000) }, ({ emailId, body }) => ({ model_type: "email", model_id: emailId, body })),
  write("create_tag", "Create a subscriber tag without assigning it to anyone.", "POST", "/tags",
    { name: tagName, color, "description?": line("Internal description", 500) }),
  write("rename_tag", "Rename an existing tag and optionally change its color.", "PATCH", "/tags/{tagId}",
    { tagId, name: tagName, "color?": color }),
]);

const beeId = (...prefixes) => ({ type: "string", maxLength: 64, pattern: `^(?:${prefixes.join("|")})_${uuid}$`,
  examples: [`${prefixes[0]}_${exampleUuid}`] });
const publication = { publicationId: beeId("pub") };
const post = { ...publication, postId: beeId("post") };
const beePage = { ...page, "limit?": int(1, 50) };
const beeCursor = { "limit?": int(1, 50), "cursor?": cursor("next_cursor from the previous page") };
const contentTag = line("Content tag name", 80);
const contentTags = list(contentTag, 10);
const tagDetails = { display: contentTag, "description?": line("Tag description", 500) };
const postFilters = { ...publication, "status?": choice("draft", "confirmed", "archived", "all"),
  "audience?": choice("free", "premium", "all"), "platform?": choice("web", "email", "both", "all"),
  "contentTag?": contentTag, "author?": line("Author name", 100) };
const postQuery = ({ publicationId, contentTag, author, ...filters }) => ({ ...filters, "content_tags[]": contentTag, "authors[]": author });
const beeDraft = { title: line("Post title", 200), "subtitle?": line("Post subtitle", 300),
  paragraphs: list(line("One plain-text paragraph", 2000), 20), "content_tags?": contentTags };
const beeBody = ({ title, subtitle, paragraphs, content_tags }) => ({ title, subtitle, content_tags, status: "draft",
  blocks: paragraphs.map(plaintext => ({ type: "paragraph", plaintext })) });
const pub = "/publications/{publicationId}";
const beehiiv = service({
  id: "beehiiv", name: "beehiiv", category, base: "https://api.beehiiv.com/v2", verify: "/publications?limit=1",
  url: "https://developers.beehiiv.com/welcome/create-an-api-key",
  description: "Review newsletter performance, authors, polls and segments. Prepare plain-text post drafts and manage content tags.",
  help: "Create a publication-restricted key in Workspace Settings > API. Use publications:read for setup, posts:read and optionally posts:write. Authors, polls, segments and custom fields need their own read scopes. Post writes require Pro or Enterprise. Find pub_ IDs with list_publications.",
}, [
  get("list_publications", "List accessible publications and their IDs.", "/publications",
    { ...beePage, "order_by?": choice("created", "name"), "direction?": direction }),
  get("get_publication", "Read one publication with subscription and engagement statistics.", `${pub}?expand[]=stats`, publication),
  get("list_posts", "Find post IDs by status, audience, platform, author or content tag.", `${pub}/posts`,
    { ...postFilters, ...beePage, "order_by?": choice("created", "publish_date", "displayed_date"), "direction?": direction }, postQuery),
  get("get_post", "Inspect post metadata and stats without expanding content or recipients.", `${pub}/posts/{postId}?expand[]=stats`, post),
  get("get_post_totals", "Read aggregate performance for matching posts.", `${pub}/posts/aggregate_stats`, postFilters, postQuery),
  get("list_content_tags", "Page through website content tags and their IDs.", `${pub}/content_tags`, { ...publication, ...beeCursor }),
  get("list_post_templates", "Browse post template names and descriptions.", `${pub}/post_templates`, { ...publication, ...beePage, "order?": direction }),
  get("list_authors", "Find publication authors and guests by name.", `${pub}/authors`, { ...publication, ...beePage, "name?": line("First or full name", 100) }),
  get("get_author", "Read a publication author or guest by ID.", `${pub}/authors/{authorId}`, { ...publication, authorId: beeId("user", "guest") }),
  get("list_polls", "Browse polls, optionally limited to one post.", `${pub}/polls`,
    { ...publication, ...beeCursor, "order_by?": choice("created", "name"), "direction?": direction, "post_id?": post.postId }),
  get("get_poll", "Read a poll and aggregate vote counts, not individual responses.", `${pub}/polls/{pollId}?expand[]=stats`,
    { ...publication, pollId: beeId("poll") }),
  get("list_segments", "Browse audience segments by type or calculation status.", `${pub}/segments`,
    { ...publication, ...beePage, "type?": choice("dynamic", "static", "manual", "all"), "status?": choice("completed", "pending", "processing", "failed", "all"),
      "order_by?": choice("created", "last_calculated"), "direction?": direction }),
  get("get_segment", "Check one segment's latest calculated statistics.", `${pub}/segments/{segmentId}?expand[]=stats`,
    { ...publication, segmentId: beeId("seg") }),
  get("list_custom_fields", "Inspect field definitions without reading subscriber values.", `${pub}/custom_fields`, publication),
  write("create_draft", "Queue a draft of plain paragraphs. Check list_posts with draft status after processing.",
    "POST", `${pub}/posts`, { ...publication, ...beeDraft }, beeBody),
  write("update_draft", "Replace an existing draft's title and paragraphs. If supplied, content tags replace all current tags.",
    "PATCH", `${pub}/posts/{postId}`, { ...post, ...beeDraft }, beeBody),
  write("create_content_tag", "Create a website content tag with an optional slug.", "POST", `${pub}/content_tags`,
    { ...publication, ...tagDetails, "slug?": slug }),
  write("rename_content_tag", "Rename a content tag across the publication without changing its slug.", "PATCH", `${pub}/content_tags/{contentTagId}`,
    { ...publication, contentTagId: beeId("content_tag"), ...tagDetails }),
  write("add_post_tags", "Add named content tags to one post, creating missing tags. Live changes are visible immediately.",
    "POST", `${pub}/posts/{postId}/content_tags`, { ...post, content_tags: contentTags }),
  write("remove_post_tags", "Detach named tags from one post, including live posts, without deleting the tags.",
    "DELETE", `${pub}/posts/{postId}/content_tags`, { ...post, content_tags: contentTags }),
]);

// Hashnode's current publishing schema: github.com/Hashnode/gql-skill.
// Documents are assembled only from constants. All tool arguments are variables.
const hashId = { ...text("Hashnode object ID", 24), pattern: "^[0-9a-fA-F]{24}$", examples: ["64a1234567890abcdef12345"] };
const hashPub = { publicationId: hashId };
const hashPage = { "first?": int(1, 25), "after?": cursor("Previous pageInfo.endCursor") };
const pubPage = { ...hashPub, ...hashPage };
const paging = "$first: Int! = 10, $after: String";
const windowArgs = "first: $first, after: $after";
const pageInfo = "pageInfo { hasNextPage endCursor }";
const postFields = "id title slug publishedAt author { username } reactionCount responseCount readTimeInMinutes";
const postDetails = `${postFields} subtitle updatedAt tags { name slug } series { id name } content { text }`;
const posts = `${pageInfo} edges { node { ${postFields} } }`;
const draftFields = "id title slug updatedAt scheduledDate isSubmittedForReview author { username }";
const drafts = `${pageInfo} edges { node { ${draftFields} } }`;
const hashDraft = { title: line("Draft title", 200), "subtitle?": line("Draft subtitle", 300), contentMarkdown: markdown,
  "tags?": list(object({ slug, "name?": line("Tag display name", 60) }), 10), "seriesId?": hashId };
const draftInput = ({ title, subtitle, contentMarkdown, tags, seriesId }) => ({
  title, subtitle, contentMarkdown, tags, seriesId, settings: { activateNewsletter: false },
});
const queryTool = (name, description, fields, query) => readPost(name, description, "/", fields, variables => ({ query, variables }));
const mutation = (name, description, fields, query, input) => write(name, description, "POST", "/", fields,
  args => ({ query, variables: { input: input(args) } }));
const hashnode = service({
  id: "hashnode", name: "Hashnode", category, base: "https://gql-beta.hashnode.com", url: "https://hashnode.com/settings/developer",
  headers: { ...bearer, "x-hashnode-client": "flatclaw" }, verify: { path: "/", body: { query: "query Verify { me { id } }", variables: {} } },
  description: "Read Hashnode posts, series and comments, prepare drafts and manage team review without publishing or sending newsletters.",
  help: "Generate a personal access token in Account Settings > Developer. Enter it without Bearer. Use get_profile and list_publications to check access. Publication and draft operations require a Pro publication. Contributors can submit drafts; editors need review access.",
}, [
  queryTool("get_profile", "Check the connected Hashnode account.", {}, "query Profile { me { id username name tagline } }"),
  queryTool("list_publications", "Find your publication IDs.", hashPage,
    `query Publications(${paging}) { me { publications(${windowArgs}) { ${pageInfo} edges { node { id title isTeam } } } } }`),
  queryTool("get_publication", "Inspect a publication, its author and pinned post.", hashPub,
    `query Publication($publicationId: ObjectId!) { publication(id: $publicationId) {
      id title about { text } author { username } followersCount isTeam pinnedPost { id title slug }
    } }`),
  queryTool("list_posts", "Browse posts in one publication, optionally matching any of the tag slugs.", { ...pubPage, "tagSlugs?": list(slug, 5) },
    `query Posts($publicationId: ObjectId!, $tagSlugs: [String!], ${paging}) { publication(id: $publicationId) {
      posts(${windowArgs}, filter: {tagSlugs: $tagSlugs}) { ${posts} }
    } }`),
  queryTool("search_posts", "Search a publication for keywords, optionally narrowing by author IDs.",
    { ...pubPage, keywords: line("Search terms", 200), "authorIds?": list(hashId, 5) },
    `query Search($publicationId: ObjectId!, $keywords: String!, $authorIds: [ID!], ${paging}) {
      searchPostsOfPublication(${windowArgs}, filter: {publicationId: $publicationId, query: $keywords, authorIds: $authorIds}) { ${posts} }
    }`),
  queryTool("get_post", "Read a post's text and metadata by ID.", { postId: hashId },
    `query Post($postId: ID!) { post(id: $postId) { ${postDetails} publication { id title } } }`),
  queryTool("get_post_by_slug", "Read a post by its slug within a publication.", { ...hashPub, slug },
    `query BySlug($publicationId: ObjectId!, $slug: String!) { publication(id: $publicationId) { post(slug: $slug) { ${postDetails} } } }`),
  queryTool("list_comments", "Read comments, authors and reactions for a post.", { postId: hashId, ...hashPage },
    `query Comments($postId: ID!, ${paging}) { post(id: $postId) { comments(${windowArgs}) {
      ${pageInfo} edges { node { id dateAdded author { username } content { text } totalReactions } }
    } } }`),
  queryTool("list_series", "Find series IDs and slugs in a publication.", pubPage,
    `query SeriesList($publicationId: ObjectId!, ${paging}) { publication(id: $publicationId) {
      seriesList(${windowArgs}) { ${pageInfo} edges { node { id name slug } } }
    } }`),
  queryTool("list_series_posts", "Browse the posts in a series by slug.", { ...pubPage, slug },
    `query SeriesPosts($publicationId: ObjectId!, $slug: String!, ${paging}) { publication(id: $publicationId) {
      series(slug: $slug) { id name posts(${windowArgs}) { ${posts} } }
    } }`),
  queryTool("list_drafts", "Find your draft IDs and review status in a publication.", pubPage,
    `query Drafts($publicationId: ObjectId!, ${paging}) { publication(id: $publicationId) { drafts(${windowArgs}) { ${drafts} } } }`),
  queryTool("list_submitted_drafts", "Inspect a team publication's review queue with editor access.", pubPage,
    `query Submissions($publicationId: ObjectId!, ${paging}) { publication(id: $publicationId) { submittedDrafts(${windowArgs}) { ${drafts} } } }`),
  queryTool("list_scheduled_drafts", "Check your upcoming publication schedule.", pubPage,
    `query Scheduled($publicationId: ObjectId!, ${paging}) { publication(id: $publicationId) { scheduledDrafts(${windowArgs}) { ${drafts} } } }`),
  queryTool("get_draft", "Read an accessible draft's text, tags and review status.", { draftId: hashId },
    `query Draft($draftId: ObjectId!) { draft(id: $draftId) { ${draftFields} subtitle content { text } tags { slug name } series { id name } } }`),
  queryTool("get_user", "Look up an author by username without the @ prefix.",
    { username: { ...text("Hashnode username", 60), pattern: "^[a-zA-Z0-9_-]+$" } },
    "query User($username: String!) { user(username: $username) { id username name tagline followersCount bio { text } } }"),
  queryTool("get_tag", "Check a tag's ID, name, post count and following.", { slug },
    "query Tag($slug: String!) { tag(slug: $slug) { id name slug tagline postsCount followersCount } }"),
  queryTool("list_tag_posts", "Discover posts across publications by tag slug.", { slug, ...hashPage },
    `query TagPosts($slug: String!, ${paging}) { tag(slug: $slug) { posts(${windowArgs}) { ${posts} } } }`),
  mutation("create_draft", "Create an unpublished draft with newsletter delivery disabled.", { ...hashPub, ...hashDraft },
    "mutation CreateDraft($input: CreateDraftInput!) { createDraft(input: $input) { draft { id } } }",
    args => ({ publicationId: args.publicationId, ...draftInput(args) })),
  mutation("update_draft", "Replace a draft's title and content and disable newsletter delivery. Check the draft's schedule first.",
    { draftId: hashId, ...hashDraft }, "mutation UpdateDraft($input: UpdateDraftInput!) { updateDraft(input: $input) { draft { id } } }",
    args => ({ draftId: args.draftId, ...draftInput(args) })),
  mutation("submit_draft_for_review", "Submit a team draft to the editor queue without publishing it.", { draftId: hashId },
    "mutation Submit($input: SubmitDraftForReviewInput!) { submitDraftForReview(input: $input) { draft { id } } }", ({ draftId }) => ({ draftId })),
  mutation("reject_draft_submission", "Return a submitted team draft to its author without deleting it.", { draftId: hashId },
    "mutation Reject($input: RejectDraftSubmissionInput!) { rejectDraftSubmission(input: $input) { draft { id } } }", ({ draftId }) => ({ draftId })),
]);

export default [devto, buttondown, beehiiv, hashnode];
