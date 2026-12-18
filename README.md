<h1 align="center">deadweight</h1>

<p align="center">
  <b>An MCP server that tells an agent what a dependency actually costs —<br />
  before it recommends it.</b>
</p>

<p align="center">
  <img alt="MCP server" src="https://img.shields.io/badge/MCP-server-1f6feb" />
  <img alt="Node 18+" src="https://img.shields.io/badge/node-%E2%89%A518-5fa04e" />
  <img alt="Dependencies" src="https://img.shields.io/badge/dependencies-1-informational" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue" />
  <img alt="Day 3 of 365" src="https://img.shields.io/badge/365%20challenge-day%203-6f42c1" />
</p>

---

## The problem

> **Agent:** I'll use `moment` for the date formatting.

It has no idea that's 4.29 MB unpacked, that it ships every locale, or that its
own maintainers put it in maintenance mode years ago. Not because the model is
careless — because nothing in the loop can weigh a package. The agent is
choosing dependencies blind, and the cost lands on you at install time.

This gives it a scale.

## What it reports

```
$ weigh_package {"name":"moment"}

moment@2.31.0

  download        744.6 KB  (compressed tarball)
  unpacked        4.29 MB  across 545 files
  with deps       4.29 MB  across 1 package
  direct deps     0
  tree-shaking    unlikely (CommonJS, no side-effect declaration)
  licence         MIT
  bundled types   yes

  Install weight (what lands in node_modules), not bundle weight. A bundler
  with tree-shaking may ship far less, and server-only dependencies ship
  nothing.

  lighter options exist — Large, mutable, and ships every locale. In
  maintenance mode by its own maintainers.
    - dayjs — near-identical API
    - date-fns — modular, tree-shakeable
    - Intl.DateTimeFormat — built in
    caveat: Rewriting a large codebase's date handling is rarely worth it on
    size alone.
```

That output is copied from a real run, not written by hand.

## The number that matters

Most size tools weigh one package. The interesting figure is the
**transitive** one — what a package drags in behind it:

```
  with deps       4.29 MB  across 1 package
```

A 12 KB utility that pulls 47 packages totalling 3 MB is a worse deal than a
200 KB library with none, and nothing in `npm install` tells you that until it
has already happened.

## Tools

| Tool | What it does |
| --- | --- |
| `weigh_package` | One package: own size, transitive size, package count, tree-shaking signals, licence, deprecation |
| `compare_packages` | Several candidates side by side |
| `audit_project` | Every production dependency of a `package.json` — exact sizes from `node_modules` when present |
| `find_lighter` | Known lighter replacements, with the reason *and* the caveat |

## Honesty about the numbers

Size tooling is easy to make misleading, so this is explicit about what it is
measuring and where it is guessing.

**It measures install weight, not bundle weight.** What lands in
`node_modules`, not what reaches a browser. Every report says so. The two
differ enormously for anything tree-shakeable, and conflating them is the most
common way size tools mislead.

**`compare_packages` does not rank by bundle impact, and says so.** Sorting
three date libraries by install weight puts `date-fns` last at 10.4 MB — yet
it tree-shakes well and in a real bundle usually beats both of the others. The
tool flags this rather than letting the ordering imply a recommendation it
cannot support:

```
Sorted by install weight — which is NOT a ranking of bundle impact.
date-fns tree-shakes well, so a bundle usually includes a fraction of the
figure above. A large modular package can easily beat a smaller monolithic
one once unused code is dropped.
```

**Forecast versus measurement.** Weighing a package resolves ranges to the
newest matching version, which is what a *fresh* install gets — your lockfile
may hold something older. When `audit_project` finds `node_modules`, it
measures the real directories instead and says which mode it used.

**Tree-shaking is reported as signals, not a verdict.** `sideEffects: false`,
an ESM entry and `exports` conditions are evidence, not a guarantee; the real
answer depends on your bundler and how you import.

**The semver subset is partial.** Caret, tilde, comparators, x-ranges and
unions are handled. Anything unparseable falls back to the newest stable
release and the report is marked approximate rather than quietly wrong.

**Data comes from the public npm registry only** — no third-party size
service, so the figures come from the same metadata npm installs from, and
nothing breaks when someone else's API goes away. Responses are cached for six
hours.

## Install

Claude Code:

```bash
claude mcp add deadweight -- npx -y deadweight-mcp
```

Or in any MCP client's config:

```json
{
  "mcpServers": {
    "deadweight": {
      "command": "npx",
      "args": ["-y", "deadweight-mcp"]
    }
  }
}
```

From a clone:

```bash
git clone https://github.com/isharmamudit/deadweight.git
cd deadweight && npm install && npm start
```

Needs Node 18 or newer, for built-in `fetch`.

## Use it

Once connected, it tends to get called on its own when a dependency comes up.
Otherwise ask directly:

```
Weigh date-fns before we add it.
```
```
Compare zod, yup and valibot.
```
```
Audit the dependencies in ./package.json and tell me what's heaviest.
```

## Tests

```bash
npm test
```

Drives the server over stdio with the real MCP client rather than calling the
handlers directly, so the protocol surface is what gets exercised: tool
listing, schemas, a network-free tool, error handling for unknown tools and
missing packages, and the three registry-backed tools. CI runs it on Node 18,
20 and 22 with `DEADWEIGHT_OFFLINE=1`, since the registry is not ours to depend
on in a test run.

## Layout

```
deadweight/
├── src/
│   ├── index.js         # MCP wiring and output formatting
│   ├── weigh.js         # dependency-graph walk, tree-shaking signals
│   ├── registry.js      # npm registry client, caching
│   ├── semver.js        # the range subset needed to resolve a tree
│   ├── installed.js     # exact sizes from node_modules
│   └── alternatives.js  # curated swaps, each with its caveat
└── test/smoke.mjs
```

One runtime dependency: the MCP SDK. Everything else is Node built-ins —
which felt like the right call for a tool whose whole subject is dependency
weight.

## About

Day **3** of a 365-day build streak.
Day 1 was [Quintle](https://github.com/isharmamudit/quintle), a word game.
Day 2 was [unhappy-path](https://github.com/isharmamudit/unhappy-path), an agent
skill for the UI states nobody writes.

## License

[MIT](LICENSE)
