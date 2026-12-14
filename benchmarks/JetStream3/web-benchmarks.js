// Reports the progress and results of a JetStream 3 run to the web-benchmarks runner (run.py).
//
// The runner passes iterationCount, which JetStream reads as the number of iterations of each workload. Here it counts
// runs of the whole suite instead, one page load each, so the workloads keep their default iteration counts.
(() => {
    const BENCHMARK = "JetStream3";

    const pageParams = new URLSearchParams(globalThis.location.search);
    const iterationCount = Math.max(1, parseInt(pageParams.get("iterationCount") || "1", 10));
    const iteration = Math.max(1, parseInt(pageParams.get("iteration") || "1", 10));

    const jetStreamParams = new URLSearchParams(pageParams);
    jetStreamParams.delete("iterationCount");
    jetStreamParams.delete("iteration");
    jetStreamParams.set("startAutomatically", "true");
    globalThis.JetStreamParamsSource = jetStreamParams;

    async function post(path, body) {
        await fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json;charset=UTF-8" },
            body: JSON.stringify(body),
        });
    }

    // Loading the workloads can take longer than the runner waits for the first test to start. A load that fails never
    // starts a test, so the heartbeat stops and lets the runner time out.
    const heartbeat = setInterval(() => {
        if (globalThis.allIsGood === false) {
            clearInterval(heartbeat);
            return;
        }
        post("/Heartbeat", { benchmark: BENCHMARK });
    }, 2000);

    const wallTimes = new Map();
    let suiteStart = 0;

    globalThis.addEventListener("JetStreamReady", () => {
        clearInterval(heartbeat);
        suiteStart = performance.now();
        for (const benchmark of JetStream.benchmarks) {
            const run = benchmark.run.bind(benchmark);
            benchmark.run = async () => {
                const test = { benchmark: BENCHMARK, suite: benchmark.name, test: "" };
                await post("/TestStarting", test);
                const start = performance.now();
                await run();
                wallTimes.set(benchmark.name, performance.now() - start);
                await post("/TestComplete", test);
            };
        }
    });

    globalThis.addEventListener("JetStreamDone", async () => {
        const tests = {};
        const scores = [];
        for (const benchmark of JetStream.benchmarks) {
            const subTests = {};
            for (const [name, score] of Object.entries(benchmark.subScores()))
                subTests[name] = { total: toTimeValue(score) };
            tests[benchmark.name] = { total: wallTimes.get(benchmark.name), tests: subTests };
            scores.push(benchmark.score);
        }
        const score = Math.exp(scores.reduce((sum, value) => sum + Math.log(value), 0) / scores.length);
        const results = { total: performance.now() - suiteStart, score, tests };
        await post("/IterationComplete", { benchmark: BENCHMARK, results });

        if (iteration < iterationCount) {
            const next = new URLSearchParams(pageParams);
            next.set("iteration", String(iteration + 1));
            globalThis.location.search = next.toString();
            return;
        }
        await post("/BenchmarkComplete", { benchmark: BENCHMARK });
    });
})();
