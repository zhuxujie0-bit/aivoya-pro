# Owner's parallel Lieying implementation — set aside, not deleted

These four files are Owner's own Discover+Enrich implementation. They still compile
against Owner's contracts and they are unchanged. They are here, outside `src/`, so
that `tsc` stops trying to build two incompatible versions of the same Agent at once.

## Why they could not stay

The merge brought in two complete Lieying implementations:

| | Owner's | Ours |
|---|---|---|
| Core | `lieying-discover-enrich-core.ts` (404 lines) | `lieying-discovery-core.ts` + `lieying-enrich-core.ts` (1435 lines) |
| Portable module | `createLieyingDiscoverEnrichPortableModule` | `createLieyingPortableModule` |
| Contracts module | `contracts/src/lieying-discover-enrich.ts` | `lieying-discover-runtime.ts` + `lieying-enrich-runtime.ts` |

Their contract export sets overlap by 18 names while neither contains the other
(28 names are Owner's alone, 32 are ours alone). A barrel cannot export two different
shapes under one name, so whichever side the barrel serves, the other side's consumers
stop compiling. Exporting both is TS2308; exporting Owner's produced 11 errors in our
consumers; exporting ours produced 21 in his.

## Why ours is the side that stayed

`scripts/run-agent-file.mjs` — the only place any Agent module is actually composed —
imports `createLieyingPortableModule`. Nothing in the repository imports
`createLieyingDiscoverEnrichPortableModule`. Ours is also the version that carries the
identity-verification fixes measured this week; his predates them.

## What Owner should do with this

Either delete this directory, or port the two files onto the contracts exported by
`lieying-discover-runtime.ts` / `lieying-enrich-runtime.ts` and drop ours instead.
This is a real decision about which Lieying the product keeps, and it is his to make —
setting the files aside is not that decision, it only stops the build from being
blocked while he makes it.
