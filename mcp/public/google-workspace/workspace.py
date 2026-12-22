"""One Portal-authorized Workspace read. Run with the pinned venv, -I -B and JSON stdin."""

import asyncio
import importlib
import json
import logging
import os
import re
import resource
import sys
import tempfile
from contextlib import chdir
from importlib.metadata import version
from urllib.parse import quote, unquote, urlsplit


# Importing a service registers both reads and writes. Never expose the registry
# directly, or trust a readOnlyHint alone (e.g. the download URL tool has one).
READS = {
    "gmail.gmail_tools": (
        "search_gmail_messages", "get_gmail_message_content", "get_gmail_messages_content_batch",
        "get_gmail_thread_content", "get_gmail_threads_content_batch", "list_gmail_labels", "list_gmail_filters",
    ),
    "gcalendar.calendar_tools": ("list_calendars", "get_events", "query_freebusy"),
    "gdrive.drive_tools": (
        "search_drive_files", "list_drive_items", "get_drive_file_content",
        "get_drive_file_permissions", "check_drive_file_public_access",
    ),
    "gdocs.docs_tools": (
        "search_docs", "get_doc_content", "list_docs_in_folder", "inspect_doc_structure",
        "debug_table_structure", "get_doc_as_markdown", "list_document_comments",
    ),
    "gsheets.sheets_tools": (
        "list_spreadsheets", "get_spreadsheet_info", "read_sheet_values",
        "list_sheet_tables", "list_spreadsheet_comments",
    ),
    "gslides.slides_tools": ("get_presentation", "list_presentation_comments"),
    "gforms.forms_tools": ("get_form", "get_form_response", "list_form_responses"),
    "gchat.chat_tools": ("list_spaces", "get_messages", "search_messages"),
    "gtasks.tasks_tools": ("list_task_lists", "get_task_list", "list_tasks", "get_task"),
    "gcontacts.contacts_tools": (
        "list_contacts", "get_contact", "search_contacts", "list_contact_groups", "get_contact_group",
    ),
}
MODULE = {name: module for module, names in READS.items() for name in names}
MAX_INPUT = 512 * 1024
MAX_OUTPUT = 2 * 1024 * 1024
MAX_DOWNLOAD = 8 * 1024 * 1024
GOOGLE_PATHS = {
    "www.googleapis.com": ("/drive/v3/", "/calendar/v3/"),
    "gmail.googleapis.com": ("/gmail/v1/users/me/",),
    "docs.googleapis.com": ("/v1/documents/",),
    "sheets.googleapis.com": ("/v4/spreadsheets/",),
    "slides.googleapis.com": ("/v1/presentations/",),
    "forms.googleapis.com": ("/v1/forms/",),
    "chat.googleapis.com": ("/v1/spaces",),
    "tasks.googleapis.com": ("/tasks/v1/",),
    "people.googleapis.com": ("/v1/",),
}


def configure(home):
    # Must precede imports: upstream determines signatures and config at import.
    logging.disable(logging.CRITICAL)
    os.environ.clear()
    os.environ.update(
        HOME=home, TMPDIR=home, LANG="C.UTF-8",
        MCP_ENABLE_OAUTH21="true", EXTERNAL_OAUTH21_PROVIDER="true",
        GOOGLE_CLIENT_SECRET_PATH=os.devnull, WORKSPACE_MCP_STATELESS_MODE="true",
        WORKSPACE_MCP_DISABLE_LOCAL_FILES="true", WORKSPACE_MCP_MAX_FILE_BYTES=str(MAX_DOWNLOAD),
        WORKSPACE_MCP_MAX_OFFICE_XML_BYTES=str(2 * MAX_DOWNLOAD), WORKSPACE_MCP_MAX_CONTENT_CHARS="100000",
        FASTMCP_CHECK_FOR_UPDATES="off", FASTMCP_MASK_ERROR_DETAILS="true", OTEL_SDK_DISABLED="true",
    )
    if version("workspace-mcp") != "2.10.2":
        raise RuntimeError("Unsupported workspace-mcp version")


def describe(tool):
    if (not tool.annotations.read_only_hint or tool.parameters.get("additionalProperties") is not False
            or "user_google_email" in tool.parameters["properties"]):
        raise RuntimeError("Unexpected upstream signature")
    schema = tool.parameters.copy()
    props = schema["properties"] = schema["properties"].copy()
    description = tool.description
    if tool.name == "get_gmail_message_content":
        # Never enable the storage/export path. Use the upstream inline pager.
        del props["full"]
        description = description.partition(" Set full=True")[0]
        props["include_headers"] = {**props["include_headers"], "description": "Include message headers."}
    if tool.name == "get_drive_file_content":
        description = description.partition("; scanned/image-only")[0] + ". Text results only."
    return {"name": tool.name, "description": description, "inputSchema": schema}


