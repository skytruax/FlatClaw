"""Offline integration tests. Run with the reader venv: python -I -B test_workspace.py."""

import asyncio
import importlib.util
import json
import logging
import os
import re
import subprocess
import sys
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path
from unittest.mock import patch

import httpx


SCRIPT = Path(__file__).resolve().with_name("workspace.py")
spec = importlib.util.spec_from_file_location("workspace", SCRIPT)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

TOKEN = "synthetic-test-bearer"
IDENTITY = "member@example.test"
SCOPES = " ".join("https://www.googleapis.com/auth/" + s for s in (
    "gmail.modify", "gmail.settings.basic", "calendar", "drive", "documents", "spreadsheets",
    "presentations", "forms.body", "forms.responses.readonly", "tasks", "chat.spaces.readonly",
    "chat.memberships.readonly", "chat.messages", "contacts", "contacts.other.readonly", "directory.readonly",
))


def call(name, args, **grant):
    return {"action": "call", "name": name, "arguments": args, "accessToken": TOKEN,
            "identity": IDENTITY, "scope": SCOPES, **grant}


def reply(data, status=200, **headers):
    if not isinstance(data, bytes):
        data = json.dumps(data).encode()
    return httpx.Response(status, headers=headers, stream=httpx.ByteStream(data))


class WorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        home = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.enterClassContext(chdir(home))
        cls.enterClassContext(patch.dict(os.environ, {}, clear=True))
        cls.addClassCleanup(logging.disable, logging.root.manager.disable)
        cls.enterClassContext(patch("socket.getaddrinfo", side_effect=AssertionError("No DNS")))
        cls.enterClassContext(patch("socket.socket.connect", side_effect=AssertionError("No connections")))
        worker.configure(home)

    def setUp(self):
        self.endpoint = self.enterContext(patch.object(httpx.HTTPTransport, "handle_request"))

    def tearDown(self):
        self.assertEqual(os.listdir(), [])
        self.assertNotIn(TOKEN, str(os.environ))
        for invocation in self.endpoint.call_args_list:
            request = invocation.args[0]
            self.assertEqual(request.headers["authorization"], "Bearer " + TOKEN)
            self.assertNotIn(TOKEN, str(request.url))
            self.assertEqual(request.url.scheme, "https")

    def cli(self, payload, *options):
        with tempfile.TemporaryDirectory() as cwd:
            result = subprocess.run(
                [sys.executable, "-I", "-B", *options, str(SCRIPT)], cwd=cwd,
                env={"HOME": cwd, "TMPDIR": cwd, "USER_GOOGLE_EMAIL": "ignored@example.test"},
                input=payload, capture_output=True, check=True, timeout=30,
            )
            self.assertEqual(os.listdir(cwd), [])
        self.assertEqual(result.stderr, b"")
        self.assertEqual(len(result.stdout.splitlines()), 1)
        self.assertNotIn(TOKEN.encode(), result.stdout)
        return json.loads(result.stdout)

    def test_cli_catalog(self):
        tools = self.cli(b'{"action":"list"}')["tools"]
        self.assertEqual(len(tools), 44)
        self.assertEqual({t["name"] for t in tools}, set(worker.MODULE))
        self.assertNotIn("user_google_email", str(tools))
        self.assertNotIn("ignored@example.test", str(tools))
        for tool in tools:
            self.assertTrue(tool["description"])
            self.assertFalse(tool["inputSchema"]["additionalProperties"])
        gmail = next(t for t in tools if t["name"] == "get_gmail_message_content")
        self.assertEqual(gmail["inputSchema"]["required"], ["message_id"])
        self.assertNotIn("full", gmail["inputSchema"]["properties"])

    def test_cli_call_only_protocol_output(self):
        # No test endpoints, transport options or env switches in production.
        stub = """
import httpx, os, runpy, socket, sys
def blocked(*args):
    raise AssertionError('No network')
def respond(self, request):
    os.write(1, b'unexpected SDK stdout')
    os.write(2, b'unexpected SDK stderr')
    assert request.url.host == 'forms.googleapis.com'
    assert request.headers['authorization'].startswith('Bearer ')
    return httpx.Response(200, stream=httpx.ByteStream(b'{"info":{"title":"Feedback"}}'))
socket.getaddrinfo = socket.socket.connect = blocked
httpx.HTTPTransport.handle_request = respond
runpy.run_path(sys.argv[1], run_name='__main__')
"""
        raw = json.dumps(call("get_form", {"form_id": "F1"})).encode()
        result = self.cli(raw, "-c", stub)
        self.assertFalse(result["isError"], result)
        self.assertIn("Feedback", result["content"][0]["text"])
        self.assertIn(IDENTITY, result["content"][0]["text"])

    def test_cli_rejects_malformed_or_multiple_requests(self):
        for raw in (b"{", b'{}\n{}', b" " * (worker.MAX_INPUT + 1), json.dumps(call("manage_task", {})).encode()):
            self.assertTrue(self.cli(raw)["isError"])

    def read(self, name, args, *responses):
        # Stub only the HTTP boundary. Exercise upstream FastMCP validation,
        # auth decorators, real SDK discovery/serialization and result rendering.
        self.endpoint.reset_mock()
        self.endpoint.side_effect = [reply(data) for data in responses]
        result = asyncio.run(worker.dispatch(call(name, args)))
        self.assertFalse(result["isError"], result)
        self.assertEqual(self.endpoint.call_count, len(responses))
        self.assertNotIn(TOKEN, str(result))
        return result["content"][0]["text"]

    def test_workspace_apis(self):
        cases = [
            ("list_gmail_labels", {}, "gmail.googleapis.com/gmail/v1/users/me/labels",
             {"labels": [{"id": "Label_1", "name": "Receipts", "type": "user"}]}, "Receipts"),
            ("list_calendars", {}, "www.googleapis.com/calendar/v3/users/me/calendarList",
             {"items": [{"id": "Cl1", "summary": "Planning", "timeZone": "UTC"}]}, "Planning"),
            ("search_drive_files", {"query": "estimate"}, "www.googleapis.com/drive/v3/files",
             {"files": [{"id": "F1", "name": "Budget", "mimeType": "text/plain"}]}, "Budget"),
            ("read_sheet_values", {"spreadsheet_id": "S1", "range_name": "A1"},
             "sheets.googleapis.com/v4/spreadsheets/S1/values/A1", {"values": [["Revenue"]]}, "Revenue"),
            ("get_presentation", {"presentation_id": "P1"}, "slides.googleapis.com/v1/presentations/P1",
             {"title": "Keynote", "slides": []}, "Keynote"),
            ("get_form", {"form_id": "Q1"}, "forms.googleapis.com/v1/forms/Q1",
             {"info": {"title": "Survey"}}, "Survey"),
            ("list_spaces", {}, "chat.googleapis.com/v1/spaces",
             {"spaces": [{"name": "spaces/A", "spaceType": "SPACE", "displayName": "General"}]}, "General"),
            ("list_task_lists", {}, "tasks.googleapis.com/tasks/v1/users/@me/lists",
             {"items": [{"id": "T1", "title": "Errands"}]}, "Errands"),
            ("get_contact", {"contact_id": "c1"}, "people.googleapis.com/v1/people/c1",
             {"names": [{"displayName": "Contact One"}], "resourceName": "people/c1"}, "Contact One"),
        ]
        for name, args, url, data, expected in cases:
            with self.subTest(name=name):
                text = self.read(name, args, data)
                self.assertIn(expected, text)
                request = self.endpoint.call_args.args[0]
                self.assertEqual(request.method, "GET")
                self.assertEqual(request.url.host + request.url.path, url)
                self.assertEqual(request.headers["authorization"], "Bearer " + TOKEN)
                if name == "get_form":
                    self.assertIn(IDENTITY, text)

    def test_docs_multi_service_and_drive_media(self):
        text = self.read("get_doc_content", {"document_id": "D1"},
                         {"mimeType": "application/vnd.google-apps.document", "name": "Agenda"},
                         {"body": {"content": [{"paragraph": {"elements": [{"textRun": {"content": "Review"}}]}}]}})
        self.assertIn("Review", text)
        self.assertEqual([c.args[0].url.host for c in self.endpoint.call_args_list],
                         ["www.googleapis.com", "docs.googleapis.com"])
        text = self.read("get_drive_file_content", {"file_id": "F1"},
                         {"id": "F1", "name": "notes", "mimeType": "text/plain"}, b"Inline only")
        self.assertIn("Inline only", text)
        self.assertEqual(self.endpoint.call_args.args[0].url.params["alt"], "media")

    def test_freebusy_read_post(self):
        text = self.read("query_freebusy", {"time_min": "2026-01-01", "time_max": "2026-01-02"},
                         {"calendars": {"primary": {"busy": []}}})
        self.assertIn("no busy periods", text)
        self.assertEqual(self.endpoint.call_args.args[0].method, "POST")

    def test_long_pagination_token_stays_get(self):
        token = "a" * 2500
        self.read("list_calendars", {"page_token": token}, {"items": []})
        request = self.endpoint.call_args.args[0]
        self.assertEqual(request.method, "GET")
        self.assertEqual(request.url.params["pageToken"], token)
        self.assertNotIn("x-http-method-override", request.headers)

    def test_no_delegated_media_url_in_raw_markup(self):
        args = {"presentation_id": "P1", "action": "markup", "page_id": "slide1", "raw": True}
        page = {"objectId": "slide1", "pageElements": [
            {"objectId": "image1", "image": {"contentUrl": "https://example.test/temporary"}},
        ]}
        text = self.read("get_presentation", args, page)
        self.assertIn("image1", text)
        self.assertNotIn("temporary", text)

    def test_real_gmail_batch(self):
        def batch(request):
            self.assertEqual(str(request.url), "https://gmail.googleapis.com/batch")
            self.assertIn(b"GET /gmail/v1/users/me/messages/m1?", request.content)
            cid = re.search(rb"Content-ID: (<.*?>)", request.content)[1]
            data = {"id": "m1", "payload": {"headers": [{"name": "Subject", "value": "Batch result"}]}}
            return reply(b"--part\r\nContent-Type: application/http\r\nContent-ID: " + cid +
                         b"\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n" +
                         json.dumps(data).encode() + b"\r\n--part--\r\n", **{"content-type": "multipart/mixed; boundary=part"})

        self.endpoint.side_effect = batch
        result = asyncio.run(worker.dispatch(call("get_gmail_messages_content_batch", {
            "message_ids": ["m1"], "format": "metadata",
        })))
        self.assertEqual(self.endpoint.call_count, 1)
        self.assertIn("Batch result", result["content"][0]["text"])

    def test_no_account_or_generic_tools(self):
        for name in ("start_google_auth", "send_gmail_message", "manage_event", "manage_task", "create_drive_file",
                     "get_drive_shareable_link", "get_drive_file_download_url", "get_gmail_attachment_content",
                     "render_page_to_image", "download_chat_attachment", "request", "list_tools"):
            self.assertTrue(asyncio.run(worker.dispatch(call(name, {})))["isError"], name)
        for args in ({"user_google_email": IDENTITY}, {"userGoogleEmail": "other@example.test"}, {"full": True},
                     {"full": "yes"}, {"url": "https://example.test"}, {"message_id": "file:///dev/null"}):
            req = call("get_gmail_message_content", {"message_id": "m1", **args})
            self.assertTrue(asyncio.run(worker.dispatch(req))["isError"], args)
        for grant in ({"identity": ""}, {"scope": "openid"}, {"accessToken": ""}, {"refreshToken": TOKEN}):
            self.assertTrue(asyncio.run(worker.dispatch(call("list_gmail_labels", {}, **grant)))["isError"])
        self.endpoint.assert_not_called()

    def test_transport_restrictions(self):
        for url, method in (("https://example.test/v1/", "GET"), ("http://docs.googleapis.com/v1/documents/id", "GET"),
                            ("https://www.googleapis.com/drive/v3/files", "POST"),
                            ("https://www.googleapis.com/drive/v3/files/%2e%2e/", "GET"),
                            ("https://gmail.googleapis.com/batch", "POST")):
            with self.assertRaises(PermissionError):
                worker.check_endpoint(url, method)

    def test_bounded_and_redacted_protocol(self):
        raw = json.dumps(call("get_form", {"form_id": "Q1"})).encode()
        for response in (reply({}, 302, location="https://example.test"), reply({"error": TOKEN}, 401),
                         reply({"info": {"title": TOKEN}}), reply({"info": {"title": "a" * worker.MAX_OUTPUT}}),
                         reply(b"X" * (worker.MAX_DOWNLOAD + 1))):
            self.endpoint.reset_mock()
            self.endpoint.return_value = response
            result = worker.run(raw)
            self.assertEqual(self.endpoint.call_count, 1)
            self.assertNotIn(TOKEN.encode(), result)
            self.assertTrue(json.loads(result)["isError"])


if __name__ == "__main__":
    unittest.main()
