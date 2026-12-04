"use strict";

// One fixture, read through every API that asks for layout. Each API is timed with a write after the
// target, which cannot move it, and with a write before the target, which moves its place only.

(function () {
    const { category, test, rectSum, TEXTS } = ReflowBench;

    category("trigger-later", "Read APIs, write after the target", "Every API that asks for layout, where the write cannot move the target.");
    category("trigger-earlier", "Read APIs, write before the target", "Every API that asks for layout, where the write moves the target's place.");

    const HTML =
        `<div id="e" style="height:40px;background:#fc9"></div>` +
        `<div id="t" style="position:relative;width:300px;height:80px;overflow:auto;background:#9cf">` +
        `<span id="s">target text of a few words</span> <button id="b">button</button>` +
        `<svg id="g" width="100" height="30" style="display:block"><rect id="gr" x="5" y="5" width="40" height="20"/></svg></div>` +
        `<p id="l">${TEXTS[0]}</p>`;

    // Each read answers a number. `holds` says whether a write before the target leaves the answer alone.
    const READS = [
        ["offsetWidth", true, (r) => r.t.offsetWidth],
        ["offsetHeight", true, (r) => r.t.offsetHeight],
        ["offsetTop", false, (r) => r.t.offsetTop],
        ["offsetLeft", true, (r) => r.t.offsetLeft],
        ["offsetParent", true, (r) => r.s.offsetParent === r.t ? 1 : 0],
        ["clientWidth", true, (r) => r.t.clientWidth],
        ["clientHeight", true, (r) => r.t.clientHeight],
        ["clientTop", true, (r) => r.t.clientTop + r.t.clientLeft],
        ["scrollWidth", true, (r) => r.t.scrollWidth],
        ["scrollHeight", true, (r) => r.t.scrollHeight],
        ["scrollTop", true, (r) => r.t.scrollTop + r.t.scrollLeft],
        ["getBoundingClientRect", false, (r) => rectSum(r.t)],
        ["getClientRects", false, (r) => { const rects = r.s.getClientRects(); return rects.length + rects[0].top + rects[0].width; }],
        ["range-getBoundingClientRect", false, (r) => { const rect = r.range.getBoundingClientRect(); return rect.top + rect.width; }],
        ["computed-width", true, (r) => Number.parseFloat(r.window.getComputedStyle(r.t).width)],
        ["computed-height", true, (r) => Number.parseFloat(r.window.getComputedStyle(r.t).height)],
        ["computed-top", true, (r) => Number.parseFloat(r.window.getComputedStyle(r.t).top) || 0],
        ["innerText", true, (r) => r.t.innerText.length],
        ["elementFromPoint", null, (r) => { const hit = r.document.elementFromPoint(r.x, r.y); return hit === r.t ? 1 : hit ? 2 : 0; }],
        ["focus", true, (r) => { r.b.focus({ preventScroll: true }); return r.document.activeElement === r.b ? 1 : 0; }],
        ["svg-getBBox", true, (r) => { const box = r.gr.getBBox(); return box.width + box.height; }],
        ["svg-getScreenCTM", false, (r) => { const matrix = r.gr.getScreenCTM(); return matrix.e + matrix.f; }],
        ["window-scrollY", null, (r) => r.window.scrollY + r.window.innerWidth],
        ["document-scrollHeight", false, (r) => r.document.documentElement.scrollHeight],
    ];

    function init({ query, document, window }) {
        const refs = {
            t: query("#t"), s: query("#s"), b: query("#b"), gr: query("#gr"), e: query("#e"), l: query("#l"),
            document, window, range: document.createRange(),
        };
        refs.range.selectNodeContents(refs.s);
        return refs;
    }

    // Hit testing needs the target inside the viewport, so that one read scrolls the page to it.
    function initInViewport(context) {
        const refs = init(context);
        refs.t.scrollIntoView();
        const rect = refs.t.getBoundingClientRect();
        refs.x = rect.left + 250;
        refs.y = rect.top + 70;
        return refs;
    }

    const scrollBack = (r) => r.window.scrollTo(0, 0);

    for (const [name, holds, read] of READS) {
        const scrolls = name === "elementFromPoint";
        const init_ = scrolls ? initInViewport : init;
        const done = scrolls ? scrollBack : undefined;
        test({
            id: name, category: "trigger-later", expect: name === "document-scrollHeight" ? "moves" : "holds", html: HTML, init: init_, done, read,
            dirty: (r, i) => { r.l.firstChild.data = TEXTS[i & 7]; },
            settle: (r) => r.l.offsetHeight,
        });
        test({
            id: name, category: "trigger-earlier", expect: holds === null ? "any" : holds ? "holds" : "moves", html: HTML, init: init_, done, read,
            dirty: (r, i) => { r.e.style.height = (40 + (i & 3) * 10) + "px"; },
        });
    }
})();
