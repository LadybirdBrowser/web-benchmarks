"use strict";

// Writes that do move what the read answers. No engine can answer these without laying out, so they
// measure how small the layout an engine runs for one change is.

(function () {
    const { category, test, rectSum, TEXTS, LABELS } = ReflowBench;

    category("dependent", "Dependent reads", "The write moves what the read answers, so the read needs a layout.");

    const TARGET = `<div id="t" style="width:300px;height:80px;background:#9cf"></div>`;
    const setText = (element, i) => { element.firstChild.data = TEXTS[i & 7]; };
    const setLabel = (element, i) => { element.firstChild.data = LABELS[i & 7]; };

    function add(id, html, init, dirty, read, settle) {
        test({ id, category: "dependent", expect: "moves", html, init, dirty, read, settle });
    }

    const targetAndDirt = ({ query }) => ({ t: query("#t"), d: query("#d") });

    add("earlier-height",
        `<div id="d" style="height:40px;background:#fc9"></div>${TARGET}`,
        targetAndDirt,
        (r, i) => { r.d.style.height = (40 + (i & 3) * 10) + "px"; },
        (r) => rectSum(r.t));

    add("earlier-text-reflow",
        `<p id="d" style="width:400px">${TEXTS[0]}</p>${TARGET}`,
        targetAndDirt,
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t));

    add("earlier-display-toggle",
        `<div id="d" style="height:70px;background:#fc9"></div>${TARGET}`,
        targetAndDirt,
        (r, i) => { r.d.style.display = i & 1 ? "none" : "block"; },
        (r) => rectSum(r.t));

    add("earlier-class-toggle",
        `<div id="d">${`<div class="item">item</div>`.repeat(30)}</div>${TARGET}`,
        targetAndDirt,
        (r) => r.d.classList.toggle("wide"),
        (r) => rectSum(r.t));

    add("earlier-canvas-resize",
        `<canvas id="d" width="300" height="100" style="display:block"></canvas>${TARGET}`,
        targetAndDirt,
        (r, i) => { r.d.height = 100 + (i & 3) * 10; },
        (r) => rectSum(r.t));

    add("own-text-height",
        `<p id="t" style="width:400px">${TEXTS[0]}</p>`,
        ({ query }) => ({ t: query("#t") }),
        (r, i) => setText(r.t, i),
        (r) => r.t.offsetHeight);

    add("shrink-to-fit-width",
        `<div id="t" style="display:inline-block;padding:4px">${LABELS[0]}</div>`,
        ({ query }) => ({ t: query("#t") }),
        (r, i) => setLabel(r.t, i),
        (r) => r.t.offsetWidth);

    add("measure-text",
        `<div id="d" style="position:absolute;visibility:hidden;white-space:nowrap"></div>`,
        ({ query, document }) => ({ d: query("#d"), document }),
        (r, i) => {
            const span = r.document.createElement("span");
            span.textContent = LABELS[i & 7];
            r.d.textContent = "";
            r.d.appendChild(span);
        },
        (r) => r.d.firstChild.offsetWidth);

    add("beside-float",
        `<div id="d" style="float:left;padding:4px">${LABELS[0]}</div><div id="t" style="overflow:hidden;height:40px;background:#9cf"></div><div style="clear:both"></div>`,
        targetAndDirt,
        (r, i) => setLabel(r.d, i),
        (r) => r.t.offsetWidth);

    add("flex-auto-items",
        `<div style="display:flex;gap:8px">${`<div class="i" style="padding:4px">${LABELS[1]}</div>`.repeat(4)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[2], d: queryAll(".i")[0] }),
        (r, i) => setLabel(r.d, i),
        (r) => rectSum(r.t));

    add("flex-grow-add-item",
        `<div id="d" style="display:flex;width:600px">${`<div class="i" style="flex:1;height:30px"></div>`.repeat(4)}</div>`,
        ({ query, document }) => ({ t: query(".i"), d: query("#d"), document }),
        (r, i) => {
            if (i & 1) {
                r.d.lastChild.remove();
            } else {
                const item = r.document.createElement("div");
                item.style.cssText = "flex:1;height:30px";
                r.d.appendChild(item);
            }
        },
        (r) => r.t.offsetWidth);

    add("grid-auto-track",
        `<div style="display:grid;grid-template-columns:auto 1fr auto;width:600px">${`<div class="i">${LABELS[1]}</div>`.repeat(6)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[1], d: queryAll(".i")[0] }),
        (r, i) => setLabel(r.d, i),
        (r) => r.t.offsetWidth);

    add("table-auto-layout",
        `<table>${`<tr>${`<td>${LABELS[1]}</td>`.repeat(4)}</tr>`.repeat(8)}</table>`,
        ({ queryAll }) => ({ t: queryAll("td")[29], d: queryAll("td")[0] }),
        (r, i) => setLabel(r.d, i),
        (r) => rectSum(r.t));

    add("inline-block-row",
        `<div style="width:600px">${`<span class="i" style="display:inline-block;padding:2px 6px">${LABELS[1]}</span> `.repeat(20)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[19], d: queryAll(".i")[0] }),
        (r, i) => setLabel(r.d, i),
        (r) => rectSum(r.t));

    add("multicol-text",
        `<div id="t" style="columns:3;width:600px">${`<p>${TEXTS[2]}</p>`.repeat(9)}</div>`,
        ({ query }) => ({ t: query("#t"), d: query("#t p") }),
        (r, i) => setText(r.d, i),
        (r) => r.t.offsetHeight);

    add("ancestor-width",
        `<div id="d" style="width:600px">${`<div style="padding:0 4px">`.repeat(10)}<div id="t" style="height:20px"></div>${"</div>".repeat(10)}</div>`,
        targetAndDirt,
        (r, i) => { r.d.style.width = (500 + (i & 3) * 30) + "px"; },
        (r) => r.t.offsetWidth);

    add("percent-height-chain",
        `<div id="d" style="height:200px"><div style="height:50%"><div id="t" style="height:50%"></div></div></div>`,
        targetAndDirt,
        (r, i) => { r.d.style.height = (200 + (i & 3) * 20) + "px"; },
        (r) => r.t.offsetHeight);

    add("deep-auto-height-chain",
        `<div id="t">${`<div style="padding:1px">`.repeat(30)}<p id="d" style="width:300px">${TEXTS[0]}</p>${"</div>".repeat(30)}</div>`,
        targetAndDirt,
        (r, i) => setText(r.d, i),
        (r) => r.t.offsetHeight);

    add("font-size",
        `<div id="d">${`<div class="i">${LABELS[2]}</div>`.repeat(30)}</div>`,
        ({ query, queryAll }) => ({ t: queryAll(".i")[29], d: query("#d") }),
        (r, i) => { r.d.style.fontSize = (12 + (i & 3)) + "px"; },
        (r) => rectSum(r.t));

    add("custom-property-columns",
        `<div id="d" style="--w:100px">${`<div>${`<div class="i" style="display:inline-block;width:var(--w);height:20px"></div>`.repeat(4)}</div>`.repeat(15)}</div>`,
        ({ query, queryAll }) => ({ t: queryAll(".i")[59], d: query("#d") }),
        (r, i) => r.d.style.setProperty("--w", (90 + (i & 3) * 10) + "px"),
        (r) => rectSum(r.t));

    add("chat-append-scroll-height",
        `<div id="d" style="overflow:auto;width:400px;height:150px">${"<div>line</div>".repeat(30)}</div>`,
        ({ query, document }) => ({ d: query("#d"), document }),
        (r, i) => {
            if (i & 1) {
                r.d.lastChild.remove();
            } else {
                const line = r.document.createElement("div");
                line.textContent = "line " + i;
                r.d.appendChild(line);
            }
        },
        (r) => r.d.scrollHeight);

    add("list-insert-first",
        `<ul id="d">${"<li>item</li>".repeat(60)}</ul>`,
        ({ query, document }) => ({ d: query("#d"), t: query("#d").lastChild, document }),
        (r, i) => {
            if (i & 1) {
                r.d.firstChild.remove();
            } else {
                const item = r.document.createElement("li");
                item.textContent = "item " + i;
                r.d.insertBefore(item, r.d.firstChild);
            }
        },
        (r) => rectSum(r.t));

    add("drag-own-box",
        `<div style="position:relative;height:120px"><div id="t" style="position:absolute;left:0;top:0;width:60px;height:60px;background:#c66"></div></div>`,
        ({ query }) => ({ t: query("#t") }),
        (r, i) => {
            r.t.style.left = (i * 3 % 240) + "px";
            r.t.style.top = (i * 2 % 40) + "px";
        },
        (r) => rectSum(r.t));

    add("popup-own-size",
        `<div style="position:relative;height:160px"><div id="t" style="position:absolute;left:20px;top:10px;border:1px solid #888"></div></div>`,
        ({ query }) => ({ t: query("#t") }),
        (r, i) => { r.t.innerHTML = `<div>${LABELS[i & 7]}</div>`.repeat(2 + (i & 3)); },
        (r) => r.t.offsetWidth + r.t.offsetHeight * 3);

    // The usual way to keep a tooltip inside its chart: write the text, read the width, write the place.
    add("tooltip-measure-then-place",
        `<div style="position:relative;width:500px;height:120px"><div id="t" style="position:absolute;left:0;top:10px;padding:4px 8px;white-space:nowrap">${LABELS[0]}</div></div>`,
        ({ query }) => ({ t: query("#t") }),
        (r, i) => {
            r.t.firstChild.data = LABELS[i & 7];
            r.t.style.left = "0px";
        },
        (r) => {
            r.t.style.left = (500 - r.t.offsetWidth) + "px";
            return rectSum(r.t);
        });

    add("textarea-autosize",
        `<textarea id="t" style="display:block;width:300px;height:40px;font:14px/1.4 Helvetica,Arial,sans-serif;padding:4px;border:1px solid #888;box-sizing:border-box;overflow:hidden;resize:none"></textarea>`,
        ({ query }) => ({ t: query("#t") }),
        (r, i) => {
            r.t.value = TEXTS[i & 7];
            r.t.style.height = "auto";
        },
        (r) => {
            r.t.style.height = "auto";
            const height = r.t.scrollHeight;
            r.t.style.height = height + "px";
            return height + r.t.offsetHeight * 3;
        });
})();
