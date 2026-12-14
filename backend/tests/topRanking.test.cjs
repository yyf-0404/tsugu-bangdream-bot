const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

// Load the production TypeScript with explicit I/O stubs, without starting the bot or downloading assets.
function loadTs(file, stubs = {}) {
    const filename = path.resolve(__dirname, '../src', file);
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = module.paths;
    loaded.require = name => {
        if (Object.hasOwn(stubs, name)) return stubs[name];
        throw new Error(`Unexpected dependency: ${name}`);
    };
    loaded._compile(ts.transpileModule(readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, filename);
    return loaded.exports;
}

const ranking = loadTs('types/TopRanking.ts');
const { normalizeTopHistory, normalizeLegacyTop, rankingAt, getRatingByPlayer, getTopRatingDuringTime } = ranking;
const history = samples => normalizeTopHistory({ baseline: null, samples });
const sample = (at, values, type = 'FULL', extra = {}) => ({ at, type, ranking: values, ...extra });
const ten = Array.from({ length: 10 }, (_, i) => [i + 1, 100 - i]);
const cutoff = data => ({
    ...data,
    getRankingAt: time => rankingAt(data.snapshots, time),
    getUserNameById: uid => `player ${uid}`,
});

test('V2 FULL/PATCH/SAME are complete snapshots; GAP never creates score points', () => {
    const data = history([
        sample(10000, [[1, 100], [2, 80]]),
        sample(20000, [[1, 110], [2, 80]], 'PATCH'),
        sample(30000, [[1, 110], [2, 80]], 'SAME'),
        { at: 40000, type: 'GAP', reason: 'timeout' },
    ]);
    assert.equal(data.points.length, 6);
    assert.deepEqual(getRatingByPlayer(data.points, 1), [
        { time: 30000, value: 110 }, { time: 20000, value: 110 }, { time: 10000, value: 100 },
    ]);
    assert.equal(rankingAt(data.snapshots)[0].time, 30000);
});

test('shrinking from ten players to three never includes players from an older snapshot', () => {
    const data = history([sample(10000, ten), sample(70000, [[2, 130], [1, 120], [3, 110]])]);
    const rows = getTopRatingDuringTime(cutoff(data), 1);
    assert.deepEqual(rows.map(row => row.uid), [2, 1, 3]);
    assert.deepEqual(rows.map(row => row.speedInTime), [31, 20, 12]);
    assert.deepEqual(rows.map(row => row.playTimes), [1, 1, 1]);
});

test('all cardinalities from one to ten survive rate calculations', () => {
    for (let count = 1; count <= 10; count++) {
        const values = ten.slice(0, count);
        const data = history([sample(10000, values), sample(70000, values.map(([uid, pt]) => [uid, pt + 10]))]);
        const rows = getTopRatingDuringTime(cutoff(data), 1);
        assert.equal(rows.length, count);
        assert.ok(rows.every(row => row.speedInTime === 10 && row.playTimes === 1));
    }
});

test('empty snapshots and queries before the first observation do not reuse another ranking', () => {
    const data = history([sample(10000, ten), sample(20000, []), sample(30000, [[11, 100]])]);
    assert.deepEqual(rankingAt(data.snapshots, 9999), []);
    assert.deepEqual(rankingAt(data.snapshots, 20000), []);
    assert.deepEqual(rankingAt(data.snapshots, 29999), []);
    assert.deepEqual(getTopRatingDuringTime(cutoff(data), 1, new Date(20000)), []);
    assert.deepEqual(getTopRatingDuringTime(cutoff(history([])), 1), []);
    assert.deepEqual(rankingAt(history([sample(10000, ten), sample(20000, [])]).snapshots), []);
});

test('historical queries include an exact timestamp and preserve tied ranking order', () => {
    const data = history([sample(10000, [[1, 100], [2, 100]]), sample(20000, [[2, 100], [1, 100]])]);
    assert.deepEqual(rankingAt(data.snapshots, 10000).map(p => p.uid), [1, 2]);
    assert.deepEqual(rankingAt(data.snapshots, 20000).map(p => p.uid), [2, 1]);
    const rows = getTopRatingDuringTime(cutoff(data), 1, new Date(10000), 2);
    assert.deepEqual(rows.map(row => row.uid), [1, 2]);
    assert.equal(rows[0].distanceToPlayer, 0);
});

test('final corrections replace effectiveAt even when the final ranking is empty', () => {
    const data = history([
        sample(10000, ten), sample(30000, [[1, 110]], 'FULL', { effectiveAt: 20000 }),
        sample(40000, [[2, 120]], 'FULL', { effectiveAt: 20000 }),
    ]);
    assert.deepEqual(rankingAt(data.snapshots), [{ time: 20000, uid: 2, value: 120 }]);
    const empty = history([
        sample(10000, ten), sample(30000, [[1, 110]], 'FULL', { effectiveAt: 20000 }),
        sample(40000, [], 'FULL', { effectiveAt: 20000 }),
    ]);
    assert.deepEqual(rankingAt(empty.snapshots), []);
    assert.equal(empty.points.length, 10);
});

test('baseline is used only when successful and GAP-only history has no valid points', () => {
    const baseline = { at: 10000, ranking: [[1, 10]], gap: false };
    assert.equal(normalizeTopHistory({ baseline, samples: [] }).points.length, 1);
    assert.equal(normalizeTopHistory({ baseline: { ...baseline, gap: true }, samples: [] }).points.length, 0);
    assert.equal(history([{ at: 10000, type: 'GAP' }]).points.length, 0);
});

test('legacy time/timestamp histories retain partial snapshots and omit invalid timestamps', () => {
    const data = normalizeLegacyTop({ users: [], points: [
        { timestamp: 20000, uid: 2, value: 80 }, { time: 10000, uid: 1, value: 90 },
        { time: 20000, uid: 1, value: 100 }, { uid: 3, value: 50 },
    ] });
    assert.deepEqual(rankingAt(data.snapshots).map(p => p.uid), [1, 2]);
    assert.deepEqual(getRatingByPlayer(data.points, 2), [{ time: 20000, value: 80 }, { time: 10000, value: -1 }]);
});

test('zero scores, SAME samples and score rollbacks are retained', () => {
    const data = history([
        sample(10000, [[1, 10], [2, 0]]), sample(20000, [[1, 10], [2, 0]], 'SAME'),
        sample(30000, [[1, 0], [2, 0]], 'PATCH'), sample(40000, [[1, 5], [2, 0]], 'PATCH'),
    ]);
    const rows = getTopRatingDuringTime(cutoff(data), 1, undefined, 2);
    assert.equal(rows[0].speedInTime, -5);
    assert.equal(rows[0].playTimes, 2);
    assert.equal(rows[0].distanceToPlayer, 5);
    assert.equal(rows[1].point, 0);
    assert.equal(rows[1].playTimes, 0);
});

test('large ten-second histories do not overflow the argument stack', () => {
    const data = history(Array.from({ length: 50000 }, (_, i) => sample(i * 10000, ten)));
    assert.equal(data.points.length, 500000);
    assert.equal(rankingAt(data.snapshots)[0].time, 499990000);
    assert.equal(getTopRatingDuringTime(cutoff(data), 1).length, 10);
});

function apiWith(fetch, sources = [{ name: 'star_viewer', url: 'https://tracker.test' }]) {
    return loadTs('api/topRanking.ts', {
        '@/api/getApi': { callAPIAndCacheResponse: fetch },
        '@/config': { resolveSourceUrls: () => sources },
        '@/logger': { logger() {} }, '@/types/Server': { Server: { 3: 'cn' } },
        '@/types/TopRanking': ranking,
    }).getTopRankingData;
}

test('event and monthly use V2 history and fetch historical player profiles from the same source', async () => {
    for (const kind of ['event', 'monthly']) {
        const urls = [];
        const get = apiWith(async url => {
            urls.push(url);
            return url.includes('/top/history?') ? { baseline: null, samples: [sample(10000, [[1, 10]])] }
                : { points: [], users: [{ uid: 1, name: 'name' }, { uid: 2, name: 'former player' }] };
        });
        const data = await get(3, {}, kind, 20, '/legacy');
        assert.match(urls[0], new RegExp(`kind=${kind}&periodId=20`));
        assert.equal(urls[1], 'https://tracker.test/legacy');
        assert.equal(data.users.length, 2);
        assert.equal(ranking.topUsers(data).find(user => user.uid === 2).ranking, 0);
    }
});

test('V2 unavailable or not migrated falls back to legacy, then the next configured source', async () => {
    for (const unavailable of [true, false]) {
        const urls = [];
        const get = apiWith(async url => {
            urls.push(url);
            if (url.includes('/top/history') && !unavailable) return { baseline: null, samples: [] };
            if (url.startsWith('https://tracker.test')) throw new Error('404');
            return { points: [{ time: 10000, uid: 1, value: 10 }], users: [] };
        }, [{ name: 'star_viewer', url: 'https://tracker.test' }, { name: 'bestdori', url: 'https://legacy.test' }]);
        const data = await get(3, {}, 'event', 20, '/legacy');
        assert.equal(data.points.length, 1);
        assert.equal(urls.length, 4);
        assert.equal(urls[3], 'https://legacy.test/legacy');
    }
});

test('a successful empty V2 ranking cannot be filled by a legacy response', async () => {
    const get = apiWith(async url => {
        assert.ok(url.includes('/top/history?'));
        return { baseline: null, samples: [sample(10000, [])] };
    });
    assert.deepEqual(rankingAt((await get(3, {}, 'event', 20, '/legacy')).snapshots), []);
});

test('profile fetch failure keeps observed players, using their UID as the name', async () => {
    const get = apiWith(async url => {
        if (!url.includes('/top/history?')) throw new Error('unavailable');
        return { baseline: null, samples: [sample(10000, [[1, 100]])] };
    });
    const users = ranking.topUsers(await get(3, {}, 'event', 20, '/legacy'));
    assert.equal(users.length, 1);
    assert.equal(users[0].name, '1');
    assert.equal(users[0].currentPt, 100);
    assert.equal(users[0].ranking, 1);
});

test('multiple unnamed sources detect V2 independently and keep profiles on the successful source', async () => {
    const urls = [];
    const optionsUsed = [];
    const get = apiWith(async (url, cache, retries, options) => {
        urls.push(url);
        optionsUsed.push([retries, options]);
        if (url.startsWith('https://first.test')) {
            return url.includes('/top/history?') ? { baseline: null, samples: [{ at: 10000, type: 'GAP' }] }
                : { points: [], users: [] };
        }
        return url.includes('/top/history?') ? { baseline: null, samples: [sample(10000, [[1, 10]])] }
            : { points: [], users: [{ uid: 1, name: 'second source' }] };
    }, [{ name: 'first.test', url: 'https://first.test' }, { name: 'second.test', url: 'https://second.test' }]);
    const data = await get(3, {}, 'event', 20, '/legacy');
    assert.equal(data.points.length, 1);
    assert.equal(data.users[0].name, 'second source');
    assert.ok(optionsUsed.every(([retries, opts]) => retries === 1 && opts.maxRedirects === 0 && opts.timeout > 0));
    assert.deepEqual(urls, [
        'https://first.test/api/top/history?server=3&kind=event&periodId=20', 'https://first.test/legacy',
        'https://second.test/api/top/history?server=3&kind=event&periodId=20', 'https://second.test/legacy',
    ]);
});

const sourceConfig = loadTs('api/rankingSourceConfig.ts');
const aliases = { star_viewer: 'https://old.test', bestdori: 'https://bestdori.test', hhwx: 'https://hhwx.test' };
const defaultSources = { cn: ['star_viewer', 'bestdori', 'hhwx'], jp: ['star_viewer', 'bestdori'], default: ['bestdori'] };
const resolveSources = (server, overrides = {}, defaults = defaultSources) => sourceConfig.resolveRankingSources(server, defaults, overrides, aliases);

test('server-specific source lists take priority over a custom default and preserve order', () => {
    const config = sourceConfig.parseRankingSources(JSON.stringify({
        cn: ['https://cn-a.test', 'https://cn-b.test/'], jp: ['https://jp.test'], default: ['https://common.test'],
    }), aliases);
    assert.deepEqual(resolveSources('cn', config).map(source => source.url), ['https://cn-a.test', 'https://cn-b.test']);
    assert.equal(resolveSources('jp', config)[0].url, 'https://jp.test');
    assert.equal(resolveSources('en', config)[0].url, 'https://common.test');
    assert.equal(resolveSources('global', config)[0].url, 'https://common.test');
    assert.equal(resolveSources('cn', { default: ['https://common.test'] })[0].url, 'https://common.test');
});

test('unconfigured servers retain old addresses and explicit empty lists disable fallback', () => {
    assert.deepEqual(resolveSources('cn').map(source => source.url), ['https://old.test', 'https://bestdori.test', 'https://hhwx.test']);
    assert.equal(resolveSources('en')[0].url, 'https://bestdori.test');
    assert.deepEqual(resolveSources('cn', { cn: [], default: ['https://common.test'] }), []);
    assert.deepEqual(resolveSources('cn', { default: [] }), []);
    assert.deepEqual(sourceConfig.parseRankingSources(undefined, aliases), {});
});

test('direct URL defaults and arbitrary aliases have no source category and deduplicate addresses', () => {
    const config = sourceConfig.parseRankingSources('{"cn":["star_viewer","https://old.test/"," https://proxy.test/ranking/ "]}', aliases);
    assert.deepEqual(resolveSources('cn', config), [
        { url: 'https://old.test', name: 'old.test' }, { url: 'https://proxy.test/ranking', name: 'proxy.test/ranking' },
    ]);
    assert.equal(resolveSources('cn', {}, { cn: ['https://custom.test'] })[0].url, 'https://custom.test');
});

test('invalid source configuration fails clearly instead of producing undefined request URLs', () => {
    for (const raw of ['{', 'null', '[]', '{"xx":[]}', '{"cn":"https://a.test"}', '{"cn":[2]}',
        '{"cn":["typo"]}', '{"cn":["ftp://a.test"]}', '{"cn":["https://a.test?token=x"]}']) {
        assert.throws(() => sourceConfig.parseRankingSources(raw, aliases));
    }
});

test('environment configuration reaches all ranking categories and preserves the legacy base address', () => {
    const previous = { sources: process.env.RANKING_SOURCES, base: process.env.RANKING_API_BASE_URL };
    try {
        process.env.RANKING_API_BASE_URL = 'https://legacy-base.test';
        process.env.RANKING_SOURCES = '{"cn":["https://cn-a.test","https://cn-b.test"],"global":["https://metadata.test"]}';
        const config = loadTs('config.ts', {
            path, dotenv: { config() {} }, './logger': { logger() {} },
            '@/types/Server': { Server: { jp: 0, en: 1, tw: 2, cn: 3, kr: 4 } },
            '@/api/rankingSourceConfig': sourceConfig,
        });
        for (const order of [config.EVENTRANKING_TURNS, config.MUSICRANKING_TURNS, config.MONTHRANKING_TURNS]) {
            assert.deepEqual(config.resolveSourceUrls('cn', order).map(source => source.url), ['https://cn-a.test', 'https://cn-b.test']);
            assert.equal(config.resolveSourceUrls('jp', order)[0].url, 'https://legacy-base.test');
        }
        assert.equal(config.resolveSourceUrls('global', config.MONTHRANKING_TURNS)[0].url, 'https://metadata.test');
    } finally {
        if (previous.sources === undefined) delete process.env.RANKING_SOURCES;
        else process.env.RANKING_SOURCES = previous.sources;
        if (previous.base === undefined) delete process.env.RANKING_API_BASE_URL;
        else process.env.RANKING_API_BASE_URL = previous.base;
    }
});

test('event border fallback reaches a fourth source when earlier sources are stale or empty', async () => {
    const now = Date.now();
    const calls = [];
    const responses = [
        { cutoffs: [{ time: now - 7200000, ep: 10 }] }, { cutoffs: [] },
        { cutoffs: [{ time: now - 3600000, ep: 20 }] }, { cutoffs: [{ time: now, ep: 30 }] },
    ];
    const source = readFileSync(path.resolve(__dirname, '../src/types/Cutoff.ts'), 'utf8');
    const stubs = Object.fromEntries(ts.preProcessFile(source).importedFiles.map(({ fileName }) => [fileName, {}]));
    Object.assign(stubs, {
        '@/types/Server': { Server: { cn: 3, jp: 0, 3: 'cn' } },
        '@/config': { resolveSourceUrls: () => responses.map((_, i) => ({ url: `https://source${i}.test`, name: `source${i}` })) },
        '@/logger': { logger() {} },
        '@/api/getApi': { callAPIAndCacheResponse: async url => {
            const i = Number(/source(\d+)/.exec(url)[1]);
            calls.push(i);
            return responses[i];
        } },
    });
    const { Cutoff } = loadTs('types/Cutoff.ts', stubs);
    const model = Object.assign(Object.create(Cutoff.prototype), { server: 3, status: 'in_progress' });
    assert.deepEqual(await model.getFinalCutoffsData(), responses[3]);
    assert.deepEqual(calls, [0, 1, 2, 3]);
    responses[3] = { cutoffs: [{ time: now - 5400000, ep: 15 }] };
    assert.deepEqual(await model.getFinalCutoffsData(), responses[2]);
    assert.equal(model.getFinalApiUrl(false), 'https://source0.test');
    assert.equal(model.getFinalApiUrl(true), 'https://source1.test');
});

for (const [file, className, kind] of [
    ['types/CutoffEventTop.ts', 'CutoffEventTop', 'event'],
    ['types/MonthlyRankingCutoff.ts', 'MonthlyRankingCutoffTop', 'monthly'],
]) {
    test(`${kind} model initializes once and uses actual snapshot membership`, async () => {
        let requests = 0;
        const data = history([sample(10000, ten), sample(20000, [[2, 110], [1, 105]])]);
        class Period {
            isExist = true;
            startAt = [0];
            endAt = [Date.now() + 100000];
        }
        const Model = loadTs(file, {
            '@/types/Server': { Server: { 0: 'jp' } },
            '@/types/Event': { Event: Period }, '@/types/MonthlyRanking': { MonthlyRanking: Period },
            '@/config': {}, '@/api/cutoff.cjs': {}, '@/components/list/time': {}, '@/api/rankingSources': {},
            '@/types/TopRanking': ranking,
            '@/api/topRanking': { getTopRankingData: async () => { requests++; return data; } },
        })[className];
        const model = new Model(20, 0);
        await model.initFull();
        await model.initFull();
        assert.equal(requests, 1);
        assert.deepEqual(model.getLatestRanking(), [{ uid: 2, point: 110 }, { uid: 1, point: 105 }]);
        assert.equal(model.getUserByUid(2).ranking, 1);
        assert.equal(model.getUserByUid(3).ranking, 0);
        assert.equal(model.getRankingAt(10000).length, 10);
    });
}

function viewWith(file, data) {
    const merges = [];
    const canvas = text => ({ width: 10, height: 10, text });
    class FakeCutoff {
        constructor() { Object.assign(this, cutoff(data)); }
        isExist = true;
        status = 'in_progress';
        startAt = 0;
        endAt = Date.now() + 100000;
        async initFull() {}
    }
    const imports = ts.preProcessFile(readFileSync(path.resolve(__dirname, '../src', file), 'utf8')).importedFiles;
    const stubs = Object.fromEntries(imports.map(({ fileName }) => [fileName, {}]));
    Object.assign(stubs, {
        '@/types/TopRanking': ranking,
        '@/types/CutoffEventTop': { CutoffEventTop: FakeCutoff },
        '@/types/MonthlyRankingCutoff': { MonthlyRankingCutoffTop: FakeCutoff },
        '@/types/Event': { Event: class {} }, '@/types/MonthlyRanking': { MonthlyRanking: class {} },
        '@/types/Server': { Server: { jp: 0 } }, '@/config': { serverNameFullList: ['JP'] },
        '@/types/Color': { presetColorList: [{ r: 0, g: 0, b: 0 }] },
        '@/components/title': { drawTitle: canvas }, '@/image/dottedLine': { drawDottedLine: canvas },
        '@/image/drawRect': { drawRoundedRectWithText: ({ text }) => canvas(text) },
        '@/components/list': {
            drawList: ({ text }) => canvas(text),
            drawListMerge: row => { merges.push(row); return canvas(); },
        },
        '@/components/dataBlock': { drawDatablock: canvas },
        '@/components/dataBlock/event': { drawEventDatablock: async () => canvas() },
        '@/components/dataBlock/monthlyRanking': { drawMonthlyRankingDatablock: async () => canvas() },
        '@/image/output': { outputFinalBuffer: async () => Buffer.from('rendered') },
    });
    return { exports: loadTs(file, stubs), merges };
}

for (const [file, draw] of [
    ['view/cutoffEventTop.ts', 'drawTopRateRanking'],
    ['view/monthlyRankingCutoffEventTop.ts', 'drawMonthlyRankingTopRateRanking'],
]) {
    test(`${draw} renders only actual rows, including zero values`, async () => {
        const data = history([sample(10000, ten), sample(20000, [[2, 110], [1, 0]])]);
        const view = viewWith(file, data);
        const result = await view.exports[draw](20, 0, false, 1);
        assert.ok(Buffer.isBuffer(result[0]));
        assert.equal(view.merges.length, 3); // header plus two players
        assert.equal(view.merges[2][3].text, '0');
    });

    test(`${draw} handles missing tiers and empty historical rankings without rendering`, async () => {
        const data = history([sample(10000, [[1, 10]]), sample(20000, [])]);
        const view = viewWith(file, data);
        assert.match((await view.exports[draw](20, 0, false, 1))[0], /未找到有效的排名数据/);
        assert.match((await view.exports[draw](20, 0, false, 1, new Date(10000), 10))[0], /档位10不存在/);
        assert.match((await view.exports[draw](20, 0, false, 1, new Date(5000)))[0], /未找到有效的排名数据/);
        assert.equal(view.merges.length, 0);
    });

    test(`${draw} uses the comparison player's historical name at the requested time`, async () => {
        const data = history([sample(10000, [[1, 100], [2, 90]]), sample(20000, [[2, 110]])]);
        const view = viewWith(file, data);
        await view.exports[draw](20, 0, false, 1, new Date(10000), 2);
        assert.equal(view.merges[0][5].text, '与player 2分差');
        assert.equal(view.merges.length, 3);
    });
}

for (const [file, draw] of [
    ['view/cutoffEventTop.ts', 'drawTopTenMinuteSpeed'],
    ['view/monthlyRankingCutoffEventTop.ts', 'drawMonthlyRankingTopTenMinuteSpeed'],
]) {
    test(`${draw} has only observed players and distinguishes ten-second samples`, async () => {
        const data = history([sample(10000, [[1, 100], [2, 90]]), sample(20000, [[2, 110]])]);
        const view = viewWith(file, data);
        const result = await view.exports[draw](20, 0, false, new Date(20000), 1, false);
        assert.ok(Buffer.isBuffer(result[0]));
        assert.deepEqual(view.merges[0].map(cell => cell.text), ['时间', 'player 2']);
        const times = view.merges.slice(2).map(row => row[0].text);
        assert.equal(times.length, 2);
        assert.ok(times.every(time => /^\d{2}:\d{2}:\d{2}$/.test(time)));
        assert.notEqual(times[0], times[1]);
    });
}
