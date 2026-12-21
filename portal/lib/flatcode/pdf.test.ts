import assert from "node:assert/strict";
import { test } from "node:test";
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, type PDFPage, PDFRawStream } from "pdf-lib";
import { createPdf } from "./pdf";

async function parse(title: string, text: string) {
  const bytes = await createPdf(title, text);
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength <= 1024 * 1024);
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), "%PDF-");
  return PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
}

// Read the actual WinAnsi text-showing operators, not metadata or compressed bytes.
function lines(page: PDFPage) {
  const contents = page.node.Contents();
  assert.ok(contents instanceof PDFArray);
  const decoder = new TextDecoder("windows-1252");
  return contents.asArray().flatMap(ref => {
    const stream = page.doc.context.lookup(ref);
    assert.ok(stream instanceof PDFRawStream);
    const operators = Buffer.from(decodePDFRawStream(stream).decode()).toString("ascii");
    return Array.from(operators.matchAll(/<([0-9a-f]+)> Tj/gi), ([, hex]) => decoder.decode(Buffer.from(hex, "hex")));
  });
}

test("round trips headings, lists, punctuation and hard breaks as selectable text", async () => {
  const title = "Caf\u00e9 \u2014 review";
  const note = "\u201cIt\u2019s \u20ac20\u201330\u2026\u201d";
  const doc = await parse(title, `# Results\r\n${note}\r## Actions\n\n- First\n* Second\n+ Third\n1. Next\n12) Last\u2028A\tB`);
  assert.equal(doc.getTitle(), title);
  assert.equal(doc.getPageCount(), 1);
  assert.deepEqual(lines(doc.getPage(0)), [title, "Results", note, "Actions", "\u2022", "First", "\u2022", "Second",
    "\u2022", "Third", "1.", "Next", "12)", "Last", "A    B", "Page 1 of 1"]);
});

test("HTML, links, image syntax and PDF operators stay inert text with no fetch or embeds", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected fetch"); });
  const input = ["<img src='https://example.invalid/pic'>", "![image](file:///test.png)",
    "[open](https://example.invalid/)", "<script>test()</script>", ") Tj ET /OpenAction /JavaScript (\\)"];
  const doc = await parse("Plain text", input.join("\n"));
  assert.equal(fetch.mock.callCount(), 0);
  const page = doc.getPage(0);
  assert.deepEqual(lines(page).slice(1, -1), input);
  assert.equal(page.node.Annots()?.size() ?? 0, 0);
  assert.equal(page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.keys().length ?? 0, 0);
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    const dict = object instanceof PDFRawStream ? object.dict : object;
    if (dict instanceof PDFDict) {
      assert.doesNotMatch(dict.toString(), /\/(?:OpenAction|AA|JS|JavaScript|URI|Launch|AcroForm|EmbeddedFiles?|Filespec|Image|FontFile\d?)\b/);
    }
  }
});

test("wraps at spaces and splits maximum-length tokens without clipping, truncation or duplication", async () => {
  const words = "Wide words and regular spaces. ".repeat(50).trim();
  const short = await parse("Words", words);
  assert.equal(lines(short.getPage(0)).slice(1, -1).join(" "), words);

  const title = "W".repeat(120);
  const text = "AV".repeat(31_999) + "\u00e9"; // 64,000 UTF-8 bytes
  const doc = await parse(title, text);
  assert.equal(doc.getTitle(), title);
  const pages = doc.getPages();
  assert.ok(pages.length > 1 && pages.length <= 40);
  const output = pages.flatMap((page, i) => {
    const rows = lines(page);
    assert.equal(rows.pop(), `Page ${i + 1} of ${pages.length}`);
    assert.ok(rows.length > 0);
    return rows;
  });
  // 492 pt column; unkerned Helvetica A/V each occupy 0.667 em at 11 pt.
  assert.ok(output.every(line => line.length <= 67));
  assert.equal(output.join(""), title + text);
});

test("accepts 40 pages but refuses a 41st, including through wrapped headings", async () => {
  const sample = await parse("T", "x\n".repeat(100));
  const capacity = (page: PDFPage) => lines(page).filter(line => line === "x").length;
  const rows = capacity(sample.getPage(0)) + 39 * capacity(sample.getPage(1));
  const full = "x\n".repeat(rows);
  assert.equal((await parse("T", full)).getPageCount(), 40);
  await assert.rejects(createPdf("T", full + "x"), /40 pages/);
  await assert.rejects(createPdf("T", "# " + "W".repeat(63_998)), /40 pages/);
});

test("rejects blank, oversized or unrepresentable input without disclosing it", async () => {
  for (const title of ["", "  \n", "x".repeat(120) + " "]) {
    await assert.rejects(createPdf(title, "body"), /120 characters/);
  }
  for (const text of ["", "\r\n \t", "x".repeat(64_001), "\u00e9".repeat(32_000) + " "]) {
    await assert.rejects(createPdf("T", text), /64,000 UTF-8 bytes/);
  }
  for (const char of ["\u6f22", "\u{1f680}", "\ud800", "\u0000", "\u000b", "\u202e", "\u00ad"]) {
    const expected = { message: "PDF contains unsupported characters. Use Western European text." };
    await assert.rejects(createPdf("private" + char, "body"), expected);
    await assert.rejects(createPdf("private", "# confidential" + char), expected);
  }
});

test("enforces the serialized size limit and redacts unexpected library failures", async t => {
  const save = t.mock.method(PDFDocument.prototype, "save", async () => new Uint8Array(1024 * 1024 + 1));
  await assert.rejects(createPdf("T", "x"), /1 MiB/);
  save.mock.mockImplementation(async () => { throw new Error("confidential"); });
  await assert.rejects(createPdf("T", "confidential"), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "Could not render PDF.");
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.stack ?? "", /confidential/);
    return true;
  });
});
