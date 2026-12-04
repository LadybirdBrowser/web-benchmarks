"use strict";

// Loops that application and library code runs: one round of the timed loop is the whole loop. Also
// the same write and read on a much larger page, and writes that are not an inline style or a text.

(function () {
    const { category, test, rectSum, words, TEXTS, LABELS } = ReflowBench;

    category("large", "Large pages", "One write and one read on a page of many thousand elements.");
    category("write", "Kinds of writes", "Writes through classes, style sheets, attributes and the root element.");

    // `done` undoes what a scenario wrote outside its fixture, such as a class on the body.
    function add(categoryId, expect, id, html, init, dirty, read, settle, done) {
        test({ id, category: categoryId, expect, html, init, dirty, read, settle, done });
    }

    const blocks = (count, style, content = "") => `<div class="i" style="${style}">${content}</div>`.repeat(count);
    const setText = (element, i) => { element.firstChild.data = TEXTS[i & 7]; };

    // --- Loops ---

    // FLIP: read where every item is, change the order, read where every item is now.
    add("storm", "any", "flip-reorder",
        `<div id="d" style="display:flex;flex-wrap:wrap;width:660px">${blocks(24, "width:100px;height:40px;margin:5px")}</div>`,
        ({ query, queryAll }) => ({ d: query("#d"), items: queryAll(".i"), sum: 0 }),
        (r, i) => {
            let sum = 0;
            for (const item of r.items)
                sum += item.getBoundingClientRect().left;
            r.d.insertBefore(r.items[(i * 7) % 24], r.items[(i * 11 + 3) % 24]);
            for (const item of r.items)
                sum += item.getBoundingClientRect().top;
            r.sum = sum;
        },
        (r) => r.sum);

    // A positioning library: read the reference, the popup, and each scroll parent, then write the place.
    add("storm", "any", "popup-positioning",
        `<div id="s" style="overflow:auto;height:300px;position:relative"><div style="height:120px"></div>` +
        `<button id="ref" style="margin-left:200px">${LABELS[2]}</button><div style="height:600px"></div>` +
        `<div id="pop" style="position:absolute;left:0;top:0;padding:6px;border:1px solid #888;white-space:nowrap">${LABELS[0]}</div></div>`,
        ({ query, window }) => ({ s: query("#s"), ref: query("#ref"), pop: query("#pop"), window }),
        (r, i) => {
            r.pop.firstChild.data = LABELS[i & 7];
            const reference = r.ref.getBoundingClientRect();
            const scroller = r.s.getBoundingClientRect();
            const width = r.pop.offsetWidth;
            const height = r.pop.offsetHeight;
            let left = reference.left - scroller.left + r.s.scrollLeft + (reference.width - width) / 2;
            let top = reference.bottom - scroller.top + r.s.scrollTop + 4;
            if (top + height > r.s.scrollTop + r.s.clientHeight)
                top = reference.top - scroller.top + r.s.scrollTop - height - 4;
            left = Math.max(0, Math.min(left, r.s.clientWidth - width));
            r.pop.style.left = left + "px";
            r.pop.style.top = top + "px";
        },
        (r) => rectSum(r.pop));

    // Fit a text into a box: a binary search on the font size, with a read at each step.
    add("storm", "any", "fit-text",
        `<div id="t" style="width:240px;height:60px;overflow:hidden;white-space:nowrap"><span id="d">${LABELS[7]}</span></div>`,
        ({ query }) => ({ t: query("#t"), d: query("#d"), size: 0 }),
        (r, i) => {
            r.d.firstChild.data = LABELS[i & 7] + " " + LABELS[(i + 3) & 7];
            let low = 6;
            let high = 60;
            while (high - low > 1) {
                const middle = (low + high) >> 1;
                r.d.style.fontSize = middle + "px";
                if (r.d.offsetWidth <= 240)
                    low = middle;
                else
                    high = middle;
            }
            r.d.style.fontSize = low + "px";
            r.size = low;
        },
        (r) => r.size + r.d.offsetWidth);

    // A chat: append a message, and keep the log scrolled to its end.
    add("storm", "any", "chat-append-scroll-to-end",
        `<div id="s" style="overflow:auto;width:400px;height:200px">${"<p>message</p>".repeat(40)}</div>`,
        ({ query, document }) => ({ s: query("#s"), document }),
        (r, i) => {
            const message = r.document.createElement("p");
            message.textContent = TEXTS[i & 7];
            r.s.appendChild(message);
            if (r.s.childNodes.length > 60)
                r.s.firstChild.remove();
            r.s.scrollTop = r.s.scrollHeight - r.s.clientHeight;
        },
        (r) => r.s.scrollTop + r.s.scrollHeight);

    // A virtual list with rows of unknown heights: fill each row, measure it, place the next one.
    add("storm", "any", "virtual-list-measure-rows",
        `<div style="position:relative;width:400px;height:600px;overflow:hidden">` +
        `${`<div class="i" style="position:absolute;left:0;top:0;width:100%"> </div>`.repeat(15)}</div>`,
        ({ queryAll }) => ({ rows: queryAll(".i"), sum: 0 }),
        (r, i) => {
            let top = 0;
            for (let k = 0; k < 15; k++) {
                const row = r.rows[k];
                row.firstChild.data = TEXTS[(i + k) & 7];
                row.style.top = top + "px";
                top += row.offsetHeight;
            }
            r.sum = top;
        },
        (r) => r.sum);

    // Masonry: each card goes into the column that is the shortest so far.
    add("storm", "any", "masonry",
        `<div style="position:relative;width:640px;height:900px">` +
        `${`<div class="i" style="position:absolute;width:200px;padding:4px;box-sizing:border-box"> </div>`.repeat(18)}</div>`,
        ({ queryAll }) => ({ cards: queryAll(".i"), sum: 0 }),
        (r, i) => {
            const heights = [0, 0, 0];
            for (let k = 0; k < 18; k++) {
                const card = r.cards[k];
                card.firstChild.data = TEXTS[(i + k * 3) & 7];
                const column = heights.indexOf(Math.min(...heights));
                card.style.left = (column * 220) + "px";
                card.style.top = heights[column] + "px";
                heights[column] += card.offsetHeight + 8;
            }
            r.sum = heights[0] + heights[1] * 3 + heights[2] * 7;
        },
        (r) => r.sum);

    // A widget library sets the width of each item from the width of its parent, one item at a time.
    add("storm", "any", "set-width-from-parent-loop",
        `<div id="d" style="width:800px">${`<div class="p" style="padding:0 10px"><div class="i" style="height:10px"></div></div>`.repeat(60)}</div>`,
        ({ query, queryAll }) => ({ d: query("#d"), items: queryAll(".i") }),
        (r, i) => {
            r.d.style.width = (700 + (i & 3) * 40) + "px";
            for (const item of r.items)
                item.style.width = (item.parentNode.clientWidth / 2) + "px";
        },
        (r) => r.items[59].offsetWidth);

    // A framework commits a batch of changes, and then one effect reads.
    add("storm", "any", "batch-of-writes-one-read",
        `<div id="t">${`<div class="i" style="padding:2px">${LABELS[2]}</div>`.repeat(200)}</div>`,
        ({ query, queryAll }) => ({ t: query("#t"), items: queryAll(".i") }),
        (r, i) => {
            for (let k = 0; k < 200; k += 2) {
                const item = r.items[k];
                item.firstChild.data = LABELS[(i + k) & 7];
                item.className = (i + k) & 4 ? "i hot" : "i";
                item.style.paddingLeft = ((i + k) & 7) + "px";
            }
        },
        (r) => r.t.offsetHeight);

    // Truncate each label that does not fit: compare scrollWidth and clientWidth.
    add("storm", "any", "truncation-check",
        `<div>${`<div class="i" style="width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${LABELS[2]}</div>`.repeat(40)}</div>`,
        ({ queryAll }) => ({ items: queryAll(".i"), sum: 0 }),
        (r, i) => {
            let truncated = 0;
            for (let k = 0; k < 40; k++) {
                const item = r.items[k];
                item.firstChild.data = LABELS[(i + k) & 7] + " " + LABELS[(i + k * 5) & 7];
                if (item.scrollWidth > item.clientWidth) {
                    item.title = "truncated";
                    truncated++;
                }
            }
            r.sum = truncated;
        },
        (r) => r.sum + r.items[39].scrollWidth);

    // A table with a header of its own: the widths of the header cells follow the widths of the columns.
    add("storm", "any", "sync-header-to-columns",
        `<div id="h" style="display:flex">${`<div class="c" style="box-sizing:border-box;overflow:hidden">head</div>`.repeat(6)}</div>` +
        `<table>${`<tr>${`<td>${LABELS[1]}</td>`.repeat(6)}</tr>`.repeat(20)}</table>`,
        ({ queryAll }) => ({ heads: queryAll(".c"), cells: queryAll("tr:first-child td"), all: queryAll("td") }),
        (r, i) => {
            r.all[(i * 13) % 120].firstChild.data = LABELS[i & 7];
            for (let k = 0; k < 6; k++)
                r.heads[k].style.width = r.cells[k].offsetWidth + "px";
        },
        (r) => rectSum(r.heads[5]));

    // --- Large pages ---

    function filler(count, salt) {
        let html = "";
        for (let k = 0; k < count; k++) {
            html += `<div class="section"><h2>${words(4, salt + k)}</h2><p>${words(30, salt + k * 3)}</p>` +
                `<ul>${`<li><a href="#">${words(3, salt + k)}</a> <span>${words(4, salt + k * 7)}</span></li>`.repeat(5)}</ul></div>`;
        }
        return html;
    }
    const TARGET = `<div id="t" style="width:300px;height:80px;background:#9cf"></div>`;
    const targetAndDirt = ({ query }) => ({ t: query("#t"), d: query("#d") });

    // About 15000 elements before and after the fixture.
    add("large", "moves", "large-page-earlier-height",
        `${filler(400, 1)}<div id="d" style="height:40px"></div>${TARGET}${filler(400, 2)}`,
        targetAndDirt,
        (r, i) => { r.d.style.height = (40 + (i & 3) * 10) + "px"; },
        (r) => rectSum(r.t));
    add("large", "moves", "large-page-first-box-height",
        `<div id="d" style="height:40px"></div>${filler(800, 3)}${TARGET}`,
        targetAndDirt,
        (r, i) => { r.d.style.height = (40 + (i & 3) * 10) + "px"; },
        (r) => rectSum(r.t));
    add("large", "moves", "large-page-text-reflow",
        `${filler(400, 4)}<p id="d" style="width:400px">${TEXTS[0]}</p>${TARGET}${filler(400, 5)}`,
        targetAndDirt,
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t));
    add("large", "holds", "large-page-later-text",
        `${filler(400, 6)}${TARGET}<p id="d">${TEXTS[0]}</p>${filler(400, 7)}`,
        targetAndDirt,
        (r, i) => setText(r.d, i),
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);
    add("large", "moves", "large-page-deep-text",
        `${filler(400, 8)}<div id="t">${`<div style="padding:1px">`.repeat(40)}<p id="d" style="width:300px">${TEXTS[0]}</p>${"</div>".repeat(40)}</div>${filler(400, 9)}`,
        targetAndDirt,
        (r, i) => setText(r.d, i),
        (r) => r.t.offsetHeight);
    add("large", "moves", "large-list-row-height",
        `<div>${blocks(5000, "height:20px", "row")}</div>${TARGET}`,
        ({ query, queryAll }) => ({ t: query("#t"), d: queryAll(".i")[2500] }),
        (r, i) => { r.d.style.height = (20 + (i & 3) * 4) + "px"; },
        (r) => rectSum(r.t));
    add("large", "moves", "large-flex-wrap-item-width",
        `<div style="display:flex;flex-wrap:wrap;width:880px">${blocks(3000, "width:40px;height:20px")}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[2999], d: queryAll(".i")[10] }),
        (r, i) => { r.d.style.width = (40 + (i & 3) * 30) + "px"; },
        (r) => rectSum(r.t));
    add("large", "moves", "large-table-cell-text",
        `<table>${`<tr>${`<td>${LABELS[1]}</td>`.repeat(8)}</tr>`.repeat(500)}</table>`,
        ({ queryAll }) => ({ t: queryAll("td")[3999], d: queryAll("td")[0] }),
        (r, i) => { r.d.firstChild.data = LABELS[i & 7]; },
        (r) => rectSum(r.t));
    add("large", "holds", "large-page-clean-read",
        `${filler(400, 10)}${TARGET}${filler(400, 11)}`,
        ({ query }) => ({ t: query("#t") }),
        () => {},
        (r) => rectSum(r.t));

    // --- Kinds of writes ---

    const ROWS = `<div id="list">${`<div class="item"><span>${LABELS[2]}</span> <b>${LABELS[1]}</b></div>`.repeat(60)}</div>`;
    const lastRow = ({ query, queryAll, document }) => ({ t: queryAll(".item")[59], list: query("#list"), document });

    add("write", "moves", "class-on-container",
        ROWS, lastRow,
        (r) => r.list.classList.toggle("wide"),
        (r) => rectSum(r.t));
    add("write", "moves", "class-on-body",
        ROWS, lastRow,
        (r) => r.document.body.classList.toggle("wide"),
        (r) => rectSum(r.t), undefined,
        (r) => r.document.body.classList.remove("wide"));
    add("write", "holds", "paint-only-class-on-body",
        ROWS, lastRow,
        (r) => r.document.body.classList.toggle("hot"),
        (r) => rectSum(r.t), undefined,
        (r) => r.document.body.classList.remove("hot"));
    add("write", "moves", "root-font-size",
        `<div style="font-size:1rem">${ROWS}</div>`, lastRow,
        (r, i) => { r.document.documentElement.style.fontSize = (14 + (i & 3)) + "px"; },
        (r) => rectSum(r.t), undefined,
        (r) => { r.document.documentElement.style.fontSize = ""; });
    add("write", "moves", "root-custom-property",
        `<div id="list">${`<div class="item" style="padding-top:var(--gap, 2px)">${LABELS[2]}</div>`.repeat(60)}</div>`, lastRow,
        (r, i) => r.document.documentElement.style.setProperty("--gap", (2 + (i & 3)) + "px"),
        (r) => rectSum(r.t), undefined,
        (r) => r.document.documentElement.style.removeProperty("--gap"));
    add("write", "holds", "root-custom-property-nobody-uses",
        ROWS, lastRow,
        (r, i) => r.document.documentElement.style.setProperty("--nobody-uses-this", i + "px"),
        (r) => rectSum(r.t), undefined,
        (r) => r.document.documentElement.style.removeProperty("--nobody-uses-this"));
    add("write", "moves", "insert-rule",
        ROWS,
        ({ queryAll, document }) => {
            const style = document.createElement("style");
            document.head.appendChild(style);
            return { t: queryAll(".item")[59], sheet: style.sheet, style };
        },
        (r, i) => {
            if (r.sheet.cssRules.length)
                r.sheet.deleteRule(0);
            r.sheet.insertRule(`#list .item { padding-top: ${1 + (i & 3)}px }`, 0);
        },
        (r) => rectSum(r.t), undefined,
        (r) => r.style.remove());
    add("write", "holds", "insert-rule-that-matches-nothing",
        ROWS,
        ({ queryAll, document }) => {
            const style = document.createElement("style");
            document.head.appendChild(style);
            return { t: queryAll(".item")[59], sheet: style.sheet, style };
        },
        (r, i) => {
            if (r.sheet.cssRules.length)
                r.sheet.deleteRule(0);
            r.sheet.insertRule(`.nothing-has-this-class-${i & 3} { padding-top: 9px }`, 0);
        },
        (r) => rectSum(r.t), undefined,
        (r) => r.style.remove());
    add("write", "moves", "style-element-text",
        ROWS,
        ({ queryAll, document }) => {
            const style = document.createElement("style");
            document.head.appendChild(style);
            return { t: queryAll(".item")[59], style };
        },
        (r, i) => { r.style.textContent = `#list .item { margin-top: ${i & 3}px }`; },
        (r) => rectSum(r.t), undefined,
        (r) => r.style.remove());
    add("write", "moves", "hidden-attribute",
        `<div id="d" style="height:50px"></div>${TARGET}`, targetAndDirt,
        (r, i) => { r.d.hidden = !!(i & 1); },
        (r) => rectSum(r.t));
    add("write", "moves", "details-open",
        `<details id="d"><summary>more</summary><p>${TEXTS[1]}</p></details>${TARGET}`, targetAndDirt,
        (r, i) => { r.d.open = !!(i & 1); },
        (r) => rectSum(r.t));
    add("write", "moves", "image-size-attributes",
        `<img id="d" width="100" height="40" style="display:block">${TARGET}`, targetAndDirt,
        (r, i) => { r.d.height = 40 + (i & 3) * 10; },
        (r) => rectSum(r.t));
    add("write", "holds", "input-value",
        `<input id="d" style="display:block;width:200px">${TARGET}`, targetAndDirt,
        (r, i) => { r.d.value = LABELS[i & 7]; },
        (r) => rectSum(r.t));
    add("write", "moves", "dir-attribute",
        `<div id="d" style="width:600px">${TARGET}</div>`, targetAndDirt,
        (r, i) => { r.d.dir = i & 1 ? "rtl" : "ltr"; },
        (r) => rectSum(r.t));
    add("write", "moves", "inner-html-replace",
        `<div id="d"></div>${TARGET}`, targetAndDirt,
        (r, i) => { r.d.innerHTML = `<p>${LABELS[i & 7]}</p>`.repeat(1 + (i & 3)); },
        (r) => rectSum(r.t));
    add("write", "holds", "attribute-no-rule-reads",
        ROWS, lastRow,
        (r, i) => r.list.setAttribute("aria-label", "list " + i),
        (r) => rectSum(r.t));
})();
