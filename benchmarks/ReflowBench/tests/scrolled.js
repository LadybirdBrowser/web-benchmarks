"use strict";

// Reads of a place in the viewport while the viewport is scrolled. A layout brings the scroll offset
// of the viewport back into range where the page got shorter, so an engine can answer such a read
// without the pending layout only where it knows that the page stays long enough.

(function () {
    const { category, test, rectSum, TEXTS, LABELS } = ReflowBench;

    category("scrolled", "Scrolled reads", "The viewport is scrolled, and the write cannot move what the read answers.");

    const setText = (element, i) => { element.firstChild.data = TEXTS[i & 7]; };
    const DIRT = `<p id="d">${TEXTS[0]}</p>`;
    const TALL = `<div style="height:2500px;background:#eee"></div>`;
    const TARGET = `<div id="t" style="width:300px;height:80px;background:#9cf"></div>`;

    // Scrolls the target to 100px below the top of the viewport.
    const scrollToTarget = ({ query, window }) => {
        const t = query("#t");
        window.scrollTo(0, Math.round(window.scrollY + t.getBoundingClientRect().top - 100));
        return { t, d: query("#d") };
    };

    function add(id, html, read, init = scrollToTarget) {
        test({
            id, category: "scrolled", expect: "holds", html, init,
            dirty: (r, i) => setText(r.d, i),
            read,
            settle: (r) => r.d.offsetHeight,
        });
    }

    // The text that changes is more than a viewport below the target.
    add("scrolled-text-below-fold-rect", TARGET + TALL + DIRT, (r) => rectSum(r.t));
    add("scrolled-text-below-fold-size", TARGET + TALL + DIRT, (r) => r.t.offsetWidth + r.t.offsetHeight * 3);
    add("scrolled-text-below-fold-client-rects", TARGET + TALL + DIRT, (r) => r.t.getClientRects()[0].top);

    // The text that changes is right after the target, in the viewport.
    add("scrolled-text-in-view-rect", TARGET + DIRT + TALL, (r) => rectSum(r.t));
    add("scrolled-text-in-view-size", TARGET + DIRT + TALL, (r) => r.t.offsetWidth + r.t.offsetHeight * 3);

    const flexRow = `<div style="display:flex;gap:8px;align-items:center">` +
        `<div style="padding:4px">${LABELS[1]}</div><div id="t" style="flex:1;padding:4px">${LABELS[2]}</div><div style="padding:4px">${LABELS[3]}</div></div>`;
    add("scrolled-flex-item-text-below-fold-rect", flexRow + TALL + DIRT, (r) => rectSum(r.t));

    const card = `<div style="display:flow-root;padding:8px;border:1px solid #888"><h3 style="margin:0 0 4px">${LABELS[1]}</h3>` +
        `<p id="t" style="margin:0">${TEXTS[1]}</p></div>`;
    add("scrolled-card-text-below-fold-rect", card + TALL + DIRT, (r) => rectSum(r.t));

    const rows = (count) => Array.from({ length: count }, (_, k) => `<div class="row" style="padding:2px 0">row ${k}</div>`).join("");
    add("scrolled-list-row-later-row-text-rect",
        `<div>${rows(10)}<div id="t" class="row" style="padding:2px 0">row</div>${rows(150)}<div id="d" class="row">${TEXTS[0]}</div>${rows(10)}</div>`,
        (r) => rectSum(r.t));

    const stage = `<div style="position:relative;height:200px"><div id="t" style="position:absolute;left:20px;top:10px;width:120px;height:60px;background:#c66"></div></div>`;
    add("scrolled-abspos-text-below-fold-rect", stage + TALL + DIRT, (r) => rectSum(r.t));

    // A fixed positioned box stays where it is in the viewport, wherever the viewport is scrolled to.
    const scrollDown = ({ query, window }) => {
        window.scrollTo(0, 700);
        return { t: query("#t"), d: query("#d") };
    };
    const header = `<div style="position:fixed;left:0;top:0;width:100%;height:40px;background:#333;color:#fff">` +
        `<span id="t" style="display:inline-block;padding:4px">${LABELS[2]}</span></div>`;
    add("scrolled-fixed-header-item-page-text-rect", header + DIRT, (r) => rectSum(r.t), scrollDown);
    const dialog = `<div style="position:fixed;left:100px;top:80px;width:300px;height:160px;background:#fff;border:1px solid #888">` +
        `<button id="t">${LABELS[1]}</button></div>`;
    add("scrolled-fixed-dialog-button-page-text-rect", dialog + DIRT, (r) => rectSum(r.t), scrollDown);
})();
