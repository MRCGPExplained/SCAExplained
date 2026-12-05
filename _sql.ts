/**
 * Talk to the Supabase MCP server directly, over stdio.
 *
 * Claude Code's own connection to supabase-sca times out, and it is a
 * project-level stdio server so it cannot be re-dialled from inside a
 * session. The server itself is fine — the package runs, the token is in
 * .mcp.json — so this speaks the same protocol to the same binary with the
 * same credentials, and skips the plumbing that is broken.
 *
 * MCP over stdio is newline-delimited JSON-RPC 2.0: initialize, then the
 * initialized notification, then tools/call.
 *
 * The token is read out of .mcp.json and handed to the child process. It is
 * never printed.
 *
 *   npx tsx _sql.ts "select 1 as ok"
 *   npx tsx _sql.ts --file query.sql
 */
import { spawn } from "child_process";
import fs from "fs";

const PROJECT_ID = "mdwijqzamirvdmccttya";

function serverArgs(): { command: string; args: string[] } {
  const cfg = JSON.parse(fs.readFileSync(".mcp.json", "utf8")) as {
    mcpServers: Record<string, { command: string; args: string[] }>;
  };
  const s = cfg.mcpServers["supabase-sca"];
  if (!s) throw new Error("supabase-sca not found in .mcp.json");
  return { command: s.command, args: s.args };
}

/** DDL goes through apply_migration so Supabase records it, rather than
 *  through execute_sql, which leaves no trace that the schema moved. */
export async function migrate(name: string, query: string): Promise<unknown> {
  return run("apply_migration", { project_id: PROJECT_ID, name, query });
}

export async function sql(query: string): Promise<unknown> {
  return run("execute_sql", { project_id: PROJECT_ID, query });
}

async function run(tool: string, toolArgs: Record<string, unknown>): Promise<unknown> {
  const { command, args } = serverArgs();
  const child = spawn(command, args, {
    stdio: ["pipe", "pipe", "pipe"],
    shell: process.platform === "win32",
  });

  let buf = "";
  const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();

  child.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } };
        if (typeof msg.id === "number" && pending.has(msg.id)) {
          pending.get(msg.id)!(msg);
          pending.delete(msg.id);
        }
      } catch { /* server chatter that is not a JSON-RPC frame */ }
    }
  });

  // Stderr is where the server reports a bad token or a failed start, so it
  // is surfaced rather than swallowed — that is the whole reason this exists.
  child.stderr.on("data", (d: Buffer) => {
    const t = d.toString().trim();
    if (t) console.error("[mcp]", t.slice(0, 300));
  });

  let nextId = 1;
  const send = (method: string, params?: unknown): Promise<{ result?: unknown; error?: { message: string } }> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out after 90s`)), 90_000);
      pending.set(id, (v) => { clearTimeout(timer); resolve(v); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  };
  const notify = (method: string) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");

  try {
    const init = await send("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "sca-local", version: "1.0.0" },
    });
    if (init.error) throw new Error(`initialize: ${init.error.message}`);
    notify("notifications/initialized");

    const res = await send("tools/call", { name: tool, arguments: toolArgs });
    if (res.error) throw new Error(res.error.message);

    // The server returns the rows as text inside a content block.
    const content = (res.result as { content?: { type: string; text?: string }[] })?.content ?? [];
    const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("");

    /*
      Two layers of wrapping, and missing the outer one fails silently.

      The text block is itself a JSON object, {"result": "..."}, whose string
      holds the rows inside an untrusted-data boundary. Pulling the array
      straight out of the raw text matches a region where every quote is
      still backslash-escaped, so JSON.parse throws and the catch hands back
      the whole string — which looks fine when a human reads the output and
      breaks the moment a caller expects rows.
    */
    let payload = text;
    try {
      const outer = JSON.parse(text) as { result?: string };
      if (typeof outer?.result === "string") payload = outer.result;
    } catch { /* already unwrapped */ }

    /*
      A failure must not come back as a value.

      When the call reaches the server but the server's own request fails,
      JSON-RPC reports success and the failure arrives as the text payload:
      {"error":{"name":"TypeError","message":"fetch failed"}}. There is no
      array in it, so this used to fall through and hand the error object to
      the caller as if it were data. _writeessentials.ts then wrote that
      object into the rollback snapshot it had just "taken" and only noticed
      one line later, when the thing it was about to trust turned out to
      have no .filter. A snapshot that records nothing, taken immediately
      before a 246-row write, is the one failure here that cannot be undone.

      Guarded here rather than at each call site: a caller that has to check
      Array.isArray before believing its own query is a caller that will
      forget. Rows are always an array, so a top-level {error:{...}} cannot
      be a result.
    */
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (Array.isArray(parsed)) return parsed;
      const err = (parsed as { error?: { name?: string; message?: string } } | null)?.error;
      if (err?.message) throw new Error(`${tool}: ${err.name ? `${err.name}: ` : ""}${err.message}`);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith(`${tool}:`)) throw e;
      /* not JSON at all — fall through to the array scan below */
    }

    try {
      const m = payload.match(/\[[\s\S]*\]/);
      return m ? JSON.parse(m[0]) : payload;
    } catch {
      return payload;
    }
  } finally {
    child.kill();
  }
}

async function main() {
  const arg = process.argv[2];
  if (!arg) { console.error('usage: npx tsx _sql.ts "select 1" | --file q.sql'); process.exit(1); }
  if (arg === "--migration") {
    const name = process.argv[3];
    const q = fs.readFileSync(process.argv[4], "utf8");
    console.log(JSON.stringify(await migrate(name, q), null, 2));
    return;
  }
  const query = arg === "--file" ? fs.readFileSync(process.argv[3], "utf8") : arg;
  const rows = await sql(query);
  console.log(typeof rows === "string" ? rows : JSON.stringify(rows, null, 2));
}

if (process.argv[1]?.endsWith("_sql.ts")) {
  main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
}
