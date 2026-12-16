# Performance

All numbers below were measured in this repository. Nothing is extrapolated to
unmeasured hardware or browsers.

## Benchmark methodology

Script: `scripts/benchmark.mjs` (`vp run benchmark`).

- Runtime: Node.js v26.15.0 on Linux 7.3.8-1-cachyos, AMD Ryzen 5 5600 6-Core
  Processor, 31 GiB RAM.
- Engine: `@embedpdf/engine` 3.6.0 WebAssembly runtime (the same PDFium WASM
  build the browser uses), driven through the application adapter.
- Each measured operation runs once to warm up, then 3, 5 or 7 measured runs;
  the reported number is the median. Timings include the work returned by the
  awaited engine promise (for renders, encoding the image and reading its blob;
  for exports, serializing the bytes).
- Fixtures are synthetic and generated locally (see
  [testing.md](testing.md)); the large fixture has 150 pages.
- Redaction is a single end-to-end run (mark all `CLASSIFIED` matches, apply,
  rewrite, reopen) rather than a median.

### Measured results (latest recorded run)

| Operation                                                 | Median / time | Runs |
| --------------------------------------------------------- | ------------- | ---- |
| Open + render first page (simple, 1 page, 900 px PNG)     | 11.3 ms       | 5    |
| Open + render first page (multipage, 6 pages, 900 px PNG) | 11.0 ms       | 5    |
| Open + render first page (large, 150 pages, 900 px PNG)   | 15.3 ms       | 3    |
| Render subsequent page at 900 px (multipage)              | 6.8 ms        | 7    |
| Search across 6 pages (multipage: `invoice reference`)    | 1.9 ms        | 7    |
| Search across 150 pages (large: `Page 120`)               | 2.9 ms        | 3    |
| Render page 120 of the 150-page document at 900 px        | 6.1 ms        | 3    |
| Incremental export (multipage, 6 pages)                   | 0.1 ms        | 5    |
| Full rewrite export (multipage, 6 pages)                  | 0.2 ms        | 5    |
| Incremental export (large, 150 pages)                     | 0.2 ms        | 3    |
| Create + delete a highlight annotation (simple)           | 2.4 ms        | 7    |
| Redaction apply + rewrite + reopen (adversarial, 2 pages) | 11 ms total   | 1    |
| Process RSS at end of benchmark process                   | 315 MiB       | —    |

Interpretation and limits:

- These are Node/WASM timings, not browser wall-clock timings. They tell us the
  PDF engine operations are sub-15 ms on this machine for these fixtures and that
  opening/rendering page 1 does not scale with total page count in any large way
  at 150 pages. They are **not** a claim about a mid-range mobile device.
- Search across 150 pages returned matches after cursor pagination was added to
  the adapter (the engine's search service returns bounded slices with
  `nextCursor`). The 150-page integration test verifies matches are collected
  across every page (including page 150).
- Benchmark RSS is the Node process RSS after opening several documents in one
  process, not a browser heap profile. No browser memory profiler measurements
  were collected.

## Shipped asset sizes

Measured from the production build (`vp build`; `dist/` is 12 MiB total
including lazily emitted font chunks):

| Asset                                          | Raw bytes | Gzip -9 bytes |
| ---------------------------------------------- | --------- | ------------- |
| Main application JS (`dist/assets/index-*.js`) | 480,405   | 135,229       |
| Application CSS (`dist/assets/index-*.css`)    | 23,810    | 5,379         |
| `embedpdf-*.wasm`                              | 7,924,542 | 3,209,439     |
| PDF engine worker JS (`embedpdf-worker-*.js`)  | 921,780   | 255,837       |

The build emits additional lazy chunks for generated font programs, workers and
transport code. Vite reports a chunk-size warning for the engine's large
worker/inline-transport chunks; the chunks are emitted by the engine package and
loaded from the same origin, not from a CDN. No byte of PDF content is fetched
from the network.

## Optimization decisions implemented

- **Worker/WASM engine:** PDF parsing, rendering, redaction and serialization run
  in the engine's Web Worker, keeping the UI thread responsive during heavy
  operations. No `SharedArrayBuffer` or cross-origin isolation is required.
- **Page virtualization:** only pages intersecting the viewport, plus two pages
  of overscan, are mounted and rendered (`src/features/viewer/page-layout.ts`).
  A 150-page document does not create 150 canvases at once.
- **Render cancellation:** each page render is an abortable engine promise and
  is aborted when the page leaves the viewport or its inputs change.
- **Device-pixel-ratio cap:** rendering caps DPR at 2 so high-density screens do
  not multiply memory/CPU without visible benefit.
- **Search cursor pagination:** adapter search drains all engine cursor batches
  so document-wide search is complete on large documents while each engine call
  stays bounded.
- **On-demand PDFium assets:** the WASM binary and worker are loaded as separate
  assets by the bundler; no PDF engine is loaded from a CDN and no assets are
  copied by hand.
- **No custom Rust/WASM:** the engine already runs PDFium in WASM. There was no
  measured TypeScript operation with a demonstrated Rust/WASM speedup worth a new
  toolchain and artifact, so none was introduced.

## Not measured / future profiling

- Real mobile-class device timings, memory and thermal behaviour.
- Browser main-thread frame timings while scrolling a large real-world PDF.
- First-load time over real networks / cold caches.
- Redaction time for very large or image-heavy PDFs.
