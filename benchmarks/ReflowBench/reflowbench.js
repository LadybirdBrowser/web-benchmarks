"use strict";

// ReflowBench: what a geometry read costs while layout is pending.
//
// Each scenario is one fixture in the middle of a realistic page, and three functions:
//
//   dirty(r, i)   one write: the i-th mutation of the fixture, which leaves layout pending
//   read(r)       one geometry read of the target, which answers a number
//   settle(r)     optional: a read of the boxes the write changed
//
// Two loops are timed for each scenario:
//
//   read    dirty(); read()            what script waits for at the read
//   flush   dirty(); read(); flush()   the same, and then every pending layout is forced
//
// An engine that answers the read without the pending layout wins the first loop only where the
// write cannot move the target, and the second loop holds it to the full cost of the layout. Each
// scenario is checked before it is timed: a read with layout pending has to answer what the same
// read answers once the layout is forced, so a stale answer fails the scenario.
//
// Each loop runs a fixed number of rounds, the same in every engine (see rounds.js), and its time is
// what the scenario reports. So an engine that is faster also finishes the suite sooner.

(function () {
    const searchParameters = new URLSearchParams(location.search);
    const numberParameter = (name, fallback) => {
        const value = Number.parseFloat(searchParameters.get(name));
        return value > 0 ? value : fallback;
    };

    const configuration = {
        name: "ReflowBench",
        iterationCount: Math.round(numberParameter("iterationCount", 1)),
        // Multiplies the rounds of every loop. The rounds themselves are in rounds.js.
        roundsScale: numberParameter("roundsScale", 1),
        // How much page surrounds the fixture: 1 is about 1500 elements.
        scale: numberParameter("scale", 1),
        only: (searchParameters.get("tests") || "").split(",").filter(Boolean),
        category: searchParameters.get("category"),
    };

    const categories = [];
    const tests = [];

    function category(id, title, blurb) {
        categories.push({ id, title, blurb });
    }

    // expect: "holds" (the write cannot move what the read answers), "moves" (it does), or "any".
    function test(definition) {
        for (const key of ["id", "category", "expect", "html", "init", "dirty", "read"]) {
            if (!(key in definition))
                throw new Error(`ReflowBench: test ${definition.id} has no ${key}`);
        }
        tests.push(definition);
    }

    // --- Text that does not depend on the test order ---

    const WORDS = ("layout pending read write style box inline block flex grid table float margin border padding " +
        "content width height viewport scroll overflow anchor baseline fragment line break wrap measure commit").split(" ");

    function words(count, salt) {
        const out = [];
        let state = (salt * 2654435761 + 12345) >>> 0;
        for (let i = 0; i < count; i++) {
            state = (state * 1664525 + 1013904223) >>> 0;
            out.push(WORDS[state % WORDS.length]);
        }
        return out.join(" ");
    }

    // Eight texts of clearly different lengths, and eight short labels of different widths.
    const TEXTS = [12, 70, 28, 95, 6, 50, 120, 36].map((count, index) => words(count, index + 1));
    const LABELS = ["a", "layout", "pending read", "wwwwwwwwwwwwwwww", "box", "inline block flex", "mm", "viewport scroll overflow anchor"];

    function rectSum(element) {
        const rect = element.getBoundingClientRect();
        return rect.left + rect.top * 3 + rect.width * 7 + rect.height * 13;
    }

    // --- The page around the fixture ---

    const ARENA_STYLE = `
        html, body { margin: 0; }
        body { font: 14px/1.4 Helvetica, Arial, sans-serif; color: #222; }
        #side { position: fixed; left: 0; top: 0; width: 200px; height: 100%; background: #eee; overflow: hidden; }
        #side a { display: block; padding: 4px 12px; }
        #main { margin-left: 220px; width: 900px; }
        .section { margin: 0 0 16px; padding: 12px; border: 1px solid #ccc; }
        .section h2 { margin: 0 0 8px; font-size: 18px; }
        .section p { margin: 0 0 8px; }
        .section ul { margin: 0 0 8px; padding-left: 20px; }
        .badge { display: inline-block; padding: 2px 8px; margin-right: 6px; border: 1px solid #99c; border-radius: 8px; }
        #stage { margin: 16px 0; }
        #stage p { margin: 0 0 8px; }
        .hot { color: #c00; background: #fee; }
        .wide .item { padding: 8px; }
        #footer { padding: 12px; }
    `;

    function sectionHTML(index) {
        let items = "";
        for (let i = 0; i < 5; i++)
            items += `<li><a href="#s${index}-${i}">${words(3, index * 31 + i)}</a> <span>${words(4, index * 17 + i)}</span></li>`;
        let badges = "";
        for (let i = 0; i < 4; i++)
            badges += `<span class="badge">${words(1, index * 7 + i)}</span>`;
        return `<div class="section"><h2>${words(4, index)}</h2><p>${words(40, index * 3)}</p>` +
            `<ul>${items}</ul><p>${words(25, index * 5)} <b>${words(2, index)}</b> <i>${words(2, index + 1)}</i></p><div>${badges}</div></div>`;
    }

    function buildArena(frame) {
        const half = Math.max(1, Math.round(30 * configuration.scale));
        let before = "";
        let after = "";
        for (let i = 0; i < half; i++) {
            before += sectionHTML(i);
            after += sectionHTML(i + half);
        }
        let side = "";
        for (let i = 0; i < 30; i++)
            side += `<a href="#n${i}">${words(2, 900 + i)}</a>`;
        const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${ARENA_STYLE}</style></head><body>` +
            `<div id="side">${side}</div><div id="main">${before}<div id="stage"></div>${after}</div>` +
            `<div id="footer">footer</div></body></html>`;
        return new Promise((resolve) => {
            frame.addEventListener("load", () => resolve(), { once: true });
            frame.srcdoc = html;
        });
    }

    // --- Timing ---

    const now = () => performance.now();

    // A garbage collection that lands in a loop of a few milliseconds can double its time. An engine that
    // lets the page ask for a collection, as Ladybird does for its tests, collects before each loop.
    const collectGarbage = window.internals && typeof window.internals.gc === "function"
        ? () => window.internals.gc()
        : typeof window.gc === "function" ? () => window.gc() : () => {};

    // Answers the time of `loop(rounds)`, in milliseconds.
    function measure(loop, rounds) {
        collectGarbage();
        const start = now();
        loop(rounds);
        return now() - start;
    }

    function runTest(definition, arena) {
        const { document: arenaDocument, stage, footer } = arena;
        const result = { id: definition.id, category: definition.category, expect: definition.expect, ok: false };
        let sink = 0;
        let refs = null;
        const started = now();
        try {
            arena.window.scrollTo(0, 0);
            stage.innerHTML = typeof definition.html === "function" ? definition.html() : definition.html;
            const query = (selector) => stage.querySelector(selector);
            const queryAll = (selector) => Array.from(stage.querySelectorAll(selector));
            refs = definition.init({ query, queryAll, stage, document: arenaDocument, window: arena.window }) || {};

            // Forces every pending layout: the boxes the write changed, the fixture, and the end of the page,
            // which everything in flow before it places.
            const flush = () => {
                let sum = definition.settle ? definition.settle(refs) : 0;
                sum += stage.offsetHeight + footer.getBoundingClientRect().top;
                return sum;
            };
            flush();

            // Check: a read with layout pending answers what it answers once the layout is forced.
            let iteration = 0;
            const answers = new Set();
            for (let round = 0; round < 4; round++) {
                definition.dirty(refs, iteration++);
                const pending = definition.read(refs);
                flush();
                const settled = definition.read(refs);
                if (pending !== settled)
                    throw new Error(`stale read: answered ${pending} with layout pending, ${settled} once it was forced`);
                if (!Number.isFinite(settled))
                    throw new Error(`the read answered ${settled}`);
                answers.add(settled);
            }
            if (definition.expect === "holds" && answers.size !== 1)
                throw new Error(`the write moved the read: ${Array.from(answers).join(", ")}`);
            if (definition.expect === "moves" && answers.size < 2)
                throw new Error("the write never moved the read");

            // A scenario that is not in the table yet runs the rounds of a middling one.
            const rounds = (window.ReflowBench.rounds || {})[`${definition.category}/${definition.id}`] || [100, 100];
            const readRounds = Math.max(1, Math.round(rounds[0] * configuration.roundsScale));
            const flushRounds = Math.max(1, Math.round(rounds[1] * configuration.roundsScale));
            result.checkMilliseconds = now() - started;
            const read = measure((count) => {
                for (let k = 0; k < count; k++) {
                    definition.dirty(refs, iteration++);
                    sink += definition.read(refs);
                }
            }, readRounds);
            flush();
            const flushed = measure((count) => {
                for (let k = 0; k < count; k++) {
                    definition.dirty(refs, iteration++);
                    sink += definition.read(refs);
                    sink += flush();
                }
            }, flushRounds);
            result.readRounds = readRounds;
            result.flushRounds = flushRounds;
            result.readMilliseconds = read;
            result.flushMilliseconds = flushed;
            // The time of one round, for the tables.
            result.readMicroseconds = read * 1000 / readRounds;
            result.flushMicroseconds = flushed * 1000 / flushRounds;
            result.ok = true;
        } catch (error) {
            result.error = String(error && error.message || error);
        }
        if (refs && definition.done)
            definition.done(refs);
        stage.textContent = "";
        result.sink = sink;
        return result;
    }

    function geometricMean(values) {
        if (!values.length)
            return NaN;
        let sum = 0;
        for (const value of values)
            sum += Math.log(Math.max(value, 1e-3));
        return Math.exp(sum / values.length);
    }

    function post(path, body) {
        // A page opened from a file or a plain web server has no runner to post to.
        return fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json;charset=UTF-8" },
            body: JSON.stringify(body),
        }).catch(() => {});
    }

    async function run(hooks) {
        const selected = tests.filter((definition) =>
            (!configuration.only.length || configuration.only.includes(definition.id)) &&
            (!configuration.category || configuration.category === definition.category));
        const frame = document.querySelector("#arena");
        const iterations = [];
        for (let iteration = 0; iteration < configuration.iterationCount; iteration++) {
            await buildArena(frame);
            const arenaDocument = frame.contentDocument;
            const arena = {
                document: arenaDocument,
                window: frame.contentWindow,
                stage: arenaDocument.querySelector("#stage"),
                footer: arenaDocument.querySelector("#footer"),
            };
            const started = now();
            const results = [];
            // Where the time of the run goes beside the timed loops: in the runner's messages, and in the
            // set-up and the check of each scenario.
            let postMilliseconds = 0;
            // The runner hears of each category, not of each scenario: a message takes about as long as a
            // scenario's loops do, and the runner only needs to know that the run goes on.
            const tell = async (path, categoryId) => {
                const posted = now();
                await post(path, { benchmark: configuration.name, suite: categoryId, test: "scenarios" });
                postMilliseconds += now() - posted;
            };
            let currentCategory = null;
            for (const definition of selected) {
                if (definition.category !== currentCategory) {
                    if (currentCategory !== null)
                        await tell("/TestComplete", currentCategory);
                    currentCategory = definition.category;
                    await tell("/TestStarting", currentCategory);
                }
                const result = runTest(definition, arena);
                results.push(result);
                if (hooks && hooks.onResult)
                    hooks.onResult(result, iteration);
            }
            if (currentCategory !== null)
                await tell("/TestComplete", currentCategory);
            const passed = results.filter((result) => result.ok);
            const summary = {
                benchmark: configuration.name,
                userAgent: navigator.userAgent,
                scale: configuration.scale,
                elements: arenaDocument.querySelectorAll("*").length,
                wallMilliseconds: now() - started,
                postMilliseconds,
                checkMilliseconds: results.reduce((sum, result) => sum + (result.checkMilliseconds || 0), 0),
                timedMilliseconds: passed.reduce((sum, result) => sum + result.readMilliseconds + result.flushMilliseconds, 0),
                readGeomeanMicroseconds: geometricMean(passed.map((result) => result.readMicroseconds)),
                flushGeomeanMicroseconds: geometricMean(passed.map((result) => result.flushMicroseconds)),
                failed: results.filter((result) => !result.ok).map((result) => ({ id: result.id, error: result.error })),
                results,
            };
            iterations.push(summary);

            // The runner's unit is milliseconds: each test reports the time of its rounds.
            const suites = {};
            let total = 0;
            for (const result of passed) {
                const suite = suites[result.category] || (suites[result.category] = { total: 0, tests: {} });
                suite.tests[result.id] = { total: result.readMilliseconds };
                suite.tests[`${result.id}+flush`] = { total: result.flushMilliseconds };
                suite.total += result.readMilliseconds + result.flushMilliseconds;
                total += result.readMilliseconds + result.flushMilliseconds;
            }
            await post("/IterationComplete", { benchmark: configuration.name, results: { total, tests: suites, detail: summary } });
        }
        window.REFLOWBENCH_RESULTS = iterations;
        if (hooks && hooks.onDone)
            hooks.onDone(iterations);
        await post("/BenchmarkComplete", { benchmark: configuration.name });
        return iterations;
    }

    window.ReflowBench = { category, test, run, words, rectSum, TEXTS, LABELS, configuration, categories, tests };
})();
