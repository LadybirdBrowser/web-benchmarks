"use strict";

// The page side of ResizeBench. It is the first script of every workload, so that its resize listener runs before
// any listener of the page.
//
// One step is one new size of the window. Its time starts at the resize event and ends when the rendering update that
// delivered the event is over: in the first task after the update, once a read has forced whatever layout is still
// pending. The next frame is added to it, for pages that finish their work there. The wait for the display between the
// two frames is not.

(function () {
    const now = () => performance.now();
    const wallClock = () => performance.timeOrigin + performance.now();

    const channel = new MessageChannel();
    const tasks = [];
    channel.port1.onmessage = () => tasks.shift()();

    // Runs the callback in a task after the rendering update that the caller's animation frame callback is a part of.
    function afterFrame(callback) {
        tasks.push(callback);
        channel.port2.postMessage(0);
    }

    const frame = () => new Promise((resolve) => requestAnimationFrame(() => afterFrame(resolve)));
    const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

    let sink = 0;
    function flush() {
        const root = document.documentElement;
        sink += root.getBoundingClientRect().height + root.scrollHeight;
    }

    let records = [];
    let isDragging = false;
    let onRecord = null;

    addEventListener("resize", () => {
        const start = now();
        const record = { width: innerWidth, height: innerHeight, milliseconds: 0, at: 0 };
        requestAnimationFrame(() => afterFrame(() => {
            flush();
            record.milliseconds = now() - start;
            record.at = wallClock();
            if (isDragging) {
                records.push(record);
                return;
            }
            requestAnimationFrame(() => {
                const secondStart = now();
                afterFrame(() => {
                    flush();
                    record.milliseconds += now() - secondStart;
                    records.push(record);
                    if (onRecord)
                        onRecord(record);
                });
            });
        }));
    });

    // Resolves with the record of the step to this size, or with null if the page never got it.
    async function step(width, height) {
        const deadline = now() + 5000;
        for (;;) {
            const index = records.findIndex((record) => record.width === width && record.height === height);
            if (index >= 0) {
                const record = records[index];
                records = [];
                return record;
            }
            if (now() > deadline)
                return null;
            await new Promise((resolve) => {
                const timer = setTimeout(resolve, 250);
                onRecord = () => {
                    clearTimeout(timer);
                    resolve();
                };
            });
            onRecord = null;
        }
    }

    async function ready(scroll) {
        if (document.readyState !== "complete")
            await new Promise((resolve) => addEventListener("load", resolve, { once: true }));
        await document.fonts.ready;
        flush();
        if (scroll)
            window.scrollTo({ top: scroll * (document.documentElement.scrollHeight - innerHeight), behavior: "instant" });
        await frame();
        records = [];
        return {
            userAgent: navigator.userAgent,
            elements: document.querySelectorAll("*").length,
            contentHeight: document.documentElement.scrollHeight,
            devicePixelRatio,
            visible: document.visibilityState,
        };
    }

    function beginDrag() {
        records = [];
        isDragging = true;
        return wallClock();
    }

    async function endDrag() {
        await frame();
        await frame();
        isDragging = false;
        const result = records;
        records = [];
        return result;
    }

    // --- The check ---

    function geometry() {
        const boxes = [];
        const unchecked = new Set();
        for (const element of document.body.querySelectorAll("*")) {
            if (unchecked.has(element.parentElement) || element.hasAttribute("data-unchecked")) {
                unchecked.add(element);
                continue;
            }
            if (element instanceof HTMLElement)
                boxes.push([element, element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight]);
        }
        return boxes;
    }

    function describe(element) {
        const classes = element.getAttribute("class");
        return element.localName + (element.id ? `#${element.id}` : "") + (classes ? `.${classes.trim().split(/\s+/).join(".")}` : "");
    }

    // Engines keep fractions of pixels and balance columns in steps, and both can depend on the layout before. More than
    // this is a wrong layout.
    const TOLERANCE = 8;

    // The layout that many small resizes led to has to be the layout that the same page gets from nothing. Taking the
    // whole page out of the box tree and putting it back gives the second one.
    async function check() {
        await sleep(200);
        await frame();
        const [x, y] = [scrollX, scrollY];
        const resized = geometry();
        const root = document.documentElement;
        root.style.display = "none";
        flush();
        root.style.display = "";
        flush();
        window.scrollTo({ left: x, top: y, behavior: "instant" });
        await frame();
        await sleep(200);
        await frame();
        const rebuilt = geometry();
        if (resized.length !== rebuilt.length)
            return { error: `${resized.length} boxes after resizing, ${rebuilt.length} from nothing` };
        let wrong = 0;
        let largest = 0;
        let worst = null;
        for (let i = 0; i < resized.length; i++) {
            const difference = Math.max(...resized[i].slice(1).map((value, k) => Math.abs(value - rebuilt[i][k + 1])));
            if (!difference)
                continue;
            wrong++;
            if (difference <= largest)
                continue;
            largest = difference;
            worst = `${describe(resized[i][0])} is at ${resized[i].slice(1).join(",")} and should be at ${rebuilt[i].slice(1).join(",")}`;
        }
        if (!wrong)
            return null;
        const message = `${wrong} of ${resized.length} boxes are off after resizing (left,top,width,height): ${worst}`;
        return largest > TOLERANCE ? { error: message } : { note: message };
    }

    const commands = { step, ready, beginDrag, endDrag, check, size: () => [innerWidth, innerHeight] };

    // Every protocol can carry a string, so commands take and answer JSON.
    async function command(name, argumentsText) {
        return JSON.stringify(await commands[name](...JSON.parse(argumentsText)) ?? null);
    }

    window.ResizeBench = { command };

    // --- For a person who drags the window ---

    if (new URLSearchParams(location.search).has("hud")) {
        addEventListener("load", () => {
            const hud = document.createElement("output");
            hud.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:8px;bottom:8px;width:230px;padding:8px;" +
                "font:12px/1.4 monospace;white-space:pre;color:#fff;background:#000c;border-radius:6px;pointer-events:none";
            document.documentElement.appendChild(hud);
            const recent = [];
            isDragging = true;
            setInterval(() => {
                recent.push(...records.splice(0));
                recent.splice(0, Math.max(0, recent.length - 120));
                if (!recent.length) {
                    hud.textContent = "Drag the edge of the window";
                    return;
                }
                const last = recent[recent.length - 1];
                const sorted = recent.map((record) => record.milliseconds).sort((a, b) => a - b);
                const part = recent.filter((record) => record.at > last.at - 1000);
                const seconds = (last.at - part[0].at) / 1000;
                hud.textContent = `${last.width} x ${last.height}\n` +
                    `last    ${last.milliseconds.toFixed(1)} ms\n` +
                    `median  ${sorted[sorted.length >> 1].toFixed(1)} ms\n` +
                    `worst   ${sorted[sorted.length - 1].toFixed(1)} ms\n` +
                    `frames  ${seconds > 0 ? ((part.length - 1) / seconds).toFixed(0) : "-"} per second`;
            }, 200);
        });
    }
})();
