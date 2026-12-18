/* Weighing a package and everything it drags in. */

import { packument, manifest, tarballSize, NotFound } from "./registry.js";
import { maxSatisfying } from "./semver.js";

const MAX_PACKAGES = 600;   // guard against pathological trees
const MAX_DEPTH = 12;

export const bytes = (n) =>
  n == null ? "unknown"
  : n < 1024 ? `${n} B`
  : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB`
  : `${(n / 1024 / 1024).toFixed(2)} MB`;

/* Signals that a bundler can drop unused parts of this package. None of them
 * is a guarantee, which is why they are reported as signals, not a verdict. */
function treeShaking(m) {
  const signals = [];
  if (m.sideEffects === false) signals.push("sideEffects: false");
  else if (Array.isArray(m.sideEffects)) signals.push("sideEffects: [list]");
  if (m.module) signals.push("module entry");
  if (m.type === "module") signals.push("type: module");
  if (m.exports && typeof m.exports === "object") {
    const flat = JSON.stringify(m.exports);
    if (flat.includes('"import"')) signals.push("exports.import");
  }
  let verdict;
  if (m.sideEffects === false && (m.module || m.type === "module")) verdict = "likely";
  else if (signals.length > 0) verdict = "partial";
  else verdict = "unlikely (CommonJS, no side-effect declaration)";
  return { verdict, signals };
}

/* Types can be declared the old way or through an exports condition. */
function hasTypes(m) {
  if (m.types || m.typings) return true;
  if (m.exports && JSON.stringify(m.exports).includes('"types"')) return true;
  return false;
}

async function resolve(name, range) {
  const doc = await packument(name);
  const tagged = doc["dist-tags"]?.[range];
  if (tagged) return { version: tagged, approximate: false };
  const versions = Object.keys(doc.versions || {});
  if (versions.length === 0) throw new NotFound(`No published versions for ${name}`);
  const picked = maxSatisfying(versions, range || "*");
  if (!picked.version) {
    const latest = doc["dist-tags"]?.latest ?? versions[versions.length - 1];
    return { version: latest, approximate: true };
  }
  return picked;
}

/**
 * Walk the production dependency graph, counting each unique name@version once
 * — the same deduplication a flat node_modules achieves. Dev and peer
 * dependencies are excluded: they are not installed by consumers.
 */
export async function weigh(name, range = "latest", { includeTree = false } = {}) {
  const root = await resolve(name, range);
  const seen = new Map();          // "name@version" -> { name, version, size }
  const unresolved = [];
  let approximate = root.approximate;
  let truncated = false;

  async function visit(pkgName, pkgRange, depth) {
    if (seen.size >= MAX_PACKAGES) { truncated = true; return null; }
    if (depth > MAX_DEPTH) { truncated = true; return null; }

    let picked;
    try {
      picked = await resolve(pkgName, pkgRange);
    } catch (err) {
      unresolved.push(`${pkgName}@${pkgRange} (${err instanceof NotFound ? "not found" : err.message})`);
      return null;
    }
    if (picked.approximate) approximate = true;

    const key = `${pkgName}@${picked.version}`;
    if (seen.has(key)) return seen.get(key);

    const entry = { name: pkgName, version: picked.version, size: null, deps: [] };
    seen.set(key, entry);   // set before recursing, so cycles terminate

    let m;
    try {
      m = await manifest(pkgName, picked.version);
    } catch (err) {
      unresolved.push(`${key} (${err.message})`);
      return entry;
    }

    entry.size = m.dist?.unpackedSize ?? null;
    entry.manifest = m;

    const deps = m.dependencies || {};
    for (const [dn, dr] of Object.entries(deps)) {
      const child = await visit(dn, dr, depth + 1);
      if (child) entry.deps.push(`${child.name}@${child.version}`);
    }
    return entry;
  }

  const rootEntry = await visit(name, root.version, 0);
  if (!rootEntry) throw new NotFound(`Could not resolve ${name}@${range}`);

  const all = [...seen.values()];
  const withSize = all.filter((p) => p.size != null);
  const totalUnpacked = withSize.reduce((a, p) => a + p.size, 0);
  const missingSizes = all.length - withSize.length;

  const m = rootEntry.manifest || {};
  const download = m.dist?.tarball ? await tarballSize(m.dist.tarball) : null;
  const heaviest = all
    .filter((p) => p.size != null && `${p.name}@${p.version}` !== `${rootEntry.name}@${rootEntry.version}`)
    .sort((a, b) => b.size - a.size)
    .slice(0, 8)
    .map((p) => ({ name: p.name, version: p.version, size: p.size }));

  return {
    name: rootEntry.name,
    version: rootEntry.version,
    license: m.license ?? "unknown",
    deprecated: m.deprecated ?? null,
    hasTypes: hasTypes(m),
    ownUnpacked: rootEntry.size,
    ownDownload: download,
    fileCount: m.dist?.fileCount ?? null,
    totalUnpacked,
    packageCount: all.length,
    directDependencies: Object.keys(m.dependencies || {}).length,
    treeShaking: treeShaking(m),
    heaviest,
    missingSizes,
    unresolved,
    approximate,
    truncated,
    tree: includeTree ? all.map((p) => ({ name: p.name, version: p.version, size: p.size })) : undefined
  };
}

/* Everything measured here is INSTALL weight — what lands in node_modules.
 * It is not bundle weight. This disclaimer rides along with every report
 * because conflating the two is the easiest way to mislead someone. */
export const DISCLAIMER =
  "Install weight (what lands in node_modules), not bundle weight. A bundler " +
  "with tree-shaking may ship far less, and server-only dependencies ship nothing.";
