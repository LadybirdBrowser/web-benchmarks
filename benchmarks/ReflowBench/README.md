# ReflowBench

ReflowBench measures what a geometry read costs while layout is pending: script writes to the DOM
or to a style, and then reads `offsetWidth`, `getBoundingClientRect()` or another value that only
layout can answer. This is the forced reflow, and application code does it all the time.

The suite has about 230 scenarios, and one iteration takes about 12 seconds.

## What one scenario is

Each scenario puts a small fixture in the middle of a page of about 1500 elements, and has three
functions:

- `dirty(r, i)` makes one write, which leaves layout pending.
- `read(r)` makes one geometry read of the target, and answers a number.
- `settle(r)` reads the boxes the write changed (optional).

Two loops are timed for each scenario:

| loop | one round | what it shows |
| --- | --- | --- |
| read | `dirty(); read()` | What script waits for at the read. |
| flush | `dirty(); read(); flush()` | The same, and then every pending layout is forced. |

An engine can answer a read without the pending layout only where the write cannot move the target.
The read loop rewards that. The flush loop holds the engine to the full cost of the layout, so it
measures how small the layout for one change is. Both numbers matter: a fast read loop with a slow
flush loop means that the engine only moved the cost to the next frame.

Each scenario is checked before it is timed. A read with layout pending has to answer what the same
read answers after the layout is forced. A stale answer fails the scenario, and a failed scenario has
no time. Each scenario also says whether its write moves the answer (`moves`) or not (`holds`), and
the check fails where the engine disagrees.

## Categories

- `independent`: the write cannot move what the read answers. Examples: a tooltip that moves over a
  chart canvas, text that changes after the target, text that changes inside a box with a fixed size,
  paint-only style changes.
- `island`: the write is in another part of the page than the box that is read, and the box takes
  its size from its contents, from flex, grid or table layout, or from insets. Examples: a flex item
  read while a paragraph far away changes, a menu in an absolutely positioned box, a dialog over a
  page that changes, a dashboard of cards.
- `scrolled`: the same as `island`, with the viewport scrolled. A layout brings the scroll offset of
  the viewport back into range where the page got shorter, so a read of a place in the viewport holds
  only where the page stays long enough. Examples: text that changes below the fold, an item of a
  fixed header.
- `dependent`: the write moves the answer, so the read needs a layout. Examples: an earlier box that
  grows, shrink-to-fit widths, flex, grid and table sizing, a percentage height chain.
- `storm`: loops that interleave many writes and reads in one task, such as a layout thrash over
  rows, a dashboard of chart widgets, a virtual list, equal-height columns, a FLIP reorder, popup
  positioning, text fitting, masonry and a chat log.
- `large`: one write and one read on a page of about 15000 elements, or in a list, a flex container
  or a table with thousands of items. This shows whether the layout for one change stays small.
- `write`: writes that are not an inline style or a text: a class on the body, a rule added to a
  style sheet, a custom property or a font size on the root element, `hidden`, `<details open>`.
- `clean`: nothing is pending, or the write changes nothing.
- `trigger-later` and `trigger-earlier`: one fixture read through every API that asks for layout
  (`offset*`, `client*`, `scroll*`, client rects, ranges, `getComputedStyle`, `innerText`,
  `elementFromPoint`, `focus()`, SVG geometry, window and document scroll values). The write is after
  the target in the first category and before it in the second.

## Running

With the runner of this repository, as for the other suites:

```bash
./run.py --executable "$LADYBIRD/Build/release/bin/Ladybird" --benchmarks ReflowBench -o lb.json
```

Each loop runs a fixed number of rounds, the same in every engine and on every machine. `rounds.js`
holds them for each scenario: between 5 for the slowest and 20000 for the fastest, chosen once so that
each loop took about 4 milliseconds in Ladybird at the time. A test reports the time of its rounds,
which the runner prints in seconds. So a faster engine gets smaller numbers and also finishes the
suite sooner. The read loop is the test `<id>`, and the flush loop is the test `<id>+flush`. A
scenario that fails its check reports no time.

The rounds are not to be changed to follow an engine that got faster, as that would hand the time it
saved back. `tools/rounds.py` writes the table, for a new scenario.

To compare engines on a Mac, `tools/engines.py` runs the suite headless in Chrome, Firefox, WebKit
and Ladybird, one at a time, and prints one table for each loop, with the tests where Ladybird is
furthest behind the best other engine first:

```bash
./benchmarks/ReflowBench/tools/engines.py \
    --ladybird "$LADYBIRD/Build/release/bin/Ladybird.app/Contents/MacOS/Ladybird" --output results
```

WebKit runs in a small offscreen `WKWebView` program that the tool compiles with `swiftc`.

The page also runs when it is opened from any web server. Query parameters:

| parameter | default | meaning |
| --- | --- | --- |
| `iterationCount` | 1 | How many times the whole suite runs. |
| `tests` | all | Test ids, separated by commas. |
| `category` | all | One category. |
| `roundsScale` | 1 | Multiplies the rounds of every loop. |
| `scale` | 1 | How much page surrounds the fixture. 1 is about 1500 elements. |

The defaults keep a run short. For steadier numbers, raise `roundsScale` or run more iterations. Safari
and WebKit round `performance.now()` to a millisecond, so their numbers are coarser at the defaults.

## Adding a scenario

Add a `test({...})` call to a file in `tests/`. Keep the fixture free of anything that depends on a
font where the check compares numbers between writes: use boxes with fixed sizes, or texts whose
lengths differ a lot. A write must change something on every round, also when no layout runs
between two rounds, so cycle through values instead of setting one value again.
