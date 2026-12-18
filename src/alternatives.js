/* Known swaps for packages that are commonly reached for out of habit.
 *
 * Kept deliberately short and conservative. Every entry is a package widely
 * agreed to be heavier than it needs to be for its most common use, paired
 * with a genuine replacement. A suggestion is a prompt to think, not an
 * instruction: the heavy option is sometimes the right one, and the `caveat`
 * says when. */

export const ALTERNATIVES = {
  moment: {
    why: "Large, mutable, and ships every locale. In maintenance mode by its own maintainers.",
    swaps: ["dayjs — near-identical API", "date-fns — modular, tree-shakeable", "Intl.DateTimeFormat — built in"],
    caveat: "Rewriting a large codebase's date handling is rarely worth it on size alone."
  },
  lodash: {
    why: "A default import pulls the whole library; most projects use a handful of functions.",
    swaps: ["lodash-es with named imports", "single-purpose just-* packages", "native array and object methods"],
    caveat: "lodash.get and deep-clone helpers still have no concise native equivalent."
  },
  underscore: { why: "Largely superseded by native methods.", swaps: ["native array and object methods", "lodash-es if you need the helpers"] },
  axios: {
    why: "A wrapper over functionality the platform now provides.",
    swaps: ["fetch — built into Node 18+ and every browser", "ofetch — small, adds the ergonomics"],
    caveat: "Interceptors, upload progress and automatic retries are real features fetch lacks."
  },
  "node-fetch": { why: "Node has had fetch built in since 18.", swaps: ["global fetch", "undici if you need the lower-level client"] },
  request: { why: "Deprecated since 2020 and unmaintained.", swaps: ["fetch", "undici", "got"] },
  uuid: { why: "A whole package for something the runtime provides.", swaps: ["crypto.randomUUID() — Node 14.17+ and all modern browsers"], caveat: "Only replaces v4. Other versions still need the package." },
  jquery: { why: "Its headline features are now native.", swaps: ["querySelector / classList / fetch", "a framework, if you are reaching for jQuery to manage state"] },
  chalk: { why: "Fine, but there is a much smaller option with the same API.", swaps: ["picocolors — a fraction of the size", "util.styleText — built into Node 20+"] },
  classnames: { why: "A smaller package does the same job.", swaps: ["clsx — same API, smaller"] },
  "react-icons": { why: "Easy to import an entire icon set for one icon.", swaps: ["lucide-react", "per-icon imports from the set you need", "inline SVG"], caveat: "Tree-shaking usually saves you, but only with a bundler configured for it." },
  "core-js": { why: "Polyfills for environments you may no longer support.", swaps: ["raise your browserslist target", "polyfill only what you use"], caveat: "Still necessary for genuinely old browsers." }
};

export function findLighter(name) {
  const hit = ALTERNATIVES[name];
  if (hit) return { name, known: true, ...hit };
  return {
    name,
    known: false,
    why: null,
    swaps: [],
    note:
      `No curated alternative for ${name}. Weigh it and judge on the numbers: ` +
      `is it heavy relative to what it does, does it tree-shake, and does it pull ` +
      `in dependencies you would not have chosen yourself?`
  };
}
