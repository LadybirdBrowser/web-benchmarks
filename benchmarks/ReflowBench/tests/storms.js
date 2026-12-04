"use strict";

// Loops that interleave many writes and reads, as application code does, and reads of a page with
// nothing pending. In a storm, one round of the timed loop is the whole inner loop.

(function () {
    const { category, test, rectSum, TEXTS, LABELS } = ReflowBench;

    category("storm", "Read and write storms", "Many writes and reads interleaved in one task.");
    category("clean", "Clean reads", "Nothing is pending, or the write changes nothing.");

    function add(categoryId, expect, id, html, init, dirty, read, settle) {
        test({ id, category: categoryId, expect, html, init, dirty, read, settle });
    }

    const blocks = (count, style) => `<div class="i" style="${style}"></div>`.repeat(count);

    // --- Storms ---

    // The classic layout thrash: each row's write is followed by a read the write moved.
    add("storm", "moves", "thrash-rows",
        blocks(30, "height:20px"),
        ({ queryAll }) => ({ rows: queryAll(".i"), sum: 0 }),
        (r, i) => {
            let sum = 0;
            for (let k = 0; k < 30; k++) {
                r.rows[k].style.height = (20 + ((i + k) % 3) * 4) + "px";
                sum += r.rows[(k + 1) % 30].offsetTop;
            }
            r.sum = sum;
        },
        (r) => r.sum + rectSum(r.rows[29]));

    // The same loop over boxes that keep their sizes: no read needs the layout the writes leave pending.
    add("storm", "holds", "thrash-fixed-cards",
        `<div class="i" style="display:inline-block;width:100px;height:40px;overflow:hidden;vertical-align:top"><span>${LABELS[1]}</span></div>`.repeat(30),
        ({ queryAll }) => ({ cards: queryAll(".i"), labels: queryAll(".i span"), sum: 0 }),
        (r, i) => {
            let sum = 0;
            for (let k = 0; k < 30; k++) {
                r.labels[k].firstChild.data = LABELS[(i + k) & 7];
                sum += r.cards[k].offsetWidth;
            }
            r.sum = sum;
        },
        (r) => r.sum + rectSum(r.cards[29]),
        (r) => r.labels[0].offsetWidth);

    add("storm", "moves", "one-write-hundred-reads",
        `<div id="d" style="height:40px"></div>${blocks(100, "height:12px")}`,
        ({ query, queryAll }) => ({ d: query("#d"), rows: queryAll(".i") }),
        (r, i) => { r.d.style.height = (40 + (i & 3) * 10) + "px"; },
        (r) => {
            let sum = 0;
            for (let k = 0; k < 100; k++)
                sum += r.rows[k].getBoundingClientRect().top;
            return sum;
        });

    add("storm", "any", "fifty-writes-one-read",
        `<div id="t" style="width:600px">${`<span class="i" style="display:inline-block;padding:2px 6px">${LABELS[1]}</span> `.repeat(50)}</div>`,
        ({ query, queryAll }) => ({ t: query("#t"), labels: queryAll(".i") }),
        (r, i) => {
            for (let k = 0; k < 50; k++)
                r.labels[k].firstChild.data = LABELS[(i + k) & 7];
        },
        (r) => r.t.offsetHeight + rectSum(r.labels[49]));

    // A page of chart widgets. Each pointer move updates one widget's tooltip and legend, reads its
    // canvas, then measures the tooltip to keep it inside the widget.
    add("storm", "any", "dashboard-pointer-move",
        (`<div class="w" style="display:inline-block;position:relative;width:280px;height:180px;margin:4px;vertical-align:top">` +
            `<div style="height:24px;overflow:hidden">chart <span class="legend">0</span></div>` +
            `<canvas width="260" height="120" style="display:block;width:260px;height:120px"></canvas>` +
            `<div class="tip" style="position:absolute;left:0;top:30px;padding:2px 6px;background:#333;color:#fff;white-space:nowrap">0</div></div>`).repeat(12),
        ({ queryAll }) => ({ canvases: queryAll("canvas"), tips: queryAll(".tip"), legends: queryAll(".legend"), current: 0, sum: 0 }),
        (r, i) => {
            const index = i % 12;
            const tip = r.tips[index];
            r.current = index;
            r.legends[index].firstChild.data = String(i * 37 % 1000);
            tip.firstChild.data = "value " + (i * 13 % 1000);
            const rect = r.canvases[index].getBoundingClientRect();
            const x = i * 7 % 260;
            tip.style.left = Math.min(x, 280 - tip.offsetWidth) + "px";
            tip.style.top = (30 + i * 5 % 100) + "px";
            r.sum = rect.width + rect.height;
        },
        (r) => r.sum + rectSum(r.canvases[r.current]),
        (r) => r.tips[r.current].offsetWidth);

    // A virtual list recycles its rows: every row gets a new place, one row gets new text.
    add("storm", "moves", "virtual-list-scroll",
        `<div id="s" style="overflow:auto;width:400px;height:300px"><div id="z" style="position:relative;height:20000px">` +
        `${`<div class="i" style="position:absolute;left:0;top:0;width:100%;height:24px">row</div>`.repeat(20)}</div></div>`,
        ({ query, queryAll }) => ({ s: query("#s"), z: query("#z"), rows: queryAll(".i") }),
        (r, i) => {
            const base = i % 500;
            for (let k = 0; k < 20; k++)
                r.rows[k].style.top = ((base + k) * 24) + "px";
            r.rows[i % 20].firstChild.data = "row " + base;
        },
        (r) => r.s.clientHeight + r.z.offsetHeight + r.rows[0].offsetTop);

    // A sortable list moves its placeholder, then hit tests the pointer against every item.
    add("storm", "moves", "sortable-placeholder",
        `<div id="d">${blocks(20, "height:24px;margin:2px 0")}<div id="p" style="height:24px;margin:2px 0;background:#ddd"></div></div>`,
        ({ query, queryAll }) => ({ d: query("#d"), p: query("#p"), items: queryAll(".i") }),
        (r, i) => r.d.insertBefore(r.p, r.items[i * 7 % 20]),
        (r) => {
            let sum = 0;
            for (let k = 0; k < 20; k++)
                sum += r.items[k].getBoundingClientRect().top;
            return sum;
        });

    add("storm", "moves", "accordion",
        `<div class="h" style="height:24px">head</div><div class="b" style="display:none;height:60px">${LABELS[2]}</div>`.repeat(10),
        ({ queryAll }) => ({ heads: queryAll(".h"), bodies: queryAll(".b"), open: 0 }),
        (r, i) => {
            r.bodies[r.open].style.display = "none";
            r.open = i * 3 % 10;
            r.bodies[r.open].style.display = "block";
        },
        (r) => {
            let sum = 0;
            for (let k = 0; k < 10; k++)
                sum += r.heads[k].getBoundingClientRect().top * (k + 1);
            return sum;
        });

    // Equal-height columns: clear the heights, read every column, write the tallest back.
    add("storm", "any", "equal-height-columns",
        `<div style="width:780px">${`<div class="i" style="float:left;width:120px;margin-right:8px"><p>${TEXTS[2]}</p></div>`.repeat(6)}<div style="clear:both"></div></div>`,
        ({ queryAll }) => ({ columns: queryAll(".i"), texts: queryAll(".i p") }),
        (r, i) => {
            r.texts[i % 6].firstChild.data = TEXTS[i & 7];
            for (let k = 0; k < 6; k++)
                r.columns[k].style.height = "";
            let tallest = 0;
            for (let k = 0; k < 6; k++)
                tallest = Math.max(tallest, r.columns[k].offsetHeight);
            for (let k = 0; k < 6; k++)
                r.columns[k].style.height = tallest + "px";
        },
        (r) => rectSum(r.columns[5]));

    // --- Clean reads ---

    add("clean", "holds", "clean-rects",
        blocks(50, "height:12px"),
        ({ queryAll }) => ({ rows: queryAll(".i") }),
        () => {},
        (r) => {
            let sum = 0;
            for (let k = 0; k < 50; k++)
                sum += r.rows[k].getBoundingClientRect().top;
            return sum;
        });

    add("clean", "holds", "clean-offsets",
        blocks(50, "height:12px"),
        ({ queryAll }) => ({ rows: queryAll(".i") }),
        () => {},
        (r) => {
            let sum = 0;
            for (let k = 0; k < 50; k++) {
                const row = r.rows[k];
                sum += row.offsetWidth + row.offsetHeight + row.offsetTop + row.offsetLeft;
            }
            return sum;
        });

    add("clean", "holds", "clean-client-and-scroll",
        blocks(20, "height:12px;overflow:hidden"),
        ({ queryAll }) => ({ rows: queryAll(".i") }),
        () => {},
        (r) => {
            let sum = 0;
            for (let k = 0; k < 20; k++) {
                const row = r.rows[k];
                sum += row.clientWidth + row.clientHeight + row.scrollWidth + row.scrollHeight;
            }
            return sum;
        });

    const TARGET = `<div id="t" style="width:300px;height:80px;background:#9cf"></div>`;
    const targetAndDirt = ({ query }) => ({ t: query("#t"), d: query("#d") });

    add("clean", "holds", "same-inline-style",
        TARGET,
        ({ query }) => ({ t: query("#t") }),
        (r) => { r.t.style.width = "300px"; },
        (r) => rectSum(r.t));

    add("clean", "holds", "data-attribute",
        `<div id="d" style="height:40px"></div>${TARGET}`,
        targetAndDirt,
        (r, i) => { r.d.dataset.n = i; },
        (r) => rectSum(r.t));

    add("clean", "holds", "unmatched-class",
        `<div id="d" style="height:40px"></div>${TARGET}`,
        targetAndDirt,
        (r) => r.d.classList.toggle("no-rule-names-this"),
        (r) => rectSum(r.t));

    add("clean", "holds", "same-text",
        `<p id="d">${TEXTS[0]}</p>${TARGET}`,
        targetAndDirt,
        (r) => { r.d.firstChild.data = TEXTS[0]; },
        (r) => rectSum(r.t));
})();
