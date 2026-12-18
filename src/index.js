#!/usr/bin/env node
/* deadweight-mcp — tells an agent what a dependency actually costs. */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { dirname, resolve as resolvePath } from "node:path";

import { weigh, bytes, DISCLAIMER } from "./weigh.js";
import { findLighter, ALTERNATIVES } from "./alternatives.js";
import { measureInstalled, readPackageJson } from "./installed.js";
import { NotFound } from "./registry.js";

const VERSION = "1.0.0";

const TOOLS = [
  {
    name: "weigh_package",
    description:
      "What one npm package costs to install: its own size, the size of everything it " +
      "pulls in, how many packages that is, whether it tree-shakes, its licence and " +
      "whether it is deprecated. Call this BEFORE recommending or adding a dependency.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Package name, e.g. 'date-fns' or '@scope/pkg'." },
        version: { type: "string", description: "Version or range. Defaults to 'latest'." }
      },
      required: ["name"]
    }
  },
  {
    name: "compare_packages",
    description:
      "Weigh several packages side by side, to choose between candidates that do the " +
      "same job. Returns a table sorted by total install weight.",
    inputSchema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          description: "Package names to compare, 2 to 8 of them.",
          minItems: 2,
          maxItems: 8
        }
      },
      required: ["names"]
    }
  },
  {
    name: "audit_project",
    description:
      "Weigh every production dependency of a project. If node_modules is present the " +
      "sizes are measured exactly from disk; otherwise they are estimated from the " +
      "registry. Flags deprecated packages and suggests lighter alternatives.",
    inputSchema: {
      type: "object",
      properties: {
        packageJsonPath: { type: "string", description: "Absolute path to a package.json." },
        top: { type: "number", description: "How many of the heaviest to list. Default 15." }
      },
      required: ["packageJsonPath"]
    }
  },
  {
    name: "find_lighter",
    description:
      "Known lighter replacements for a package that is commonly reached for out of " +
      "habit, with the reason and the caveat. Returns guidance, not an instruction.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Package name." } },
      required: ["name"]
    }
  }
];

const text = (s) => ({ content: [{ type: "text", text: s }] });
const fail = (s) => ({ content: [{ type: "text", text: s }], isError: true });

function renderWeigh(r) {
  const lines = [];
  lines.push(`${r.name}@${r.version}${r.deprecated ? "  ** DEPRECATED **" : ""}`);
  if (r.deprecated) lines.push(`  deprecation notice: ${r.deprecated}`);
  lines.push("");
  lines.push(`  download        ${bytes(r.ownDownload)}  (compressed tarball)`);
  lines.push(`  unpacked        ${bytes(r.ownUnpacked)}${r.fileCount ? `  across ${r.fileCount} files` : ""}`);
  lines.push(`  with deps       ${bytes(r.totalUnpacked)}  across ${r.packageCount} package${r.packageCount === 1 ? "" : "s"}`);
  lines.push(`  direct deps     ${r.directDependencies}`);
  lines.push(`  tree-shaking    ${r.treeShaking.verdict}${r.treeShaking.signals.length ? `  (${r.treeShaking.signals.join(", ")})` : ""}`);
  lines.push(`  licence         ${r.license}`);
  lines.push(`  bundled types   ${r.hasTypes ? "yes" : "no"}`);

  if (r.heaviest.length) {
    lines.push("", "  heaviest dependencies:");
    for (const h of r.heaviest) lines.push(`    ${bytes(h.size).padStart(9)}  ${h.name}@${h.version}`);
  }

  const notes = [];
  if (r.approximate) notes.push("Some ranges could not be parsed exactly; those resolved to the newest stable release.");
  if (r.truncated) notes.push("The dependency tree was larger than the walk limit, so the total is a floor, not a total.");
  if (r.missingSizes) notes.push(`${r.missingSizes} package(s) publish no size metadata and are not counted.`);
  if (r.unresolved.length) notes.push(`Unresolved: ${r.unresolved.slice(0, 5).join("; ")}`);

  lines.push("", `  ${DISCLAIMER}`);
  if (notes.length) {
    lines.push("");
    for (const n of notes) lines.push(`  note: ${n}`);
  }

  const alt = ALTERNATIVES[r.name];
  if (alt) {
    lines.push("", `  lighter options exist — ${alt.why}`);
    for (const s of alt.swaps) lines.push(`    - ${s}`);
    if (alt.caveat) lines.push(`    caveat: ${alt.caveat}`);
  }
  return lines.join("\n");
}