def valid_arguments(args, schema):
    from jsonschema import Draft202012Validator

    if not Draft202012Validator(schema).is_valid(args):
        return False
    for key, value in args.items():
        values = value if isinstance(value, list) else [value]
        if len(values) > (25 if key in ("thread_ids", "message_ids") else 50):
            return False
        for item in values:
            if not isinstance(item, str):
                continue
            if len(item) > 16384 or "\x00" in item:
                return False
            if key == "document_id" and re.fullmatch(r"https://docs\.google\.com/document/(?:u/\d+/)?d/[\w-]+(?:[/?#].*)?", item):
                continue
            if "://" in item or item.startswith(("//", "file:")):
                return False
            if key.endswith(("_id", "_ids")) and re.search(r"[\x00-\x20\\?%]|\.\.", item):
                return False
    return True


def check_endpoint(uri, method, *, batch=False):
    target = urlsplit(uri)
    path = unquote(target.path)
    if (target.scheme != "https" or target.fragment or "\\" in path
            or any(part in (".", "..") for part in path.split("/"))):
        raise PermissionError
    if method == "GET" and path.startswith(GOOGLE_PATHS.get(target.netloc, ())):
        return
    if method == "POST" and (target.netloc, path) == ("www.googleapis.com", "/calendar/v3/freeBusy"):
        return
    if batch and method == "POST" and uri == "https://gmail.googleapis.com/batch":
        return
    raise PermissionError


def strip_download_links(value):
    # Google can put short-lived bearer-equivalent image URLs in Docs/Slides
    # JSON, including raw markup. Ordinary account-gated webViewLinks are fine.
    if isinstance(value, dict):
        for key in ("contentUri", "contentUrl", "webContentLink", "exportLinks", "downloadUri", "thumbnailLink"):
            value.pop(key, None)
        for child in value.values():
            strip_download_links(child)
    elif isinstance(value, list):
        for child in value:
            strip_download_links(child)


def read_request(http, postproc, uri, **kwargs):
    from googleapiclient.http import HttpRequest

    # Check individual methods *before* the Gmail SDK packs them into a POST.
    check_endpoint(uri, kwargs["method"])

    def decode(response, data):
        value = postproc(response, data)
        strip_download_links(value)
        return value

    return HttpRequest(http, decode, uri, **kwargs)


class ReadTransport:
    """Bound all Google discovery-client responses, including chunked media."""

    def __init__(self, client):
        self.client = client
        self.remaining = MAX_DOWNLOAD
        self.requests = 0
        self.status = None

    def request(self, uri, method="GET", body=None, headers=None, **kwargs):
        import httplib2

        headers = {k.lower(): v for k, v in headers.items()}
        # The SDK tunnels long queries (e.g. opaque page tokens) through
        # POST. Keep them GET on the wire; never forward method overrides.
        override = headers.pop("x-http-method-override", None)
        if override is not None:
            if method != "POST" or override != "GET" or not isinstance(body, str):
                raise PermissionError
            uri, method, body = uri + "?" + body, "GET", None
            headers.pop("content-length", None)
            headers.pop("content-type", None)
        check_endpoint(uri, method, batch=True)
        self.requests += 1
        if self.requests > 64 or self.remaining <= 0:
            raise OverflowError
        headers["accept-encoding"] = "identity"
        with self.client.stream(method, uri, content=body, headers=headers) as result:
            self.status = result.status_code
            response = httplib2.Response({**result.headers, "status": str(self.status)})
            if not 200 <= self.status < 300:
                return response, b""  # No redirects, OAuth prompts or provider diagnostics.
            if result.headers.get("content-encoding", "identity") != "identity":
                raise ValueError
            data = bytearray()
            for chunk in result.iter_raw():
                self.remaining -= len(chunk)
                if self.remaining < 0:
                    raise OverflowError
                data.extend(chunk)
            return response, bytes(data)

    def close(self):
        self.client.close()


async def read_media(request_obj, *, limit, **kwargs):
    # Upstream otherwise starts a separate redirect-following httpx client for
    # capped downloads. The SDK's own media request uses our bounded transport.
    data = await asyncio.to_thread(request_obj.execute)
    if len(data) > limit:
        raise OverflowError
    return data


def error(message):
    return {"isError": True, "content": [{"type": "text", "text": message}]}


