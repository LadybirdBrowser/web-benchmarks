"use strict";

// Writes in one part of a page and reads in another part that the write cannot reach: a widget that
// nothing changed in, a float, an absolutely positioned box, a box before the change. The boxes that
// are read take their sizes from their contents, from flex, grid and table layout, or from insets, so
// their styles alone do not say that they hold.

(function () {
    const { category, test, rectSum, TEXTS, LABELS } = ReflowBench;

    category("island", "Islands", "The write is in another part of the page than the box that is read.");

    const setText = (element, i) => { element.firstChild.data = TEXTS[i & 7]; };
    const size = (element) => element.offsetWidth + element.offsetHeight * 3;
    const DIRT = `<p id="d">${TEXTS[0]}</p>`;

    function add(id, html, init, dirty, read, settle) {
        test({ id, category: "island", expect: "holds", html, init, dirty, read, settle });
    }

    const targetAndDirt = ({ query }) => ({ t: query("#t"), d: query("#d") });
    const textDirt = (r, i) => setText(r.d, i);
    const dirtHeight = (r) => r.d.offsetHeight;

    // A widget and a paragraph that changes, with the widget read by size or by rect. With `before`, the
    // paragraph comes first, which moves the widget but leaves its size.
    function widget(id, html, read, before) {
        add(id, before ? DIRT + html : html + DIRT, targetAndDirt, textDirt, read, dirtHeight);
    }

    const flexRow = `<div style="display:flex;gap:8px;align-items:center">` +
        `<div style="padding:4px">${LABELS[1]}</div><div id="t" style="flex:1;padding:4px">${LABELS[2]}</div><div style="padding:4px">${LABELS[3]}</div></div>`;
    widget("flex-item-later-text-size", flexRow, (r) => size(r.t));
    widget("flex-item-later-text-rect", flexRow, (r) => rectSum(r.t));
    widget("flex-item-earlier-text-size", flexRow, (r) => size(r.t), true);

    const grid = `<div style="display:grid;grid-template-columns:auto 1fr auto;gap:4px">` +
        `${`<div>${LABELS[1]}</div>`.repeat(4)}<div id="t">${LABELS[2]}</div>${`<div>${LABELS[3]}</div>`.repeat(4)}</div>`;
    widget("grid-item-later-text-size", grid, (r) => size(r.t));
    widget("grid-item-later-text-rect", grid, (r) => rectSum(r.t));
    widget("grid-item-earlier-text-size", grid, (r) => size(r.t), true);

    const table = `<table>${`<tr><td>${LABELS[1]}</td><td>${LABELS[2]}</td><td>${LABELS[3]}</td></tr>`.repeat(3)}` +
        `<tr><td>${LABELS[1]}</td><td id="t">${LABELS[4]}</td><td>${LABELS[3]}</td></tr></table>`;
    widget("table-cell-later-text-size", table, (r) => size(r.t));
    widget("table-cell-earlier-text-size", table, (r) => size(r.t), true);

    const nested = `<div style="display:flex;flex-direction:column;gap:4px"><div style="display:flex;gap:4px">` +
        `<div style="display:grid;grid-template-columns:auto auto"><div style="display:flex"><span>${LABELS[1]}</span>` +
        `<span id="t" style="display:inline-flex;padding:2px">${LABELS[2]}</span></div><div>${LABELS[3]}</div></div>` +
        `<div>${LABELS[4]}</div></div><div>${LABELS[5]}</div></div>`;
    widget("nested-flex-grid-later-text-size", nested, (r) => size(r.t));
    widget("nested-flex-grid-later-text-rect", nested, (r) => rectSum(r.t));
    widget("nested-flex-grid-earlier-text-size", nested, (r) => size(r.t), true);

    const chips = `<div style="display:flow-root">${`<span style="display:inline-block;padding:2px 6px;margin:2px">${LABELS[1]}</span>`.repeat(6)}` +
        `<span id="t" style="display:inline-block;padding:2px 6px;margin:2px">${LABELS[2]}</span></div>`;
    widget("inline-block-chip-later-text-size", chips, (r) => size(r.t));
    widget("inline-block-chip-later-text-rect", chips, (r) => rectSum(r.t));

    const card = `<div id="t" style="width:400px;padding:8px;border:1px solid #888"><h3>${LABELS[1]}</h3><p>${TEXTS[3]}</p></div>`;
    widget("auto-height-card-later-text-size", card, (r) => size(r.t));
    widget("auto-height-card-later-text-rect", card, (r) => rectSum(r.t));
    widget("auto-height-card-earlier-text-size", card, (r) => size(r.t), true);

    const flowRootCard = `<div id="t" style="display:flow-root;width:400px"><div style="float:left;width:40px;height:40px"></div><p>${TEXTS[3]}</p></div>`;
    widget("flow-root-card-later-text-size", flowRootCard, (r) => size(r.t));
    widget("flow-root-card-earlier-text-size", flowRootCard, (r) => size(r.t), true);

    const scroller = `<div style="overflow:auto;height:120px"><div style="display:flex"><div id="t">${LABELS[2]}</div><div>${LABELS[3]}</div></div>` +
        `${"<div>line</div>".repeat(20)}</div>`;
    widget("scroller-contents-later-text-size", scroller, (r) => size(r.t));
    widget("scroller-contents-earlier-text-size", scroller, (r) => size(r.t), true);

    // An application shell: the navigation is read while the article changes.
    add("sidebar-nav-article-text",
        `<div style="display:flow-root"><div style="float:left;width:180px"><div style="display:flex;flex-direction:column;gap:2px">` +
        `${`<a class="n" style="display:flex;padding:4px"><span>${LABELS[1]}</span></a>`.repeat(8)}</div></div>` +
        `<div style="margin-left:190px"><p id="d">${TEXTS[0]}</p></div></div>`,
        ({ query, queryAll }) => ({ t: queryAll(".n")[5], d: query("#d") }),
        textDirt,
        (r) => size(r.t) + size(r.t.firstChild),
        dirtHeight);

    add("list-early-row-later-row-text-rect",
        `<div>${`<div class="i" style="padding:2px">${LABELS[1]}</div>`.repeat(60)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".i")[5], d: queryAll(".i")[40] }),
        textDirt,
        (r) => rectSum(r.t),
        dirtHeight);

    add("list-flex-row-other-row-text-size",
        `<div>${`<div class="i" style="display:flex;gap:4px"><span>${LABELS[1]}</span><span class="x" style="flex:1">${LABELS[2]}</span></div>`.repeat(60)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".x")[50], d: queryAll(".x")[10] }),
        textDirt,
        (r) => size(r.t),
        dirtHeight);

    // --- Floats ---

    add("float-fixed-size-beside-text",
        `<div style="display:flow-root"><div id="t" style="float:left;width:120px;height:80px;background:#9cf"></div>${DIRT}</div>`,
        targetAndDirt, textDirt,
        (r) => size(r.t),
        dirtHeight);

    add("float-fixed-width-contents-beside-text",
        `<div style="display:flow-root"><div style="float:right;width:200px"><div style="display:flex"><div id="t" style="flex:1">${LABELS[2]}</div>` +
        `<div>${LABELS[3]}</div></div><p>${TEXTS[2]}</p></div>${DIRT}</div>`,
        targetAndDirt, textDirt,
        (r) => size(r.t),
        dirtHeight);

    add("float-fixed-size-inside-text",
        `<div style="display:flow-root"><div id="t" style="float:left;width:200px;height:80px;overflow:hidden"><p id="d" style="margin:0">${TEXTS[0]}</p></div><p>${TEXTS[1]}</p></div>`,
        targetAndDirt, textDirt,
        (r) => size(r.t),
        dirtHeight);

    add("float-fixed-width-columns-other-column-text",
        `<div style="display:flow-root">${`<div class="c" style="float:left;width:180px;margin-right:8px"><p>${TEXTS[2]}</p></div>`.repeat(4)}</div>`,
        ({ queryAll }) => ({ t: queryAll(".c")[0], d: queryAll(".c p")[3] }),
        textDirt,
        (r) => size(r.t),
        dirtHeight);

    // --- Absolutely positioned boxes ---

    const stage = (inside) => `<div style="position:relative;height:200px"><p id="d" style="margin:0">${TEXTS[0]}</p>${inside}</div>`;

    add("abspos-fixed-size-stage-text-size",
        stage(`<div id="t" style="position:absolute;left:20px;top:60px;width:160px;height:40px"></div>`),
        targetAndDirt, textDirt,
        (r) => size(r.t),
        dirtHeight);

    add("abspos-fixed-size-stage-text-rect",
        stage(`<div id="t" style="position:absolute;left:20px;top:60px;width:160px;height:40px"></div>`),
        targetAndDirt, textDirt,
        (r) => rectSum(r.t),
        dirtHeight);

    add("abspos-fit-content-stage-text-size",
        stage(`<div id="t" style="position:absolute;left:20px;top:60px;padding:4px;white-space:nowrap">${LABELS[3]}</div>`),
        targetAndDirt, textDirt,
        (r) => size(r.t),
        dirtHeight);

    add("abspos-fit-content-stage-text-rect",
        stage(`<div id="t" style="position:absolute;left:20px;top:60px;padding:4px;white-space:nowrap">${LABELS[3]}</div>`),
        targetAndDirt, textDirt,
        (r) => rectSum(r.t),
        dirtHeight);

    add("abspos-between-insets-stage-text-size",
        stage(`<div id="t" style="position:absolute;left:10px;right:10px;top:60px;height:40px"></div>`),
        targetAndDirt, textDirt,
        (r) => size(r.t),
        dirtHeight);

    add("abspos-menu-item-stage-text-rect",
        stage(`<div style="position:absolute;left:20px;top:40px;width:200px"><div style="display:flex;flex-direction:column">` +
            `${`<div class="m" style="display:flex;padding:4px"><span style="flex:1">${LABELS[1]}</span><span>x</span></div>`.repeat(6)}</div></div>`),
        ({ query, queryAll }) => ({ t: queryAll(".m")[4], d: query("#d") }),
        textDirt,
        (r) => rectSum(r.t),
        dirtHeight);

    add("abspos-fixed-size-inside-text",
        stage(`<div id="t" style="position:absolute;left:20px;top:60px;width:200px;height:60px;overflow:hidden"><span id="e">${TEXTS[0]}</span></div>`),
        ({ query }) => ({ t: query("#t"), d: query("#e") }),
        textDirt,
        (r) => rectSum(r.t),
        (r) => r.d.offsetHeight);

    add("fixed-header-item-page-text-rect",
        `<div style="position:fixed;left:0;top:0;width:100%;height:40px;display:flex;gap:8px;align-items:center">` +
        `<div>${LABELS[1]}</div><div id="t" style="flex:1">${LABELS[2]}</div><div>${LABELS[3]}</div></div>${DIRT}`,
        targetAndDirt, textDirt,
        (r) => rectSum(r.t),
        dirtHeight);

    add("fixed-dialog-button-page-text-rect",
        `${DIRT}<div style="position:fixed;left:100px;top:80px;width:320px;padding:16px;background:#fff;border:1px solid #888">` +
        `<p>${TEXTS[2]}</p><div style="display:flex;justify-content:flex-end;gap:8px"><button>${LABELS[1]}</button><button id="t">${LABELS[2]}</button></div></div>`,
        targetAndDirt, textDirt,
        (r) => rectSum(r.t),
        dirtHeight);

    add("fixed-dialog-button-page-append-size",
        `<ul id="d">${"<li>item</li>".repeat(10)}</ul><div style="position:fixed;left:100px;top:80px;width:320px;padding:16px">` +
        `<p>${TEXTS[2]}</p><div style="display:flex;gap:8px"><button>${LABELS[1]}</button><button id="t">${LABELS[2]}</button></div></div>`,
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
        (r) => size(r.t),
        dirtHeight);

    // --- Many widgets ---

    // A dashboard of cards laid out by flex. One card gets new text, and then every other card is measured.
    add("dashboard-one-card-text-measure-others",
        `<div>${(`<div class="card" style="display:flex;gap:8px;margin:4px 0"><div class="v" style="flex:1">${LABELS[1]}</div>` +
            `<div class="u">${LABELS[2]}</div></div>`).repeat(12)}</div>`,
        ({ queryAll }) => ({ values: queryAll(".v"), units: queryAll(".u"), changed: 0 }),
        (r, i) => {
            r.changed = i % 12;
            r.values[r.changed].firstChild.data = LABELS[i & 7];
        },
        (r) => {
            let sum = 0;
            for (let k = 0; k < 12; k++) {
                if (k !== r.changed)
                    sum += r.units[k].offsetWidth + r.units[k].offsetHeight;
            }
            return sum;
        },
        (r) => r.values[r.changed].offsetHeight);

    // A form: typing in one field updates a counter far below, and the fields above are measured.
    add("form-fields-counter-text-rects",
        `<div>${(`<label class="f" style="display:flex;gap:8px;margin:4px 0"><span style="width:120px">${LABELS[1]}</span>` +
            `<input style="flex:1"></label>`).repeat(8)}<div id="d">${LABELS[0]}</div></div>`,
        ({ query, queryAll }) => ({ fields: queryAll(".f input"), d: query("#d") }),
        (r, i) => { r.d.firstChild.data = LABELS[i & 7]; },
        (r) => {
            let sum = 0;
            for (let k = 0; k < 8; k++)
                sum += rectSum(r.fields[k]);
            return sum;
        },
        dirtHeight);
})();
