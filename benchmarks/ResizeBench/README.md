# ResizeBench

ResizeBench measures what it costs to resize the window: a person drags the edge of a browser window over a page, and
the page should follow without falling behind.

A real window is resized, not a frame inside a page. So a new size takes the whole way through the browser: the window,
the messages between processes, the resize event, media and container queries, style, layout, observers, and paint. A page
cannot resize its window, so a program outside the browser does it.

There are 31 workloads, and a run takes about 8 seconds in Ladybird. A faster engine finishes sooner.

## Running

```bash
./benchmarks/ResizeBench/resizebench.py --ladybird "$LADYBIRD/Build/release/bin/Ladybird.app/Contents/MacOS/ladybird"
```

It needs only Python. Ladybird is driven by the `ladybird-driver` beside it, Chrome by the DevTools protocol, and Firefox
by Marionette, so no driver has to be installed. The browsers are headless, unless `--show-window` is given.

| to | use |
| --- | --- |
| compare two builds | `--ladybird old=PATH --ladybird new=PATH --iterations 4` |
| compare engines | `--ladybird PATH --chrome --firefox` |
| work on a few pages | `--tests encyclopedia,dashboard`, and `--list` for the names |
| profile one page | `--tests encyclopedia --repeat 20`, and attach to the render process |
| also drag, as a person does | `--drag` |
| check the layouts | `--check` |
| keep the numbers | `--output DIR`, and `--from-json DIR` to print the tables again |
| check all pages faster | `--check --shard 1/3`, `2/3` and `3/3` at the same time, but do not use those times |
| drag a window by hand | `--serve 8000`, and open `http://127.0.0.1:8000/` |

Several browsers take turns, never at the same time. A run is short, so its times are noisy on a busy machine:
use more iterations there.

The runner of this repository runs it too, by default or by name:

```bash
./run.py --executable "$LADYBIRD/Build/release/bin/Ladybird.app/Contents/MacOS/ladybird" --benchmarks ResizeBench -o new.json
```

## What is measured

Every page takes the same steps in every engine: one that is not timed, then 5 widths between 1400 and 620 pixels, across
the usual breakpoints and back, and then one lower height. These are sizes of the viewport. The tool finds out how much larger the window has to be.

**Steps.** The next size is set once the page has shown the last one. Each step is timed in the page, from its resize event
to the first task after the rendering update, where a read forces any layout that is still pending. The frame after it
is added, for pages that finish their work there. The wait for the display is left out, so a step can take less than a
frame, and an improvement of a tenth of a millisecond can be seen.

**Drag.** With `--drag`, the edge then moves out and back in 0.4 seconds, as a hand moves it: where the edge is depends on the time and not
on the browser, so a slow browser skips sizes. This is what a person sees.

| number | meaning |
| --- | --- |
| `width` | Main thread milliseconds for one new width, the mean of the steps. **The main number.** |
| `worst` | The slowest of those steps, often one that crosses a breakpoint. |
| `height` | Main thread milliseconds for one new height. Most pages need almost no layout for it. |
| `drag` | Milliseconds between two sizes that the page showed during the drag. |
| `lag` | Milliseconds from when the window got a size until the page had it, during the drag. |
| `cpu` | CPU milliseconds of all processes of the browser for one width step, paint and other threads included. |

`width` does not see work that moved to another thread or process. That is right, as such work does not hold up the
page, but `cpu`, `drag` and `lag` show whether it became less or only moved.

`run.py` reports the `width` and `height` tests as the time of their steps. Its score is how many new widths the main
thread could take in a second, by the geometric mean of the workloads, so more is better.

## The check

A browser must not win by leaving out layout. With `--check`, after the steps, the page's geometry is compared with that of the same page
laid out from nothing: the whole page is taken out of the box tree and put back. A box that is off by more than 8 pixels
fails the workload, and a failed workload has no numbers. The check takes longer than the steps, so it is not a part of
every run: use it after a change to layout or style. Smaller differences are recorded as a `note` in the JSON.
Parts whose place depends on time or on the past, such as an animation, have the attribute `data-unchecked`.

## Workloads

Everything in the pages is made up. `workloads/lib/content.js` makes the text from a fixed seed, with the word lengths and
the many rare words of real text, and `tools/make-images.py` draws the pictures. Nothing is copied from a site.

| kind | workloads |
| --- | --- |
| reading | `encyclopedia` (a very long article about a city), `news-front`, `longread`, `documentation`, `discussion`, `legacy-floats`, `international`, `data-tables` |
| shops and feeds | `shop-listing`, `product-page`, `social-feed`, `video-grid`, `photo-wall` |
| applications | `mail-client`, `dashboard`, `chat`, `issue-tracker`, `code-review`, `spreadsheet`, `kanban`, `settings-form`, `component-app` |
| features | `landing-page` (viewport units, animations), `utility-classes` (media queries), `container-queries`, `deferred-sections` (`content-visibility`), `vector-graphics` |
| many of one thing | `many-frames`, `many-svgs`, `many-images`, `embedded-frames` |

Scripts answer the new size as they do on real sites: resize handlers that read layout between writes, `matchMedia`
listeners, `ResizeObserver`, `IntersectionObserver`, `requestAnimationFrame`, and a virtual DOM that renders again.

## Adding a workload

Add a page to `workloads/` and an entry to `workloads.json`. `lib/harness.js` has to be the first script of the page, so that
its resize listener runs first. Take text, numbers and random choices from `C` in `lib/content.js` and never from
`Math.random()` or the date. Then run it in all three engines, and look at it.

Do not change a workload that is there to make it faster or slower. Old numbers could not be compared any more.
