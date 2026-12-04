"use strict";

// Writes that cannot move what the read answers. The pending layout is real, and the flush loop pays
// for it, but the read itself needs none of it.

(function () {
    const { category, test, rectSum, TEXTS, LABELS, words } = ReflowBench;

    category("independent", "Independent reads", "The write leaves layout pending, but cannot move what the read answers.");

    const TARGET = `<div id="t" style="width:300px;height:80px;background:#9cf"></div>`;
    const setText = (element, i) => { element.firstChild.data = TEXTS[i & 7]; };
    const size = (element) => element.offsetWidth + element.offsetHeight * 3;

    function add(id, html, init, dirty, read, settle) {
        test({ id, category: "independent", expect: "holds", html, init, dirty, read, settle });
    }

    // The pattern of a chart with a tooltip: each pointer move places the tooltip and reads the canvas.
    add("tooltip-over-canvas",
        `<div style="position:relative;padding:8px"><canvas id="t" width="400" height="160" style="display:block;width:400px;height:160px"></canvas>` +
        `<div id="tip" style="position:absolute;left:0;top:0;padding:4px 8px;background:#333;color:#fff;white-space:nowrap">0</div></div>`,
        ({ query }) => ({ t: query("#t"), tip: query("#tip") }),
        (r, i) => {
            r.tip.style.left = (i * 7 % 380) + "px";
            r.tip.style.top = (i * 5 % 140) + "px";
            r.tip.firstChild.data = "value " + (i * 37 % 1000);
        },
        (r) => rectSum(r.t),
        (r) => r.tip.offsetWidth);

    add("later-text-size",
        `${TARGET}<p id="d">${TEXTS[0]}</p>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => size(r.t),
        (r) => r.d.offsetHeight);

    add("later-text-rect",
        `${TARGET}<p id="d">${TEXTS[0]}</p>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("later-append-rect",
        `${TARGET}<ul id="d">${"<li>item</li>".repeat(20)}</ul>`,
        ({ query, document }) => ({ t: query("#t"), d: query("#d"), document }),
        (r, i) => {
            if (i & 1) {
                r.d.lastChild.remove();
            } else {
                const item = r.document.createElement("li");
                item.textContent = "item " + i;
                r.d.appendChild(item);
            }
        },
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("earlier-contain-strict",
        `<div style="contain:strict;width:400px;height:120px"><p id="d">${TEXTS[0]}</p></div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("earlier-clipped-fixed-size",
        `<div style="overflow:hidden;width:400px;height:120px"><p id="d">${TEXTS[0]}</p></div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("earlier-scroller-log",
        `<div id="d" style="overflow:auto;width:400px;height:120px">${"<div>line</div>".repeat(30)}</div>${TARGET}`,
        ({ query, document }) => ({ t: query("#t"), d: query("#d"), document }),
        (r, i) => {
            if (i & 1) {
                r.d.lastChild.remove();
            } else {
                const line = r.document.createElement("div");
                line.textContent = "line " + i;
                r.d.appendChild(line);
            }
        },
        (r) => rectSum(r.t),
        (r) => r.d.scrollHeight);

    add("popup-content",
        `<div style="position:relative"><div id="t"><p>${TEXTS[1]}</p></div>` +
        `<div id="d" style="position:absolute;left:20px;top:20px;width:200px;background:#fff;border:1px solid #888"></div></div>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => { r.d.innerHTML = "<div>option</div>".repeat(3 + i % 5); },
        (r) => size(r.t),
        (r) => r.d.offsetHeight);

    add("paint-only-class",
        `${`<div class="c" style="height:8px"></div>`.repeat(40)}${TARGET}`,
        ({ query, queryAll }) => ({ t: query("#t"), c: queryAll(".c") }),
        (r, i) => r.c[i % 40].classList.toggle("hot"),
        (r) => rectSum(r.t));

    add("paint-only-custom-property",
        `<div id="d" style="--c:#000">${`<div style="color:var(--c);height:8px">x</div>`.repeat(40)}</div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => r.d.style.setProperty("--c", i & 1 ? "#c00" : "#00c"),
        (r) => rectSum(r.t));

    add("earlier-transform",
        `<div id="d" style="height:60px;width:200px;background:#fc9"></div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => { r.d.style.transform = `translateX(${i % 50}px)`; },
        (r) => rectSum(r.t));

    add("earlier-visibility",
        `<div id="d" style="height:60px;width:200px;background:#fc9">${LABELS[2]}</div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => { r.d.style.visibility = i & 1 ? "hidden" : "visible"; },
        (r) => rectSum(r.t));

    add("earlier-size-neutral-restyle",
        `<div id="d" style="height:60px;width:200px;background:#fc9"></div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => {
            r.d.style.position = i & 1 ? "relative" : "static";
            r.d.style.outline = i & 1 ? "2px solid #c00" : "none";
        },
        (r) => rectSum(r.t));

    add("inside-fixed-size-target-size",
        `<div id="t" style="width:300px;height:80px;overflow:hidden"><p id="d">${TEXTS[0]}</p></div>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => size(r.t),
        (r) => r.d.offsetHeight);

    add("inside-fixed-size-target-rect",
        `<div id="t" style="width:300px;height:80px;overflow:hidden"><p id="d">${TEXTS[0]}</p></div>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("earlier-text-width-only",
        `<p id="d" style="width:400px">${TEXTS[0]}</p><div id="t" style="height:80px;background:#9cf"></div>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => r.t.offsetWidth + r.t.clientWidth,
        (r) => r.d.offsetHeight);

    add("flex-fixed-items",
        `<div style="display:flex;gap:8px">${`<div class="i" style="flex:none;width:150px;height:90px;overflow:hidden"><p>${TEXTS[2]}</p></div>`.repeat(4)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[3], d: queryAll(".i p")[0] }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("grid-fixed-tracks",
        `<div style="display:grid;grid-template-columns:repeat(4,150px);grid-auto-rows:90px;gap:8px">` +
        `${`<div class="i" style="overflow:hidden"><p>${TEXTS[2]}</p></div>`.repeat(8)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[6], d: queryAll(".i p")[0] }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("table-fixed-layout-width",
        `<table style="table-layout:fixed;width:600px;border-collapse:collapse">` +
        `${`<tr>${`<td><div class="i" style="height:36px;overflow:hidden">${TEXTS[4]}</div></td>`.repeat(4)}</tr>`.repeat(3)}</table>`,
        ({ queryAll }) => ({ t: queryAll("td")[11], d: queryAll(".i")[0] }),
        (r, i) => setText(r.d, i),
        (r) => r.t.offsetWidth,
        (r) => r.d.scrollHeight);

    add("flex-column-app-shell",
        `<div style="display:flex;flex-direction:column;height:300px"><div id="t" style="flex:none;height:50px;background:#9cf">header</div>` +
        `<div id="d" style="flex:1;min-height:0;overflow:auto">${"<div>line</div>".repeat(30)}</div></div>`,
        ({ query, document }) => ({ t: query("#t"), d: query("#d"), document }),
        (r, i) => {
            if (i & 1) {
                r.d.lastChild.remove();
            } else {
                const line = r.document.createElement("div");
                line.textContent = "line " + i;
                r.d.appendChild(line);
            }
        },
        (r) => rectSum(r.t),
        (r) => r.d.scrollHeight);

    add("svg-island",
        `<svg width="300" height="120" style="display:block"><rect id="d" width="50" height="50"/><text id="x" x="10" y="100">a</text></svg>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d"), x: query("#x") }),
        (r, i) => {
            r.d.setAttribute("width", 20 + i % 100);
            r.x.firstChild.data = LABELS[i & 7];
        },
        (r) => rectSum(r.t),
        (r) => r.d.getBoundingClientRect().width);

    add("shadow-widget",
        `<div id="h" style="width:400px;height:120px;overflow:hidden"></div>${TARGET}`,
        ({ query }) => {
            const root = query("#h").attachShadow({ mode: "open" });
            root.innerHTML = `<style>p { margin: 4px; }</style><p>${TEXTS[0]}</p>`;
            return { t: query("#t"), d: root.querySelector("p") };
        },
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("drag-other-box",
        `<div style="position:relative">${TARGET}<div id="d" style="position:absolute;left:0;top:0;width:60px;height:60px;background:#c66"></div></div>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => {
            r.d.style.left = (i * 3 % 240) + "px";
            r.d.style.top = (i * 2 % 40) + "px";
        },
        (r) => rectSum(r.t),
        (r) => r.d.offsetLeft);

    add("fixed-overlay-toggle",
        `<div id="d" style="position:fixed;right:10px;top:10px;width:200px;height:100px;display:none;background:#fff">${TEXTS[0]}</div>${TARGET}`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => { r.d.style.display = i & 1 ? "none" : "block"; },
        (r) => rectSum(r.t),
        (r) => r.d.offsetWidth);

    add("deep-target-later-text",
        `${`<div style="padding:1px">`.repeat(20)}${TARGET}${"</div>".repeat(20)}<p id="d">${TEXTS[0]}</p>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("inline-target-later-text",
        `<p>${words(6, 3)} <span id="t">${words(3, 4)}</span> ${words(6, 5)}</p><p id="d">${TEXTS[0]}</p>`,
        ({ query }) => ({ t: query("#t"), d: query("#d") }),
        (r, i) => setText(r.d, i),
        (r) => r.t.getClientRects().length + rectSum(r.t),
        (r) => r.d.offsetHeight);
})();
