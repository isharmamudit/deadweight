/* npm registry client.
 *
 * Only the public registry is used — no third-party size service — so the
 * numbers come from the same metadata npm itself installs from, and the server
 * keeps working if some SaaS goes away. Responses are cached in memory and on
 * disk, because walking a dependency tree asks for the same packages
 * repeatedly. */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const REGISTRY = process.env.DEADWEIGHT_REGISTRY || "https://registry.npmjs.org";
const CACHE_DIR = join(tmpdir(), "deadweight-mcp-cache");
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // six hours
const memory = new Map();

/* Abbreviated metadata: a fraction of the bytes of a full packument, and it
 * carries everything needed here. */
const ACCEPT = "application/vnd.npm.install-v1+json";

function cachePath(key) {
  return join(CACHE_DIR, createHash("sha256").update(key).digest("hex") + ".json");
}

async function fromDisk(key) {
  try {
    const raw = await readFile(cachePath(key), "utf8");
    const { at, body } = JSON.parse(raw);
    if (Date.now() - at > CACHE_TTL_MS) return null;
    return body;
  } catch {
    return null;
  }
}

async function toDisk(key, body) {
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(cachePath(key), JSON.stringify({ at: Date.now(), body }));
  } catch {
    /* cache is an optimisation; never fail the request over it */
  }
}

export class NotFound extends Error {}

async function get(path, { accept = ACCEPT } = {}) {
  if (memory.has(path)) return memory.get(path);
  const cached = await fromDisk(path);
  if (cached) {
    memory.set(path, cached);
    return cached;
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  let res;
  try {
    res = await fetch(`${REGISTRY}${path}`, {
      headers: { accept, "user-agent": "deadweight-mcp" },
      signal: ac.signal
    });
  } catch (err) {
    clearTimeout(timer);
    throw new Error(
      ac.signal.aborted ? "Registry request timed out." : `Registry unreachable: ${err.message}`
    );
  }
  clearTimeout(timer);

  if (res.status === 404) throw new NotFound(`Package not found: ${decodeURIComponent(path.slice(1))}`);
  if (!res.ok) throw new Error(`Registry returned ${res.status} for ${path}`);

  const body = await res.json();
  memory.set(path, body);
  await toDisk(path, body);
  return body;
}

const encode = (name) => name.replace("/", "%2f");

/** All published versions plus dist-tags. */
export async function packument(name) {
  return get(`/${encode(name)}`);
}

/** Compressed download size, which the registry does not put in metadata.
 *  The CDN answers HEAD without a content-length, so ask for a single byte
 *  and read the total out of the content-range header. */
export async function tarballSize(url) {
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    const res = await fetch(url, { headers: { range: "bytes=0-0" }, signal: ac.signal });
    clearTimeout(timer);
    const range = res.headers.get("content-range");   // "bytes 0-0/16463"
    const total = range && /\/(\d+)\s*$/.exec(range);
    if (total) return Number(total[1]);
    const len = res.headers.get("content-length");
    return len && res.status === 200 ? Number(len) : null;
  } catch {
    return null;
  }
}

/** One version's manifest: dependencies, dist sizes, module fields. */
export async function manifest(name, version) {
  return get(`/${encode(name)}/${version}`, { accept: "application/json" });
}
