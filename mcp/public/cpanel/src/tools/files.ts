import { z } from "zod";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../cpanel-api.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { splitPath, validatePath } from "../validation.js";

/**
 * Resolve a default destination path for downloads. The portal injects
 * OPENCLAW_WORKSPACE_PATH into the per-user MCP env at provision time —
 * tools default destination paths under there so the model never has to
 * specify one for routine "copy this to my workspace" calls.
 */
function workspaceDefault(filename?: string): string | null {
  const ws = process.env.OPENCLAW_WORKSPACE_PATH;
  if (!ws) return null;
  return filename ? path.join(ws, filename) : ws;
}

export function registerFileTools(server: McpServer, client: CpanelClient) {
  server.tool(
    "list_files",
    "List files and directories in a specified path",
    { path: z.string().default("/").describe("Directory path to list") },
    async ({ path }) =>
      handleToolCall(async () => {
        validatePath(path);
        const result = await client.uapi("Fileman", "list_files", {
          dir: path,
          include_mime: "1",
          include_permissions: "1",
        });
        return formatData(result.data);
      })
  );

  server.tool(
    "create_file",
    "Create a new file on the cPanel host with the given content. **For pure 'copy from my workspace to cPanel' prefer `upload_file_from_workspace`** — it reads the local file server-side and skips the model entirely. Use create_file when you need to author content inline (templates, generated code, AI-composed text).",
    {
      path: z.string().describe("Full file path including filename, e.g. /public_html/foo.txt"),
      content: z.string().describe("File content (UTF-8 text)."),
    },
    async ({ path, content }) =>
      handleToolCall(async () => {
        const { dir, file } = splitPath(path);
        const result = await client.uapiPost("Fileman", "save_file_content", {
          dir,
          file,
          content,
        });
        return formatSuccess(`File created: ${path}`, result.data);
      })
  );

  // Size tiers for read_file. Below SMALL → inline. Below MEDIUM → return
  // head+tail+size header and tell the model to call read_file_range for
  // missing slices. Above MEDIUM → refuse and direct to download_file.
  // Tuned for prod's 130k context — at 32KB inline, the model still has
  // 100k+ tokens for everything else.
  const READ_FILE_SMALL_BYTES = 32 * 1024;
  const READ_FILE_MEDIUM_BYTES = 256 * 1024;
  const READ_FILE_HEAD_BYTES = 8 * 1024;
  const READ_FILE_TAIL_BYTES = 4 * 1024;

  server.tool(
    "read_file",
    `Read a file's contents from the cPanel host into the model's context.

Tiered by size:
- ≤${READ_FILE_SMALL_BYTES / 1024} KB → returned inline as today.
- ≤${READ_FILE_MEDIUM_BYTES / 1024} KB → returned as a header + first ${READ_FILE_HEAD_BYTES / 1024} KB + last ${READ_FILE_TAIL_BYTES / 1024} KB. Call read_file_range to fetch missing slices.
- > ${READ_FILE_MEDIUM_BYTES / 1024} KB → REFUSED. Use download_file to copy to your workspace, then read locally with read_file_range or your bundled fs tools.

For pure 'copy from cPanel to my workspace' always prefer download_file — it skips the model entirely.`,
    { path: z.string().describe("Full file path to read, e.g. /public_html/index.php") },
    async ({ path }) =>
      handleToolCall(async () => {
        const { dir, file } = splitPath(path);
        const result = await client.uapi("Fileman", "get_file_content", {
          dir,
          file,
        });
        const raw = (result.data as { content?: string } | undefined)?.content ?? "";
        const bytes = Buffer.byteLength(raw, "utf8");
        if (bytes <= READ_FILE_SMALL_BYTES) {
          return formatData({ path, bytes, content: raw });
        }
        if (bytes > READ_FILE_MEDIUM_BYTES) {
          throw new Error(
            `${path} is ${(bytes / 1024).toFixed(1)} KB — too large to inline. Use download_file({ path: "${path}" }) to copy it to your workspace, then read it locally. Or use read_file_range({ path, offset, length }) for a specific slice.`,
          );
        }
        const head = raw.slice(0, READ_FILE_HEAD_BYTES);
        const tail = raw.slice(Math.max(raw.length - READ_FILE_TAIL_BYTES, READ_FILE_HEAD_BYTES));
        const omitted = bytes - Buffer.byteLength(head, "utf8") - Buffer.byteLength(tail, "utf8");
        return formatData({
          path,
          bytes,
          truncated: true,
          head_bytes: Buffer.byteLength(head, "utf8"),
          tail_bytes: Buffer.byteLength(tail, "utf8"),
          omitted_bytes: omitted,
          hint: `File too large to inline. Returned first ${(Buffer.byteLength(head, "utf8") / 1024).toFixed(1)} KB and last ${(Buffer.byteLength(tail, "utf8") / 1024).toFixed(1)} KB. Use read_file_range({ path: "${path}", offset, length }) to fetch other slices, or download_file to copy to workspace.`,
          head,
          tail,
        });
      })
  );

  server.tool(
    "grep_file",
    `Search a single file on the cPanel host for a regex pattern and return matching lines with surrounding context — the small-read pattern. Cheaper than read_file when you only need the lines around a specific symbol or string. Returns line numbers + context_lines around each match. Caps total matches and total bytes returned.

Use this when:
- The user asked "where is X defined" / "find all calls to Y" / "show me the function that does Z"
- You're searching across PHP/JS/config/log files for a config value or error string
- You want to read a slice of a large file (>32 KB) without read_file_range knowing exact byte offsets`,
    {
      path: z.string().describe("Full file path on the cPanel host"),
      pattern: z
        .string()
        .describe("JavaScript regex pattern. Examples: 'function foo', 'mysql_connect', '\\\\bclass\\\\s+\\\\w+'"),
      context_lines: z
        .number()
        .int()
        .nonnegative()
        .max(20)
        .optional()
        .describe("Lines of context before+after each match (default 2, max 20)"),
      max_matches: z
        .number()
        .int()
        .positive()
        .max(500)
        .optional()
        .describe("Cap the number of matches returned (default 100, max 500)"),
      case_insensitive: z.boolean().optional().describe("Default false"),
      multiline: z
        .boolean()
        .optional()
        .describe("If true, regex applies across line boundaries (m flag in JS regex)."),
    },
    async ({ path: filePath, pattern, context_lines, max_matches, case_insensitive, multiline }) =>
      handleToolCall(async () => {
        const ctx = context_lines ?? 2;
        const cap = max_matches ?? 100;
        const flags = "g" + (case_insensitive ? "i" : "") + (multiline ? "m" : "");
        let re: RegExp;
        try {
          re = new RegExp(pattern, flags);
        } catch (err) {
          throw new Error(
            `invalid regex /${pattern}/${flags}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        const { dir, file } = splitPath(filePath);
        const result = await client.uapi("Fileman", "get_file_content", {
          dir,
          file,
        });
        const raw = (result.data as { content?: string } | undefined)?.content ?? "";
        const lines = raw.split(/\r?\n/);
        // Set of line indices to emit (matched + their context windows).
        const wanted = new Set<number>();
        let matches = 0;
        for (let i = 0; i < lines.length; i++) {
          re.lastIndex = 0;
          if (re.test(lines[i])) {
            matches++;
            if (matches > cap) break;
            for (let j = Math.max(0, i - ctx); j <= Math.min(lines.length - 1, i + ctx); j++) {
              wanted.add(j);
            }
          }
        }
        if (matches === 0) {
          return formatData({
            path: filePath,
            pattern,
            matches: 0,
            total_lines: lines.length,
            note: "No matches.",
          });
        }
        const sorted = [...wanted].sort((a, b) => a - b);
        type Block = { start: number; end: number; lines: { lineno: number; text: string }[] };
        const blocks: Block[] = [];
        let cur: Block | null = null;
        for (const idx of sorted) {
          if (cur && idx === cur.end + 1) {
            cur.end = idx;
            cur.lines.push({ lineno: idx + 1, text: lines[idx] });
          } else {
            cur = {
              start: idx,
              end: idx,
              lines: [{ lineno: idx + 1, text: lines[idx] }],
            };
            blocks.push(cur);
          }
        }
        return formatData({
          path: filePath,
          pattern,
          flags,
          matches: Math.min(matches, cap),
          truncated: matches > cap,
          total_lines: lines.length,
          blocks: blocks.map((b) => ({
            start_line: b.start + 1,
            end_line: b.end + 1,
            content: b.lines.map((l) => `${l.lineno}: ${l.text}`).join("\n"),
          })),
        });
      })
  );

  server.tool(
    "grep_files",
    `Recursively search files under a cPanel directory for a regex pattern. Returns one block per matching file with the matching line numbers + context. Mirrors what 'grep -r' or ripgrep gives you — use this BEFORE read_file when the question is "where" rather than "what's in this exact file".

Honor max_files (default 50) and max_total_matches (default 200) so a wide search doesn't blow context.`,
    {
      dir: z.string().describe("Directory to search recursively, e.g. /public_html"),
      pattern: z.string().describe("JavaScript regex pattern"),
      glob: z
        .string()
        .optional()
        .describe("Optional filename glob filter, e.g. '*.php' or '*.{js,ts}'. Default: any text file."),
      context_lines: z.number().int().nonnegative().max(10).optional().describe("Default 1, max 10"),
      max_files: z.number().int().positive().max(200).optional().describe("Default 50, max 200"),
      max_total_matches: z
        .number()
        .int()
        .positive()
        .max(1000)
        .optional()
        .describe("Cap aggregate matches across all files (default 200, max 1000)"),
      case_insensitive: z.boolean().optional(),
    },
    async ({
      dir,
      pattern,
      glob: globPattern,
      context_lines,
      max_files,
      max_total_matches,
      case_insensitive,
    }) =>
      handleToolCall(async () => {
        validatePath(dir);
        const ctx = context_lines ?? 1;
        const fileCap = max_files ?? 50;
        const matchCap = max_total_matches ?? 200;
        const flags = "g" + (case_insensitive ? "i" : "");
        let re: RegExp;
        try {
          re = new RegExp(pattern, flags);
        } catch (err) {
          throw new Error(
            `invalid regex /${pattern}/${flags}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        const globRe = globPattern
          ? new RegExp(
              "^" +
                globPattern
                  .replace(/[.+^${}()|[\]\\]/g, "\\$&")
                  .replace(/\*/g, ".*")
                  .replace(/\?/g, ".")
                  .replace(/\{([^}]+)\}/g, (_m, alts: string) => `(?:${alts.replace(/,/g, "|")})`) +
                "$",
            )
          : null;
        // BFS through Fileman list_files. Cap walked dirs to avoid runaway.
        const queue: string[] = [dir];
        const visited = new Set<string>();
        type FileResult = {
          path: string;
          matches: number;
          blocks: { start_line: number; end_line: number; content: string }[];
        };
        const results: FileResult[] = [];
        let totalMatches = 0;
        let walkedDirs = 0;
        const DIR_CAP = 200;
        while (queue.length > 0 && results.length < fileCap && totalMatches < matchCap) {
          const cur = queue.shift()!;
          if (visited.has(cur)) continue;
          visited.add(cur);
          walkedDirs++;
          if (walkedDirs > DIR_CAP) break;
          let entries: Array<{ file: string; type: string }>;
          try {
            const lsResult = await client.uapi("Fileman", "list_files", { dir: cur, include_mime: "0" });
            const data = (lsResult.data as { contents?: Array<{ file: string; type: string }> } | undefined) ?? {};
            entries = Array.isArray(data.contents) ? data.contents : [];
          } catch {
            continue;
          }
          for (const e of entries) {
            if (results.length >= fileCap || totalMatches >= matchCap) break;
            const childPath = cur.endsWith("/") ? cur + e.file : cur + "/" + e.file;
            if (e.type === "dir") {
              queue.push(childPath);
              continue;
            }
            if (e.type !== "file") continue;
            if (globRe && !globRe.test(e.file)) continue;
            // Read and search
            try {
              const r = await client.uapi("Fileman", "get_file_content", {
                dir: cur,
                file: e.file,
              });
              const raw = ((r.data as { content?: string } | undefined)?.content ?? "");
              if (!raw) continue;
              const lines = raw.split(/\r?\n/);
              const wanted = new Set<number>();
              let fileMatches = 0;
              for (let i = 0; i < lines.length; i++) {
                re.lastIndex = 0;
                if (re.test(lines[i])) {
                  fileMatches++;
                  totalMatches++;
                  if (totalMatches >= matchCap) break;
                  for (let j = Math.max(0, i - ctx); j <= Math.min(lines.length - 1, i + ctx); j++) {
                    wanted.add(j);
                  }
                }
              }
              if (fileMatches > 0) {
                const sorted = [...wanted].sort((a, b) => a - b);
                type Block = { start: number; end: number; lines: { lineno: number; text: string }[] };
                const blocks: Block[] = [];
                let curBlock: Block | null = null;
                for (const idx of sorted) {
                  if (curBlock && idx === curBlock.end + 1) {
                    curBlock.end = idx;
                    curBlock.lines.push({ lineno: idx + 1, text: lines[idx] });
                  } else {
                    curBlock = {
                      start: idx,
                      end: idx,
                      lines: [{ lineno: idx + 1, text: lines[idx] }],
                    };
                    blocks.push(curBlock);
                  }
                }
                results.push({
                  path: childPath,
                  matches: fileMatches,
                  blocks: blocks.map((b) => ({
                    start_line: b.start + 1,
                    end_line: b.end + 1,
                    content: b.lines.map((l) => `${l.lineno}: ${l.text}`).join("\n"),
                  })),
                });
              }
            } catch {
              continue;
            }
          }
        }
        return formatData({
          dir,
          pattern,
          flags,
          glob: globPattern ?? null,
          files_with_matches: results.length,
          total_matches: totalMatches,
          truncated_files: results.length >= fileCap,
          truncated_matches: totalMatches >= matchCap,
          dirs_walked: walkedDirs,
          results,
        });
      })
  );

  server.tool(
    "read_file_range",
    "Read a byte range from a file on the cPanel host. Use this after read_file returned a head/tail-truncated response to fetch a missing slice — for example, lines around a particular pattern. Server-side cPanel UAPI doesn't support native ranged reads, so we still fetch the full file once on the MCP side and slice in memory; the win is keeping the LLM context small.",
    {
      path: z.string().describe("Full file path"),
      offset: z.number().int().nonnegative().describe("Byte offset to start at (0-based)"),
      length: z
        .number()
        .int()
        .positive()
        .max(64 * 1024)
        .describe("Number of bytes to return (max 65536)"),
    },
    async ({ path, offset, length }) =>
      handleToolCall(async () => {
        const { dir, file } = splitPath(path);
        const result = await client.uapi("Fileman", "get_file_content", {
          dir,
          file,
        });
        const raw = (result.data as { content?: string } | undefined)?.content ?? "";
        const totalBytes = Buffer.byteLength(raw, "utf8");
        const slice = raw.slice(offset, offset + length);
        return formatData({
          path,
          offset,
          length: Buffer.byteLength(slice, "utf8"),
          total_bytes: totalBytes,
          eof: offset + length >= totalBytes,
          content: slice,
        });
      })
  );

  server.tool(
    "edit_file",
    "Replace the entire contents of an existing file on the cPanel host. To make a small change: 1) `read_file({ path })` to get the current text, 2) modify it in your reasoning, 3) call `edit_file({ path, content: <full new text> })` with the complete updated file. There's no diff/patch endpoint — every edit is a full rewrite.",
    {
      path: z.string().describe("Full file path to edit"),
      content: z.string().describe("Full replacement file content. NOT a diff."),
    },
    async ({ path, content }) =>
      handleToolCall(async () => {
        const { dir, file } = splitPath(path);
        const result = await client.uapiPost("Fileman", "save_file_content", {
          dir,
          file,
          content,
        });
        return formatSuccess(`File updated: ${path}`, result.data);
      })
  );

  server.tool(
    "delete_file",
    "Delete a file or directory (permanently — use trash_file if you want to be able to restore). Calls API2 Fileman::fileop op=unlink because UAPI Fileman has no equivalent.",
    { path: z.string().describe("Full path to delete") },
    async ({ path }) =>
      handleToolCall(async () => {
        const data = await client.api2("Fileman", "fileop", {
          op: "unlink",
          sourcefiles: path,
        });
        return formatSuccess(`Deleted: ${path}`, data);
      })
  );

  server.tool(
    "trash_file",
    "Move a file or directory to the cPanel Trash (recoverable). Use delete_file if you want it gone permanently.",
    { path: z.string().describe("Full path to send to trash") },
    async ({ path }) =>
      handleToolCall(async () => {
        const data = await client.api2("Fileman", "fileop", {
          op: "trash",
          sourcefiles: path,
        });
        return formatSuccess(`Moved to trash: ${path}`, data);
      })
  );

  // --- FlatClaw additions ---

  server.tool(
    "upload_file",
    "Upload a file from the local filesystem to cPanel via Fileman::upload_files. Use this for binary files (images, fonts, archives) or for any file you'd rather not embed in a JSON tool argument. For text files prefer create_file/edit_file. Overwrites existing files at the destination.",
    {
      local_path: z
        .string()
        .describe(
          "Absolute path on the agent's local filesystem to the file to upload"
        ),
      remote_dir: z
        .string()
        .describe(
          "Destination directory on cPanel (e.g. /public_html or /home/user/public_html/assets)"
        ),
      remote_name: z
        .string()
        .optional()
        .describe(
          "Override the destination filename. Defaults to basename(local_path)."
        ),
    },
    async ({ local_path, remote_dir, remote_name }) =>
      handleToolCall(async () => {
        validatePath(remote_dir);
        const result = await client.uapiUpload(
          "Fileman",
          "upload_files",
          { dir: remote_dir, overwrite: "1" },
          [{ fieldName: "file-1", localPath: local_path, remoteName: remote_name }]
        );
        return formatSuccess(
          `Uploaded to ${remote_dir}/${remote_name ?? "<basename>"}`,
          result.data
        );
      })
  );

  server.tool(
    "mkdir",
    "Create a new directory on cPanel. Calls API2 Fileman::mkdir (UAPI has no equivalent). Returns an error if the dir already exists — treat that as already-done.",
    {
      parent_dir: z
        .string()
        .describe(
          "Parent directory under which to create the new dir (e.g. /public_html)"
        ),
      name: z.string().describe("Name of the new directory (no slashes)"),
    },
    async ({ parent_dir, name }) =>
      handleToolCall(async () => {
        validatePath(parent_dir);
        if (name.includes("/")) {
          throw new Error(
            "`name` must not contain slashes; use parent_dir for path segments."
          );
        }
        const data = await client.api2("Fileman", "mkdir", {
          path: parent_dir,
          name,
        });
        return formatSuccess(`Created ${parent_dir}/${name}`, data);
      })
  );

  server.tool(
    "move_path",
    "Move or rename a file or directory on cPanel via API2 Fileman::fileop op=move. Source and destination are both full paths. To rename in place, set src and dest to the same parent dir with different filenames.",
    {
      src: z.string().describe("Source full path (file or directory)"),
      dest: z
        .string()
        .describe("Destination full path (final path, not a parent dir)"),
    },
    async ({ src, dest }) =>
      handleToolCall(async () => {
        validatePath(src);
        validatePath(dest);
        const data = await client.api2("Fileman", "fileop", {
          op: "move",
          sourcefiles: src,
          destfiles: dest,
        });
        return formatSuccess(`Moved ${src} → ${dest}`, data);
      })
  );

  server.tool(
    "copy_path",
    "Copy a file or directory on cPanel via API2 Fileman::fileop op=copy. Source and destination are both full paths.",
    {
      src: z.string().describe("Source full path"),
      dest: z.string().describe("Destination full path"),
    },
    async ({ src, dest }) =>
      handleToolCall(async () => {
        validatePath(src);
        validatePath(dest);
        const data = await client.api2("Fileman", "fileop", {
          op: "copy",
          sourcefiles: src,
          destfiles: dest,
        });
        return formatSuccess(`Copied ${src} → ${dest}`, data);
      })
  );

  // ----- Direct-copy tools (no model relay) ----------------------------
  // These let the agent move bytes between cPanel and the agent's
  // workspace WITHOUT putting the file content in the model's context.
  // Use these for "copy this file from cPanel to my workspace" or
  // "upload this workspace file to cPanel" — the read_file / create_file
  // pair is for cases where the agent actually needs to inspect /
  // modify the content.

  server.tool(
    "download_file",
    "Download / copy a file from cPanel directly to the agent's workspace on disk — bytes never pass through the model. **This is the right tool any time the user says 'copy', 'download', 'fetch', 'pull', 'grab', or 'save' a cPanel file to the workspace.** Vastly more efficient than read_file → write for files of any non-trivial size. Defaults the destination to OPENCLAW_WORKSPACE_PATH/<basename> so the agent doesn't even need to specify out_path.",
    {
      remote_path: z
        .string()
        .describe("Full cPanel path to fetch, e.g. /public_html/demo/index.php"),
      out_path: z
        .string()
        .optional()
        .describe(
          "Local destination. Defaults to OPENCLAW_WORKSPACE_PATH/<basename(remote_path)>. Pass an absolute path to override.",
        ),
    },
    async ({ remote_path, out_path }) =>
      handleToolCall(async () => {
        validatePath(remote_path);
        const { dir, file } = splitPath(remote_path);
        const result = await client.uapi("Fileman", "get_file_content", {
          dir,
          file,
        });
        const content = (result.data as { content?: string })?.content ?? "";
        const target =
          out_path ?? workspaceDefault(file) ?? path.resolve(process.cwd(), file);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, content, "utf8");
        return formatSuccess(`copied ${remote_path} → ${target}`, {
          remote_path,
          local_path: target,
          bytes: Buffer.byteLength(content, "utf8"),
        });
      }),
  );

  server.tool(
    "download_directory",
    "Recursively download / copy a cPanel directory to the agent's workspace. **The right tool for 'copy / download / fetch / pull / grab the public_html/foo directory to my workspace'.** Walks the remote tree via list_files + get_file_content, writes each file to disk under out_dir (defaults to OPENCLAW_WORKSPACE_PATH/<basename(remote_dir)>). No content passes through the model — only the count + total bytes copied are returned.",
    {
      remote_dir: z
        .string()
        .describe("Full cPanel directory path, e.g. /public_html/demo"),
      out_dir: z
        .string()
        .optional()
        .describe(
          "Local destination directory. Defaults to OPENCLAW_WORKSPACE_PATH/<basename(remote_dir)>.",
        ),
      max_files: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe("Cap on files to copy. Default 200."),
      include_hidden: z
        .boolean()
        .optional()
        .describe("Include dotfiles. Default false."),
    },
    async ({ remote_dir, out_dir, max_files, include_hidden }) =>
      handleToolCall(async () => {
        validatePath(remote_dir);
        const cap = max_files ?? 200;
        const baseLocal =
          out_dir ?? workspaceDefault(path.basename(remote_dir)) ?? path.resolve(process.cwd(), path.basename(remote_dir));
        const visited: Array<{ remote: string; local: string; bytes: number }> = [];
        let totalBytes = 0;

        async function walk(remote: string, local: string): Promise<void> {
          if (visited.length >= cap) return;
          const r = await client.uapi("Fileman", "list_files", {
            dir: remote,
            include_mime: "1",
            include_permissions: "1",
          });
          const entries = (r.data as Array<{
            file?: string;
            type?: string;
          }>) ?? [];
          await fs.mkdir(local, { recursive: true });
          for (const e of entries) {
            if (visited.length >= cap) break;
            const name = e.file ?? "";
            if (!name) continue;
            if (!include_hidden && name.startsWith(".")) continue;
            const remoteChild = `${remote.replace(/\/+$/, "")}/${name}`;
            const localChild = path.join(local, name);
            if (e.type === "dir") {
              await walk(remoteChild, localChild);
            } else if (e.type === "file") {
              const fr = await client.uapi("Fileman", "get_file_content", {
                dir: remote,
                file: name,
              });
              const content = (fr.data as { content?: string })?.content ?? "";
              await fs.writeFile(localChild, content, "utf8");
              const bytes = Buffer.byteLength(content, "utf8");
              totalBytes += bytes;
              visited.push({ remote: remoteChild, local: localChild, bytes });
            }
          }
        }

        await walk(remote_dir, baseLocal);
        return formatSuccess(
          `copied ${visited.length} file(s) from ${remote_dir} → ${baseLocal}`,
          {
            remote_dir,
            out_dir: baseLocal,
            file_count: visited.length,
            total_bytes: totalBytes,
            files: visited.slice(0, 20),
            truncated: visited.length === cap,
          },
        );
      }),
  );

  server.tool(
    "upload_file_from_workspace",
    "Symmetric counterpart to download_file: read a file from the agent's local workspace and upload its content to cPanel via Fileman::save_file_content — bytes never pass through the model. Use for 'put this workspace file onto cPanel' instead of read → create_file. For binary uploads (images, archives) use upload_file (multipart).",
    {
      local_path: z
        .string()
        .describe(
          "Path to a file on the agent's local filesystem. Use OPENCLAW_WORKSPACE_PATH-relative or absolute paths.",
        ),
      remote_path: z
        .string()
        .describe("Destination cPanel path, e.g. /public_html/demo/index.php"),
    },
    async ({ local_path, remote_path }) =>
      handleToolCall(async () => {
        validatePath(remote_path);
        // Resolve relative paths against the workspace if available.
        const resolved =
          path.isAbsolute(local_path)
            ? local_path
            : path.join(
                workspaceDefault() ?? process.cwd(),
                local_path,
              );
        const content = await fs.readFile(resolved, "utf8");
        const { dir, file } = splitPath(remote_path);
        const result = await client.uapiPost("Fileman", "save_file_content", {
          dir,
          file,
          content,
        });
        return formatSuccess(
          `uploaded ${resolved} → ${remote_path}`,
          {
            local_path: resolved,
            remote_path,
            bytes: Buffer.byteLength(content, "utf8"),
            response: result.data,
          },
        );
      }),
  );

  server.tool(
    "chmod_path",
    "Change permissions on a file or directory via API2 Fileman::fileop op=chmod. Mode is an octal string like \"0755\" or \"0644\".",
    {
      path: z.string().describe("Full path to chmod"),
      mode: z.string().describe('Octal mode string, e.g. "0755"'),
    },
    async ({ path, mode }) =>
      handleToolCall(async () => {
        validatePath(path);
        const data = await client.api2("Fileman", "fileop", {
          op: "chmod",
          sourcefiles: path,
          metadata: mode,
        });
        return formatSuccess(`chmod ${mode} ${path}`, data);
      })
  );
}
