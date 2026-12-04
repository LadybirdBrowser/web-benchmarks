"use strict";

// More reads that the write cannot move, where it takes more to know that: the change is before the
// box that is read, or the box is in a scroller, under a transform or in a table, or the page has
// features that tie style to layout. They go into the `island` and `scrolled` categories.

(function () {
    const { test, rectSum, TEXTS, LABELS } = ReflowBench;

    const setText = (element, i) => { element.firstChild.data = TEXTS[i & 7]; };
    const size = (element) => element.offsetWidth + element.offsetHeight * 3;
    const DIRT = `<p id="d">${TEXTS[0]}</p>`;
    const TALL = `<div style="height:2500px;background:#eee"></div>`;
    const TARGET = `<div id="t" style="width:300px;height:80px;background:#9cf"></div>`;
    // A box of a fixed size that clips the text that changes in it, so nothing after it moves.
    const CLOSED_DIRT = `<div style="height:60px;overflow:hidden"><p id="d" style="margin:0">${TEXTS[0]}</p></div>`;

    const targetAndDirt = ({ query }) => ({ t: query("#t"), d: query("#d") });
    const scrollToTarget = ({ query, window }) => {
        const t = query("#t");
        window.scrollTo(0, Math.round(window.scrollY + t.getBoundingClientRect().top - 100));
        return { t, d: query("#d") };
    };

    function add(category, id, html, read, init = targetAndDirt, dirty = (r, i) => setText(r.d, i)) {
        test({ id, category, expect: "holds", html, init, dirty, read, settle: (r) => r.d.offsetHeight });
    }

    // --- The change is before the box, inside a box that keeps its size ---

    add("island", "closed-box-earlier-text-rect", CLOSED_DIRT + TARGET, (r) => rectSum(r.t));
    add("island", "closed-box-earlier-text-flex-item-size",
        CLOSED_DIRT + `<div style="display:flex"><div id="t" style="flex:1;padding:4px">${LABELS[2]}</div><div>${LABELS[1]}</div></div>`,
        (r) => size(r.t));
    add("island", "closed-box-earlier-text-deep-rect",
        CLOSED_DIRT + `${`<div style="padding:1px">`.repeat(12)}${TARGET}${"</div>".repeat(12)}`,
        (r) => rectSum(r.t));
    add("island", "abspos-earlier-text-rect",
        `<div style="position:relative"><div style="position:absolute;right:0;top:0;width:200px"><p id="d" style="margin:0">${TEXTS[0]}</p></div>${TARGET}</div>`,
        (r) => rectSum(r.t));
    add("island", "fixed-width-column-other-column-text-rect",
        `<div style="display:flex;align-items:flex-start"><div style="width:300px;flex:none"><p id="d">${TEXTS[0]}</p></div>` +
        `<div style="width:300px;flex:none">${TARGET}</div></div>`,
        (r) => rectSum(r.t));
    add("island", "grid-fixed-cell-other-cell-text-rect",
        `<div style="display:grid;grid-template-columns:200px 200px;grid-auto-rows:100px">` +
        `<div style="overflow:hidden"><p id="d" style="margin:0">${TEXTS[0]}</p></div><div id="t">${LABELS[2]}</div></div>`,
        (r) => rectSum(r.t));
    add("island", "table-fixed-cell-other-cell-text-size",
        `<table style="table-layout:fixed;width:600px"><tr style="height:120px"><td><div style="height:100px;overflow:hidden"><span id="d">${TEXTS[0]}</span></div></td>` +
        `<td id="t">${LABELS[2]}</td></tr></table>`,
        (r) => size(r.t));

    // --- The box is somewhere that takes more than its place in the document ---

    add("island", "transformed-card-later-text-rect",
        `<div style="transform:translateX(20px);width:320px">${TARGET}</div>` + DIRT, (r) => rectSum(r.t));
    add("island", "sticky-header-item-later-text-rect",
        `<div style="position:sticky;top:0;height:40px;background:#ddd"><span id="t" style="display:inline-block;padding:4px">${LABELS[2]}</span></div>` + DIRT,
        (r) => rectSum(r.t));
    add("island", "scrolled-scroller-item-later-text-rect",
        `<div id="s" style="overflow:auto;height:150px">${`<div style="height:30px">row</div>`.repeat(10)}<div id="t" style="height:30px">row</div>` +
        `${`<div style="height:30px">row</div>`.repeat(20)}</div>` + DIRT,
        (r) => rectSum(r.t),
        ({ query }) => {
            query("#s").scrollTop = 200;
            return { t: query("#t"), d: query("#d") };
        });
    add("island", "inline-span-later-text-rect",
        `<p style="width:300px">${TEXTS[1]} <span id="t">${TEXTS[2]}</span></p>` + DIRT, (r) => rectSum(r.t));
    add("island", "inline-span-later-text-client-rects",
        `<p style="width:300px">${TEXTS[1]} <span id="t">${TEXTS[2]}</span></p>` + DIRT,
        (r) => {
            let sum = 0;
            for (const rect of r.t.getClientRects())
                sum += rect.top + rect.width;
            return sum;
        });
    add("island", "multicol-item-later-text-rect",
        `<div style="columns:3;width:600px;height:120px">${`<div style="height:50px">item</div>`.repeat(3)}<div id="t" style="height:50px">item</div></div>` + DIRT,
        (r) => rectSum(r.t));
    add("island", "vertical-writing-mode-later-text-size",
        `<div style="writing-mode:vertical-rl;height:120px"><div id="t" style="padding:4px">${LABELS[2]}</div></div>` + DIRT,
        (r) => size(r.t));
    add("island", "offset-top-later-text", TARGET + DIRT, (r) => r.t.offsetTop + r.t.offsetLeft * 3);
    add("island", "offset-top-in-positioned-card-later-text",
        `<div style="position:relative;padding:8px">${TARGET}</div>` + DIRT, (r) => r.t.offsetTop + r.t.offsetLeft * 3);

    // --- The page has features that tie style to layout ---

    add("island", "page-with-size-container-later-text-rect",
        `<div style="container-type:inline-size;width:300px"><div style="height:20px">${LABELS[1]}</div></div>` + TARGET + DIRT,
        (r) => rectSum(r.t));
    add("island", "page-with-viewport-units-later-text-rect",
        `<div id="t" style="width:50vw;height:10vh;background:#9cf"></div>` + DIRT, (r) => rectSum(r.t));
    add("island", "percent-height-chain-later-text-size",
        `<div style="height:200px"><div style="height:50%"><div id="t" style="height:50%"></div></div></div>` + DIRT,
        (r) => size(r.t));

    // --- Two writes before the read ---

    add("island", "text-and-paint-only-style-rect", TARGET + DIRT, (r) => rectSum(r.t), targetAndDirt,
        (r, i) => {
            setText(r.d, i);
            r.t.style.backgroundColor = i & 1 ? "#9cf" : "#fc9";
        });
    add("island", "two-far-texts-rect",
        TARGET + DIRT + `<p id="e">${TEXTS[1]}</p>`, (r) => rectSum(r.t),
        ({ query }) => ({ t: query("#t"), d: query("#d"), e: query("#e") }),
        (r, i) => {
            setText(r.d, i);
            setText(r.e, i + 3);
        });

    // --- Scrolled ---

    // The text that changes is in the viewport, before more than a viewport of page.
    add("scrolled", "scrolled-closed-box-text-in-view-rect", TARGET + CLOSED_DIRT + TALL, (r) => rectSum(r.t), scrollToTarget);
    add("scrolled", "scrolled-closed-box-earlier-text-rect", CLOSED_DIRT + TARGET + TALL, (r) => rectSum(r.t), scrollToTarget);
    add("scrolled", "scrolled-flex-item-text-in-view-rect",
        `<div style="display:flex"><div id="t" style="flex:1;padding:4px">${LABELS[2]}</div></div>` + DIRT + TALL,
        (r) => rectSum(r.t), scrollToTarget);
    add("scrolled", "scrolled-by-a-fraction-text-below-fold-rect", TARGET + TALL + DIRT, (r) => rectSum(r.t),
        ({ query, window }) => {
            const t = query("#t");
            window.scrollTo(0, Math.round(window.scrollY + t.getBoundingClientRect().top - 100) + 0.4);
            return { t, d: query("#d") };
        });
    add("scrolled", "scrolled-sideways-text-below-rect",
        `<div style="width:3000px;height:10px"></div>` + TARGET + TALL + DIRT, (r) => rectSum(r.t),
        ({ query, window }) => {
            const t = query("#t");
            window.scrollTo(40, Math.round(window.scrollY + t.getBoundingClientRect().top - 100));
            return { t, d: query("#d") };
        });
    add("scrolled", "scrolled-sticky-header-item-page-text-rect",
        `<div style="position:sticky;top:0;height:40px;background:#ddd"><span id="t" style="display:inline-block;padding:4px">${LABELS[2]}</span></div>` +
        `<div style="height:300px"></div>` + DIRT + TALL,
        (r) => rectSum(r.t),
        ({ query, window }) => {
            const t = query("#t");
            window.scrollTo(0, Math.round(window.scrollY + t.getBoundingClientRect().top + 150));
            return { t, d: query("#d") };
        });
    add("scrolled", "scrolled-abspos-popup-text-in-view-rect",
        `<div style="position:relative;height:200px">${TARGET}<div style="position:absolute;left:340px;top:0;width:200px"><span id="d">${TEXTS[0]}</span></div></div>` + TALL,
        (r) => rectSum(r.t), scrollToTarget);
})();
