/* Drives the server over stdio with the real MCP client, so this exercises the
 * actual protocol rather than calling the handlers directly.
 *
 * Network-dependent cases are skipped when DEADWEIGHT_OFFLINE=1 is set, which
 * is what CI uses — the protocol surface is what must not regress, and the
 * registry is not ours to depend on in a test run. */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, "..", "src", "index.js");
const online = process.env.DEADWEIGHT_OFFLINE !== "1";

let passed = 0;
let failed = 0;
const check = (label, ok, detail = "") => {
  if (ok) { passed++; console.log(`  ok    ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`); }
};

const client = new Client({ name: "smoke", version: "1.0.0" }, { capabilities: {} });
const transport = new StdioClientTransport({ command: process.execPath, args: [entry] });

console.log("connecting…");
await client.connect(transport);
console.log("connected\n");

// --- tool listing -----------------------------------------------------------
const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
check("four tools advertised", tools.length === 4, `got ${tools.length}`);
check(
  "expected tool names",
  names.join(",") === "audit_project,compare_packages,find_lighter,weigh_package",
  names.join(",")
);
check("every tool has a description", tools.every((t) => t.description?.length > 20));
check("every tool has an input schema", tools.every((t) => t.inputSchema?.type === "object"));

// --- offline tool -----------------------------------------------------------
const lighter = await client.callTool({ name: "find_lighter", arguments: { name: "moment" } });
const lighterText = lighter.content[0].text;
check("find_lighter knows moment", /dayjs|date-fns/.test(lighterText));
check("find_lighter gives a caveat", /caveat/i.test(lighterText));

const unknown = await client.callTool({ name: "find_lighter", arguments: { name: "some-obscure-pkg-xyz" } });
check("find_lighter handles unknown packages", /No curated alternative/.test(unknown.content[0].text));

// --- error handling ---------------------------------------------------------
const bogus = await client.callTool({ name: "no_such_tool", arguments: {} });
check("unknown tool reports an error", bogus.isError === true);

// --- network cases ----------------------------------------------------------
if (online) {
  const weighed = await client.callTool({ name: "weigh_package", arguments: { name: "picocolors" } });
  const t = weighed.content[0].text;
  check("weigh_package returns a report", /unpacked/.test(t) && /picocolors@/.test(t), t.slice(0, 80));
  check("weigh_package states the disclaimer", /Install weight/.test(t));

  const missing = await client.callTool({
    name: "weigh_package",
    arguments: { name: "this-package-definitely-does-not-exist-9z8y7x" }
  });
  check("missing package is an error, not a crash", missing.isError === true);

  const cmp = await client.callTool({
    name: "compare_packages",
    arguments: { names: ["picocolors", "chalk"] }
  });
  const ct = cmp.content[0].text;
  check("compare_packages tabulates", /picocolors/.test(ct) && /chalk/.test(ct));
  check("compare_packages sorts by install weight", ct.indexOf("picocolors") < ct.indexOf("chalk"));
  check("compare_packages warns the order is not bundle impact", /NOT a ranking of bundle impact/.test(ct));

  const audit = await client.callTool({
    name: "audit_project",
    arguments: { packageJsonPath: join(here, "..", "package.json") }
  });
  check("audit_project reads its own project", /production dependencies/.test(audit.content[0].text));
} else {
  console.log("  skip  network cases (DEADWEIGHT_OFFLINE=1)");
}

await client.close();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
