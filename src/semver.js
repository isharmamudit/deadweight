/* A deliberately small semver subset.
 *
 * This resolves dependency ranges well enough to walk a dependency tree
 * (caret, tilde, comparators, x-ranges, unions). It is NOT a full semver
 * implementation — no build metadata ordering, no hyphen ranges. Anything it
 * cannot parse is reported honestly rather than guessed at, so the caller can
 * mark the result approximate instead of quietly producing a wrong number.
 */

export function parse(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(v).trim());
  if (!m) return null;
  return {
    major: +m[1],
    minor: +m[2],
    patch: +m[3],
    pre: m[4] ? m[4].split(".") : null
  };
}

/* "4" -> "4.0.0", "1.2" -> "1.2.0". Comparators are routinely written with
 * partial versions, and parse() deliberately requires all three parts. */
export function coerce(v) {
  const t = String(v).trim().replace(/^v/, "");
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z.-]+)?$/.exec(t);
  if (!m) return t;
  return `${m[1]}.${m[2] ?? 0}.${m[3] ?? 0}${m[4] ?? ""}`;
}

export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  for (const k of ["major", "minor", "patch"]) {
    if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  }
  // A prerelease sorts below its own release: 1.0.0-rc < 1.0.0
  if (x.pre && !y.pre) return -1;
  if (!x.pre && y.pre) return 1;
  if (!x.pre && !y.pre) return 0;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const a1 = x.pre[i];
    const b1 = y.pre[i];
    if (a1 === undefined) return -1;
    if (b1 === undefined) return 1;
    const na = /^\d+$/.test(a1);
    const nb = /^\d+$/.test(b1);
    if (na && nb) {
      if (+a1 !== +b1) return +a1 < +b1 ? -1 : 1;
    } else if (a1 !== b1) {
      return a1 < b1 ? -1 : 1;
    }
  }
  return 0;
}

function upperBoundForCaret(p) {
  // ^1.2.3 -> <2.0.0 ; ^0.2.3 -> <0.3.0 ; ^0.0.3 -> <0.0.4
  if (p.major > 0) return { major: p.major + 1, minor: 0, patch: 0 };
  if (p.minor > 0) return { major: 0, minor: p.minor + 1, patch: 0 };
  return { major: 0, minor: 0, patch: p.patch + 1 };
}

function lt(v, bound) {
  const p = parse(v);
  if (!p) return false;
  if (p.major !== bound.major) return p.major < bound.major;
  if (p.minor !== bound.minor) return p.minor < bound.minor;
  return p.patch < bound.patch;
}

/* One comparator, e.g. "^1.2.3", ">=4", "2.x", "1.2.3". */
function satisfiesOne(version, raw) {
  const r = raw.trim();
  if (r === "" || r === "*" || r === "x" || r === "latest") return true;

  // Ignore prereleases unless the range itself asks for one.
  const vp = parse(version);
  if (!vp) return false;
  if (vp.pre && !/-/.test(r)) return false;

  let m;
  if ((m = /^\^\s*(.+)$/.exec(r))) {
    const p = parse(m[1]);
    if (!p) return false;
    return compare(version, `${p.major}.${p.minor}.${p.patch}`) >= 0 &&
           lt(version, upperBoundForCaret(p));
  }
  if ((m = /^~\s*(.+)$/.exec(r))) {
    const p = parse(m[1]);
    if (!p) return false;
    return compare(version, `${p.major}.${p.minor}.${p.patch}`) >= 0 &&
           lt(version, { major: p.major, minor: p.minor + 1, patch: 0 });
  }
  if ((m = /^(>=|<=|>|<|=)\s*(.+)$/.exec(r))) {
    const target = coerce(m[2]);
    if (!parse(target)) return null;
    const c = compare(version, target);
    switch (m[1]) {
      case ">=": return c >= 0;
      case "<=": return c <= 0;
      case ">":  return c > 0;
      case "<":  return c < 0;
      default:   return c === 0;
    }
  }
  // x-ranges: 1.x, 1.2.x, 1, 1.2
  if ((m = /^(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(r))) {
    const [, maj, min, pat] = m;
    if (vp.major !== +maj) return false;
    if (min === undefined || min === "x" || min === "X" || min === "*") return true;
    if (vp.minor !== +min) return false;
    if (pat === undefined || pat === "x" || pat === "X" || pat === "*") return true;
    return vp.patch === +pat;
  }
  if (parse(r)) return compare(version, r) === 0;
  return null; // unparseable — the caller decides what to do
}

export function satisfies(version, range) {
  const unions = String(range).split("||");
  let sawUnknown = false;
  for (const union of unions) {
    const parts = union.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return true;
    let all = true;
    for (const part of parts) {
      const got = satisfiesOne(version, part);
      if (got === null) { sawUnknown = true; all = false; break; }
      if (!got) { all = false; break; }
    }
    if (all) return true;
  }
  return sawUnknown ? null : false;
}

/* The highest published version satisfying a range, which is what a fresh
 * install resolves to. A lockfile may hold something older — see README. */
export function maxSatisfying(versions, range) {
  let best = null;
  let unknown = false;
  for (const v of versions) {
    const ok = satisfies(v, range);
    if (ok === null) { unknown = true; continue; }
    if (ok && (best === null || compare(v, best) > 0)) best = v;
  }
  if (best) return { version: best, approximate: false };
  if (unknown) {
    // Unparseable range: fall back to the newest stable release and say so.
    const stable = versions.filter((v) => !parse(v)?.pre);
    const newest = stable.sort(compare).pop() ?? null;
    return { version: newest, approximate: true };
  }
  return { version: null, approximate: false };
}
