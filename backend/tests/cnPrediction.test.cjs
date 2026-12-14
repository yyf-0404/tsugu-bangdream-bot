const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const hour = 3600000;
const opening = Date.parse('2026-12-14T15:00:00+08:00');
const threshold = opening + 24 * hour;
const end = opening + 200 * hour - 1000;
const Server = { 0: 'jp', 3: 'cn', jp: 0, cn: 3 };
const compile = name => ts.transpileModule(readFileSync(path.join(__dirname, '../src', name), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const model = compile('types/Cutoff.ts');
const chart = compile('components/chart/cutoffChart.ts');
const detail = compile('view/cutoffDetail.ts');

function setup(now = threshold, server = Server.cn) {
    const calls = { local: 0, model: [], sources: [] };
    class Event {
        isExist = true;
        eventType = 'versus';
        eventName = [];
        startAt = { 0: opening, 3: opening - 2 * hour };
        endAt = { 0: end, 3: end };
    }
    class Clock extends Date {
        static now() { return now; }
        constructor(...args) { super(...(args.length ? args : [now])); }
    }
    let response, datasets;
    const deps = {
        '@/types/Server': { Server },
        '@/types/Event': { Event },
        '@/types/_Main': { __esModule: true, default: { rates: {} } },
        '@/config': {
            tierListOfServer: { cn: [1000], jp: [1000] },
            resolveSourceUrls: () => ['first', 'second', 'bestdori'].map(name => ({ name, url: 'https://' + name + '.test' })),
        },
        '@/api/getApi': { callAPIAndCacheResponse: async (url, cache, retries, options) => {
            calls.sources.push([new URL(url).hostname, retries, options]);
            if (url.includes('first.test')) throw Object.assign(new Error('redirect'), { response: { status: 302 } });
            return { cutoffs: [{ time: now - 120000, ep: 400 }, { time: now, ep: 500 }] };
        } },
        '@/api/downloader': { getJsonAndSave: async (url, _d, _f, _c, options) => {
            calls.model.push([url, options]);
            if (response instanceof Error) throw response;
            return response;
        } },
        '@/api/cutoff.cjs': { predict() { calls.local++; return { ep: 876 }; } },
        '@/components/list/time': { normalizeTimestamp: Number, getServerUtcOffset: () => 8, getDateByServerTimezone: t => new Date(t) },
        '@/logger': { logger() {} },
        '@/types/Color': { getPresetColor: () => ({ getRGBA() {}, generateColorBlock() {} }) },
        '@/components/list': { drawList() {} },
        '@/components/utils': { stackImage() {} },
        '@/components/chart_Timeline': { drawTimeLineChart({ data }) { datasets = data.datasets; } },
        'skia-canvas': {}, '@/view/cutoffEventTop': {},
    };
    function load(code) {
        const exports = {};
        new Function('require', 'exports', 'Date', code)(name => {
            assert.ok(Object.hasOwn(deps, name), 'unexpected dependency ' + name);
            return deps[name];
        }, exports, Clock);
        return exports;
    }
    const { Cutoff } = load(model);
    const cutoff = new Cutoff(332, server, 1000);
    return {
        cutoff, calls, respond(data) { response = data; },
        async detailRows() {
            const rows = {};
            Object.assign(deps, {
                '@/types/Cutoff': { Cutoff }, '@/components/chart/cutoffChart': { drawCutoffChart() {} },
                '@/components/list': { drawList(row) { rows[row.key] = row.text; }, drawListMerge() {} },
                '@/components/title': { drawTitle() {} }, '@/components/dataBlock': { drawDatablock() {} },
                '@/components/dataBlock/event': { drawEventDatablock() {} }, '@/components/list/cutoff': {},
                '@/utils/cutoffRate': { calculateCurrentHourlyRate: () => 123 },
                '@/image/output': { outputFinalBuffer() {} }, 'skia-canvas': { Canvas: class {} },
            });
            deps['@/components/list/time'].changeTimePeriodFormat = String;
            deps['@/types/_Main'].default.events = { 332: new Event() };
            deps['@/config'].serverNameFullList = Server;
            await load(detail).drawCutoffDetail(332, 1000, server, true);
            return rows;
        },
        async render() {
            await load(chart).drawCutoffChart([cutoff], false, server);
            return datasets.filter(d => d.label.includes('预测'));
        },
    };
}

const valid = {
    event_id: 332, server: 3, tier: 1000,
    latest_slice: { total_sum_hat: 2000, issued_at_ms: threshold, anchor_at_ms: threshold,
        prefix_curve: [{ time: end + 1000, ep: 2000 }] },
    history: [{ time: threshold - hour, ep: 123 }, { time: threshold, ep: 2000 }],
};

test('CN before 24h shows live scores, skips both predictors, and cannot draw a predicted line', async () => {
    const { cutoff, calls, render, respond } = setup(threshold - 1);
    respond(valid);
    await cutoff.initFull();
    assert.equal(cutoff.latestCutoff.ep, 500);
    assert.equal(cutoff.predictionAvailableAt, threshold);
    assert.match(cutoff.predictionText, /24小时/);
    assert.deepEqual(cutoff.getPredictionHistory(), []);
    assert.deepEqual(await render(), []);
    assert.deepEqual(calls.model, []);
    assert.equal(calls.local, 0);
    assert.deepEqual(calls.sources.map(c => c[0]), ['first.test', 'second.test']);
    assert.ok(calls.sources.every(([, count, options]) => count === 1 && options.maxRedirects === 0 && options.timeout > 0));
});

test('CN at 24h uses only the model, including history and the settlement forecast', async () => {
    const { cutoff, calls, render, respond } = setup();
    respond(valid);
    await cutoff.initFull();
    assert.equal(cutoff.predictionText, '2000');
    assert.equal(calls.model.length, 1);
    assert.match(calls.model[0][0], /\/predictions\/332\?server=3&tier=1000$/);
    assert.equal(calls.model[0][1].maxRedirects, 0);
    assert.ok(calls.model[0][1].timeout > 0);
    assert.deepEqual(cutoff.getPredictionHistory(), valid.history.slice(1));
    assert.deepEqual(cutoff.prefix_curve, valid.latest_slice.prefix_curve);
    assert.equal((await render()).length, 2);
    assert.equal(calls.local, 0);
});

test('CN model errors, invalid slices and mismatched responses clear previous values without local fallback', async () => {
    const { cutoff, calls, render, respond } = setup();
    respond(valid);
    await cutoff.initFull();
    for (const response of [
        new Error('timeout'), Object.assign(new Error('not ready'), { response: { status: 404 } }),
        null, {}, { ...valid, latest_slice: null }, { ...valid, event_id: 331 }, { ...valid, tier: 500 },
        { ...valid, server: 0 }, { latest_slice: { total_sum_hat: -1 } }, { latest_slice: { total_sum_hat: NaN } },
        { ...valid, latest_slice: { ...valid.latest_slice, anchor_at_ms: threshold - 1 } },
    ]) {
        respond(response);
        assert.equal(await cutoff.predict(), 0);
        assert.equal(cutoff.predictionText, '暂无预测');
        assert.deepEqual(cutoff.getPredictionHistory(), []);
        assert.deepEqual(cutoff.prefix_curve, []);
    }
    assert.deepEqual(await render(), []);
    assert.equal(calls.local, 0);
});

test('a model total without a curve never creates a local or horizontal CN prediction line', async () => {
    const { cutoff, calls, render, respond } = setup();
    respond({ latest_slice: { total_sum_hat: 1234 } });
    await cutoff.initFull();
    assert.equal(cutoff.predictEP, 1234);
    assert.deepEqual(await render(), []);
    assert.equal(calls.local, 0);
});

test('non-CN event prediction and history still use the local algorithm', async () => {
    const { cutoff, calls, render } = setup(threshold - hour, Server.jp);
    await cutoff.initFull();
    assert.equal(cutoff.predictionText, '876');
    assert.equal((await render()).length, 1);
    assert.ok(calls.local > 1);
    assert.deepEqual(calls.model, []);
});

test('CN detail replaces the independent local projection with the earliest model time in China', async () => {
    for (const time of [threshold - 1, threshold + hour]) {
        const { detailRows, calls } = setup(time);
        const rows = await detailRows();
        assert.equal(rows['线性外推'], undefined);
        assert.match(rows['最早预测时间'], /12.15.*15:00/);
        assert.equal(rows['当前时速'], '123 pt/h');
        assert.equal(rows['最新分数线'], '500');
        assert.equal(calls.local, 0);
    }
    const jp = await setup(threshold - 1, Server.jp).detailRows();
    assert.ok(Number(jp['线性外推']) > 500);
    assert.equal(jp['最早预测时间'], undefined);
});
