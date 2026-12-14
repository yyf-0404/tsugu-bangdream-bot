const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const compile = file => ts.transpileModule(readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

const modelCode = compile('types/Cutoff.ts');
const formatCode = compile('components/list/cutoff.ts');
const minute = 60_000;
const day = 24 * 60 * minute;
const series = (time, ep) => ({ result: true, cutoffs: [{ time, ep }] });
const empty = { result: true, cutoffs: [] };

function load(code, dependencies) {
    const exports = {};
    new Function('require', 'exports', code)(name => {
        assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
        return dependencies[name];
    }, exports);
    return exports;
}

const { getEndedCutoffRows, formatEndedCutoff } = load(formatCode, {
    '@/components/list/time': { changeTimefomant: time => new Date(time).toISOString() },
});

function setup(endAt, responses) {
    const calls = [];
    const startAt = endAt - 9 * day;
    class Event {
        isExist = true;
        eventType = 'mission_live';
        startAt = { 3: startAt };
        endAt = { 3: endAt };
    }
    const sources = responses.map((_, index) => ({ url: `https://source${index}.test`, name: `source${index}` }));
    const { Cutoff } = load(modelCode, {
        '@/types/_Main': { __esModule: true, default: { rates: [] } },
        '@/types/Event': { Event, getPresentEvent: () => new Event() },
        '@/types/Server': { Server: { 3: 'cn', cn: 3, jp: 0 } },
        '@/config': { tierListOfServer: { cn: [1500] }, resolveSourceUrls: () => sources },
        '@/api/getApi': { callAPIAndCacheResponse: async (url, cacheTime) => {
            const address = new URL(url);
            assert.equal(address.pathname + address.search, '/api/tracker/data?server=3&event=330&tier=1500');
            const index = sources.findIndex(source => source.url === address.origin);
            calls.push([index, cacheTime]);
            const response = responses[index];
            return typeof response === 'function' ? response(cacheTime) : response;
        } },
        '@/api/cutoff.cjs': {},
        '@/api/downloader': {},
        '@/logger': { logger() {} },
        '@/components/list/time': {
            GetProbablyTimeDifference: () => startAt,
            normalizeTimestamp: Number,
            getServerUtcOffset: () => 8,
            getDateByServerTimezone: time => new Date(time + 8 * 60 * minute),
        },
    });
    return { cutoff: new Cutoff(330, 3, 1500), calls };
}

test('an ended event uses the backup final point when the primary ended early', async () => {
    const end = Date.now() - minute;
    const { cutoff, calls } = setup(end, [series(end - 251 * minute, 4602380), series(end, 5784395)]);
    await cutoff.initFull();
    assert.deepEqual(calls, [[0, 0], [1, 0]]);
    assert.deepEqual(cutoff.latestCutoff, { time: end, ep: 5784395 });
    assert.equal(cutoff.hasFinalCutoff, true);
    assert.deepEqual(getEndedCutoffRows(cutoff), [{ key: '最终分数线', text: '5784395' }]);
});

test('a complete primary source stays ahead of the backup', async () => {
    const end = Date.now() - minute;
    const { cutoff, calls } = setup(end, [series(end + 1, 5784395), series(end, 5789999)]);
    await cutoff.initFull();
    assert.deepEqual(calls, [[0, 0]]);
    assert.equal(cutoff.latestCutoff.ep, 5784395);
    assert.equal(cutoff.hasFinalCutoff, true);
});

test('incomplete histories show the latest observed score and its sampling time', async () => {
    const end = Date.now() - minute;
    const lastTime = end - 45_000;
    const { cutoff } = setup(end, [series(end - 251 * minute, 9999999), empty, series(lastTime, 5775465)]);
    await cutoff.initFull();
    assert.deepEqual(cutoff.latestCutoff, { time: lastTime, ep: 5775465 });
    assert.equal(cutoff.hasFinalCutoff, false);
    assert.deepEqual(formatEndedCutoff(cutoff), [
        '终榜: 待更新\n',
        '最后采集分数线: 5775465\n',
        `采集时间: ${new Date(lastTime).toISOString()}\n`,
    ]);
});

test('an empty ended event has no synthetic zero score', async () => {
    const end = Date.now() - minute;
    const { cutoff } = setup(end, [empty, empty]);
    await cutoff.initFull();
    assert.equal(cutoff.latestCutoff, undefined);
    assert.equal(cutoff.hasFinalCutoff, false);
    assert.deepEqual(cutoff.getChartData(), []);
    assert.deepEqual(getEndedCutoffRows(cutoff), [{ key: '终榜', text: '待更新' }]);
});

test('an archived snapshot just before the ending time gets refreshed', async () => {
    const end = Date.now() - 3 * day;
    const incomplete = series(end - 60_000, 5775465);
    const { cutoff, calls } = setup(end, [
        incomplete,
        cacheTime => cacheTime === Infinity ? incomplete : series(end, 5784395),
    ]);
    await cutoff.initFull();
    assert.deepEqual(calls, [[0, Infinity], [1, Infinity], [0, 0], [1, 0]]);
    assert.equal(cutoff.latestCutoff.ep, 5784395);
    assert.equal(cutoff.hasFinalCutoff, true);
});

test('an older refreshed snapshot does not replace a newer incomplete archive', async () => {
    const end = Date.now() - 3 * day;
    const latest = end - minute;
    const { cutoff } = setup(end, [
        cacheTime => cacheTime === Infinity ? series(latest, 5775465) : series(end - minute * 2, 5765521),
        empty,
    ]);
    await cutoff.initFull();
    assert.equal(cutoff.latestCutoff.time, latest);
    assert.equal(cutoff.hasFinalCutoff, false);
});

test('an ongoing CN event keeps the existing 45-minute freshness rule', async () => {
    const now = Date.now();
    const fresh = series(now - minute, 30);
    const { cutoff, calls } = setup(now + day, [series(now - 46 * minute, 20), fresh]);
    assert.equal(cutoff.status, 'in_progress');
    assert.deepEqual(await cutoff.getFinalCutoffsData(), fresh);
    assert.deepEqual(calls, [[0, 0], [1, 0]]);
});
