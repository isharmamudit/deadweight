/* Measuring what is actually on disk.
 *
 * Registry figures are a forecast: they resolve ranges to the newest matching
 * version, which is not necessarily what a lockfile pinned. When node_modules
 * is present, measure it instead — those numbers are exact. */

import { readdir, stat, readFile } from "node:fs/promises";
import { join } from "node:path";

async function dirSize(dir, budget = { files: 0 }) {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (budget.files > 200000) return total;   // pathological tree guard
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules") continue; // counted separately as its own package
      total += await dirSize(p, budget);
    } else if (e.isFile()) {
      budget.files++;
      try {
        total += (await stat(p)).size;
      } catch { /* vanished mid-walk */ }
    }
  }
  return total;
}

/** Exact on-disk size of each production dependency, if node_modules exists. */
export async function measureInstalled(projectDir, depNames) {
  const nm = join(projectDir, "node_modules");
  try {
    await stat(nm);
  } catch {
    return null;   // not installed — caller falls back to the registry
  }

  const results = [];
  for (const name of depNames) {
    const dir = join(nm, ...name.split("/"));
    let version = null;
    try {
      version = JSON.parse(await readFile(join(dir, "package.json"), "utf8")).version;
    } catch {
      results.push({ name, version: null, size: null, missing: true });
      continue;
    }
    results.push({ name, version, size: await dirSize(dir), missing: false });
  }

  const nested = await dirSize(nm, { files: 0 });
  return { packages: results, nodeModulesTotal: nested };
}

export async function readPackageJson(path) {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw);
}