async function handle(name, args) {
  if (name === "weigh_package") {
    const r = await weigh(args.name, args.version || "latest");
    return text(renderWeigh(r));
  }

  if (name === "compare_packages") {
    const names = args.names || [];
    if (names.length < 2) return fail("Give at least two package names to compare.");
    const rows = [];
    for (const n of names) {
      try {
        const r = await weigh(n);
        rows.push(r);
      } catch (err) {
        rows.push({ name: n, error: err instanceof NotFound ? "not found" : err.message });
      }
    }
    rows.sort((a, b) => (a.error ? 1 : b.error ? -1 : a.totalUnpacked - b.totalUnpacked));

    const out = [
      "package".padEnd(24) + "download".padStart(11) + "with deps".padStart(12) +
        "pkgs".padStart(6) + "  tree-shakes",
      "-".repeat(70)
    ];
    for (const r of rows) {
      if (r.error) { out.push(`${r.name.padEnd(24)}  ${r.error}`); continue; }
      out.push(
        `${r.name}@${r.version}`.padEnd(24) +
        bytes(r.ownDownload).padStart(11) +
        bytes(r.totalUnpacked).padStart(12) +
        String(r.packageCount).padStart(6) +
        "  " + r.treeShaking.verdict
      );
    }
    const shakeable = rows.filter((r) => !r.error && r.treeShaking.verdict === "likely");
    out.push("", "Sorted by install weight — which is NOT a ranking of bundle impact.");
    if (shakeable.length) {
      out.push(
        `${shakeable.map((r) => r.name).join(", ")} tree-shake well, so a bundle usually ` +
        "includes a fraction of the figure above. A large modular package can easily beat " +
        "a smaller monolithic one once unused code is dropped."
      );
    }
    out.push(DISCLAIMER);
    return text(out.join("\n"));
  }

  if (name === "audit_project") {
    const path = resolvePath(args.packageJsonPath);
    let pkg;
    try {
      pkg = await readPackageJson(path);
    } catch (err) {
      return fail(`Could not read ${path}: ${err.message}`);
    }
    const deps = Object.keys(pkg.dependencies || {});
    if (deps.length === 0) return text(`${pkg.name || path} has no production dependencies.`);

    const top = args.top ?? 15;
    const onDisk = await measureInstalled(dirname(path), deps);
    const out = [`${pkg.name || "project"} — ${deps.length} production dependencies`, ""];

    if (onDisk) {
      const rows = onDisk.packages
        .filter((p) => !p.missing)
        .sort((a, b) => b.size - a.size);
      const missing = onDisk.packages.filter((p) => p.missing).map((p) => p.name);
      out.push(`Measured from node_modules — exact sizes.`, "");
      out.push(`  node_modules total   ${bytes(onDisk.nodeModulesTotal)}`);
      out.push(`  direct deps subtotal ${bytes(rows.reduce((a, p) => a + p.size, 0))}`, "");
      out.push("  heaviest direct dependencies:");
      for (const p of rows.slice(0, top)) {
        const alt = ALTERNATIVES[p.name] ? "   <- lighter option exists" : "";
        out.push(`    ${bytes(p.size).padStart(9)}  ${p.name}@${p.version}${alt}`);
      }
      if (missing.length) out.push("", `  declared but not installed: ${missing.join(", ")}`);
      out.push("", "  Sizes include each package's own nested node_modules only where npm nested them.");
    } else {
      out.push("node_modules not found — estimated from the registry.", "");
      const rows = [];
      for (const d of deps.slice(0, 40)) {
        try {
          const r = await weigh(d, pkg.dependencies[d]);
          rows.push(r);
        } catch { /* skip unresolvable */ }
      }
      rows.sort((a, b) => b.totalUnpacked - a.totalUnpacked);
      for (const r of rows.slice(0, top)) {
        const alt = ALTERNATIVES[r.name] ? "   <- lighter option exists" : "";
        out.push(`    ${bytes(r.totalUnpacked).padStart(9)}  ${r.name}@${r.version}  (${r.packageCount} pkgs)${alt}`);
      }
      if (deps.length > 40) out.push("", `  Only the first 40 dependencies were weighed.`);
    }

    const flagged = deps.filter((d) => ALTERNATIVES[d]);
    if (flagged.length) {
      out.push("", `  Worth a look: ${flagged.join(", ")} — call find_lighter for the reasoning.`);
    }
    out.push("", DISCLAIMER);
    return text(out.join("\n"));
  }

  if (name === "find_lighter") {
    const r = findLighter(args.name);
    if (!r.known) return text(r.note);
    const out = [`${r.name} — ${r.why}`, "", "  consider:"];
    for (const s of r.swaps) out.push(`    - ${s}`);
    if (r.caveat) out.push("", `  caveat: ${r.caveat}`);
    out.push("", "  Weigh both before switching; the numbers depend on how you import it.");
    return text(out.join("\n"));
  }

  return fail(`Unknown tool: ${name}`);
}

const server = new Server(
  { name: "deadweight-mcp", version: VERSION },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    return await handle(name, args);
  } catch (err) {
    if (err instanceof NotFound) return fail(err.message);
    return fail(`${name} failed: ${err.message}`);
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
// stdout is the protocol channel; anything human-readable must go to stderr.
process.stderr.write(`deadweight-mcp ${VERSION} ready\n`);