async def dispatch(request):
    listing = request == {"action": "list"}
    if not listing and (
        not isinstance(request, dict) or request.get("action") != "call"
        or request.keys() != {"action", "name", "arguments", "identity", "scope", "accessToken"}
        or not isinstance(request["name"], str) or request["name"] not in MODULE
        or not all(isinstance(request[field], str) for field in ("identity", "scope", "accessToken"))
    ):
        return error("Unsupported Workspace request.")

    for module in READS if listing else [MODULE[request["name"]]]:
        importlib.import_module(module)
    from core.server import server

    tools = {tool.name: tool for tool in await server.list_tools()}
    if listing:
        return {"tools": [describe(tools[name]) for name in MODULE]}

    import httpx
    from auth import service_decorator
    from auth.scopes import has_required_scopes
    from core import file_limits
    from google.oauth2.credentials import Credentials
    from google_auth_httplib2 import AuthorizedHttp
    from googleapiclient.discovery import build

    tool = tools[request["name"]]
    args, identity, token = request["arguments"], request["identity"], request["accessToken"]
    if not valid_arguments(args, describe(tool)["inputSchema"]):
        return error("Invalid Workspace read arguments.")
    scopes = request["scope"].split()
    required = list(tool.fn._required_google_scopes)
    if tool.name == "search_contacts" and args.get("source") == "other":
        required.append("https://www.googleapis.com/auth/contacts.other.readonly")
    if (not re.fullmatch(r"[^\s@]+@[^\s@]+", identity) or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token)
            or not required or not has_required_scopes(scopes, required)):
        return error("Reconnect Google Workspace in the Portal.")

    # 2.10.2's single- and multi-service decorators share these two seams.
    # Retain their service selection, argument injection and FastMCP validation,
    # but never enter the upstream OAuth, refresh, account or session stores.
    async def context(tool_name):
        return identity, "portal", None

    async def authenticate(use_oauth21, service_name, service_version, tool_name, user_google_email,
                           resolved_scopes, mcp_session_id, authenticated_user):
        if not (identity == user_google_email == authenticated_user and has_required_scopes(scopes, resolved_scopes)):
            raise PermissionError
        service = build(service_name, service_version, http=http, requestBuilder=read_request,
                        static_discovery=True, cache_discovery=False)
        return service, identity

    service_decorator._get_auth_context = context
    service_decorator._authenticate_service = authenticate
    file_limits._download_media_bytes_capped = read_media
    credentials = Credentials(token=token, scopes=scopes)
    with httpx.Client(trust_env=False, follow_redirects=False, timeout=12) as client:
        transport = ReadTransport(client)
        http = AuthorizedHttp(credentials, http=transport, max_refresh_attempts=0)
        try:
            result = await tool.run(args)
        except Exception:
            if transport.status == 401:
                return error("Reconnect Google Workspace in the Portal.")
            if transport.status == 403:
                return error("Google denied access. Check sharing, app permissions and API enablement.")
            raise
    if result.is_error or not result.content:
        return error("Workspace read failed.")
    if any(block.type != "text" for block in result.content):
        return error("Only text results are supported by the Workspace reader.")
    return {"isError": False, "content": [{"type": "text", "text": block.text} for block in result.content]}


def run(raw):
    # Never serialize upstream exceptions, arguments, tracebacks or HTTP errors.
    try:
        if len(raw) > MAX_INPUT:
            raise OverflowError
        request = json.loads(raw)
        reply = json.dumps(asyncio.run(dispatch(request)), ensure_ascii=False).encode()
        if len(reply) > MAX_OUTPUT:
            raise OverflowError
        token = request.get("accessToken")
        if token and (token.encode() in reply or quote(token, safe="").encode() in reply):
            raise ValueError
        return reply
    except (OverflowError, MemoryError):
        return json.dumps(error("Workspace read too large. Request a smaller page or range.")).encode()
    except Exception:
        return json.dumps(error("Workspace read failed. Check arguments and account access.")).encode()


if __name__ == "__main__":
    # Reserve the only protocol fd before importing third-party packages. Even
    # import-time warnings or native writes to stdout/stderr cannot reach Node.
    with os.fdopen(os.dup(1), "wb") as output, open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
        try:
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
            soft, hard = resource.getrlimit(resource.RLIMIT_AS)
            if soft == resource.RLIM_INFINITY or soft > 1024**3:
                resource.setrlimit(resource.RLIMIT_AS, (1024**3, hard))
            with tempfile.TemporaryDirectory() as home, chdir(home):
                configure(home)
                payload = run(sys.stdin.buffer.read(MAX_INPUT + 1))
        except Exception:
            payload = json.dumps(error("Workspace reader unavailable. Check the server installation.")).encode()
        output.write(payload + b"\n")
