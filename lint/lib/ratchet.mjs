// The baseline ratchet: existing violations are allowed as a count per check per
// file; counts may go down, never up. Pure: no I/O. Tests: lint/tests/ratchet.test.mjs
//
// baseline, counts:  { [check]: { [file]: count } }
// scope:             files examined in this run; only these are compared
// renames:           { [newPath]: oldPath } so a renamed file keeps its allowance
// allowGrowth:       owner-only (L7_BASELINE_GROW=1): raise the baseline instead of failing
//
// Returns { failures, lowered, grown, orphans, baseline } where baseline is the
// updated baseline with sorted keys and no zero entries.
export function applyRatchet({ baseline, counts, scope, knownChecks, renames = {}, allowGrowth = false }) {
  const next = structuredClone(baseline);
  const failures = [];
  const lowered = [];
  const grown = [];
  const orphans = Object.keys(baseline).filter((check) => !knownChecks.includes(check));

  for (const check of knownChecks) {
    const entries = (next[check] ??= {});
    for (const file of scope) {
      const old = renames[file];
      let allowed = entries[file] ?? 0;
      if (old !== undefined && entries[old] !== undefined) {
        allowed += entries[old];
        delete entries[old];
      }
      const count = counts[check]?.[file] ?? 0;
      if (count > allowed) {
        if (allowGrowth) {
          grown.push({ check, file, from: allowed, to: count });
          entries[file] = count;
        } else {
          failures.push({ check, file, count, allowed });
          if (allowed) entries[file] = allowed;
        }
      } else {
        if (count < allowed) lowered.push({ check, file, from: allowed, to: count });
        if (count) entries[file] = count;
        else delete entries[file];
      }
    }
  }

  return { failures, lowered, grown, orphans, baseline: normalize(next) };
}

/** Sorted keys, no zero counts, no empty checks: stable JSON for clean diffs. */
export function normalize(baseline) {
  const out = {};
  for (const check of Object.keys(baseline).sort()) {
    const files = {};
    for (const file of Object.keys(baseline[check]).sort()) {
      if (baseline[check][file] > 0) files[file] = baseline[check][file];
    }
    if (Object.keys(files).length) out[check] = files;
  }
  return out;
}
