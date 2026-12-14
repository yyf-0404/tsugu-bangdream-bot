const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

// Exercise the real event selection, router, and source fallback without starting _Main's refresh timer.
function load(name, deps) {
    const source = readFileSync(path.join(__dirname, '../src', name + '.ts'), 'utf8');
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    const exports = {};
    new Function('require', 'exports', outputText)(id => deps[id] ?? require(id), exports);
    return exports;
}

const Server = { cn: 3, jp: 0, tw: 2, en: 1, kr: 4, 3: 'cn', 0: 'jp', 2: 'tw', 1: 'en', 4: 'kr' };
const cn = value => [null, null, null, value, null];
const tracks = (...ids) => ids.map(musicId => ({ musicId }));
const now = Date.now();
function event(eventType, songs, end = now - 1000) {
    return {
        eventType, characters: [{ characterId: 1 }], attributes: [],
        eventName: cn('测试'), startAt: cn(now - 100000), endAt: cn(end), musics: cn(songs),
    };
}

function setup() {
    const events = {
        323: event('medley', tracks(186, 395, 772)),
        329: event('challenge', tracks(789, 448, 570, 448), now + 10000),
        331: event('live_try', null),
    };
    events[329].musics[2] = tracks(789, 448, 791);
    const calls = [];
    const render = async (id, tier, server, compress, mid) => {
        calls.push([id, tier, server, mid]);
        return [Buffer.from(String(mid))];
    };
    const deps = {
        '@/config': {
            Bestdoriurl: 'https://bestdori.com', BestdoriapiPath: { events: '/api/events/all.6.json' }, serverNameFullList: ['日服', '', '', '国服'],
            resolveSourceUrls: server => ['cn', 'jp'].includes(server)
                ? ['https://one.test', 'https://bestdori.com', 'https://two.test'].map(url => ({ url })) : [],
        },
        '@/types/Server': { Server, isServer: id => [0, 3].includes(id) },
        '@/types/_Main': { __esModule: true, default: { events }, eventCharacterParameterBonusFix: {} },
        '@/types/Character': { Character: class { bandId = 1 } },
        '@/types/Song': { Song: class {
            constructor(id) {
                this.isExist = true;
                this.musicTitle = [id === 448 ? 'Invincible Fighter' : null];
                this.nickname = id === 448 ? '无敌战士,IF' : null;
            }
        } },
        '@/types/utils': { stringToNumberArray: a => a.map(v => v == null ? null : Number(v)) },
        '@/api/utils': { arraysEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
        '@/api/getApi': {}, '@/api/cutoff.cjs': {}, '@/api/downloadFileCache': {},
        '@/components/list/time': {}, '@/types/Attribute': {}, './Card': {}, 'skia-canvas': {},
        '@/routers/middleware': { middleware: () => {} }, '@/routers/utils': {}, '@/logger': { logger() {} },
        '@/view/musicRankingCutoffDetail': { drawMusicRankingCutoffDetail: render },
        '@/view/musicRankingCutoffTop': { drawMusicRankingCutoffTop: (id, server, compress, mid) => render(id, 10, server, compress, mid) },
    };
    deps['@/types/Event'] = load('types/Event', deps);
    deps['@/api/rankingSources'] = load('api/rankingSources', deps);
    const { commandCutOffMusic } = load('routers/cutOffMusic', deps);
    const query = (tier, music, id) => commandCutOffMusic(3, tier, true, music, id);
    return { calls, events, deps, query };
}

test('本期全曲按本服曲序去重，前十同样逐曲查询', async () => {
    const { calls, query } = setup();
    for (const tier of [1000, 10]) {
        assert.deepEqual((await query(tier)).map(String), ['789', '448', '570']);
        assert.deepEqual(calls.splice(0), [789, 448, 570].map(mid => [329, tier, 3, mid]));
    }
    assert.match((await query())[0], /排名|档位/);
    assert.match((await query(1000, 331))[0], /没有歌榜/);
    assert.match((await query(1000, 791, 329))[0], /未在活动歌曲中匹配/);
    assert.equal(calls.length, 0);
});

test('保留单曲 ID、曲名、别名及显式活动输入，同号可强制整期', async () => {
    const { events, query } = setup();
    events[448] = event('challenge', tracks(12, 13));
    for (const music of [448, '448', 'inVincible', '无敌', 'if']) {
        assert.deepEqual((await query(1000, music)).map(String), ['448']);
        assert.deepEqual((await query(1000, music, 329)).map(String), ['448']);
    }
    assert.deepEqual((await query(1000, undefined, 448)).map(String), ['12', '13']);
});

test('组曲只查一次 mid=1，兼容组曲中的歌曲 ID 和旧的 1', async () => {
    const { events, query, calls } = setup();
    await query(1000, 323);
    await query(1000, 395, 323);
    events[329].endAt[3] = now - 1;
    events[323].endAt[3] = now + 10000;
    await query(10, 1);
    assert.deepEqual(calls, [[323, 1000, 3, 1], [323, 1000, 3, 1], [323, 10, 3, 1]]);
});

test('单曲缺榜或渲染失败仍返回其余歌曲', async () => {
    const { deps, query } = setup();
    deps['@/view/musicRankingCutoffDetail'].drawMusicRankingCutoffDetail = async (...args) => {
        if (args[4] === 789) return ['无数据'];
        if (args[4] === 570) throw new Error('render failure');
        return [Buffer.from('448')];
    };
    const [image, failure, missing] = await query(1000);
    assert.equal(image.toString(), '448');
    assert.match(failure, /570.*失败/);
    assert.match(missing, /789.*暂无/);
});

test('新版列表一次获取本服日程和榜单，332 查询及刷新详情都保留本服采集值', async () => {
    const { events, query, calls, deps } = setup();
    const { loadEventCatalog } = load('api/eventSchedule', deps);
    const { getPresentEvent } = deps['@/types/Event'];
    events[329].endAt[3] = now - 100;
    const raw = { ...event('versus', tracks(801), now + 10000), musicRankingIds: cn([801]) };
    raw.startAt[0] = now - 50000;
    raw.endAt[0] = now + 20000;
    raw.musics[0] = tracks(800);
    raw.bestdoriStartAt = [raw.startAt[0], null, null, null, null];
    const urls = [];
    deps['@/api/getApi'].callAPIAndCacheResponse = async url => {
        urls.push(url);
        if (url.endsWith('/api/events')) return { 332: raw };
        return {
            ...event('versus', null), startAt: raw.bestdoriStartAt, endAt: cn(null), eventName: cn('旧名称'),
            publicStartAt: cn(null), publicEndAt: cn(null), limitBreaks: [],
        };
    };
    Object.assign(events, await loadEventCatalog(false));
    const current = getPresentEvent(3, now);
    assert.equal(current.eventId, 332);
    assert.deepEqual(urls, ['https://one.test/api/events']);
    await current.initFull();
    assert.equal(current.endAt[3], now + 10000);
    assert.equal(current.eventName[3], '测试');
    assert.deepEqual(current.musics[3], tracks(801));
    assert.deepEqual(current.getRankingMusicIds(3), [801]);
    assert.equal(urls.filter(url => url.endsWith('/332.json')).length, 1);
    await query(1000);
    assert.deepEqual(calls, [[332, 1000, 3, 801]]);
});

test('旧版排名源优先提供日程，Bestdori 只补资料，候选曲目仍向本服核实', async () => {
    const { events, query, calls, deps } = setup();
    const { loadEventCatalog } = load('api/eventSchedule', deps);
    events[329].endAt[3] = now - 100;
    const metadata = event('versus', null);
    metadata.startAt[3] = null;
    metadata.endAt[3] = null;
    metadata.musics[0] = tracks(801);
    const old = { eventType: 'versus', startAt: cn(now - 5000), endAt: cn(now + 5000), eventName: cn('国服名称') };
    deps['@/api/getApi'].callAPIAndCacheResponse = async url => url.endsWith('/api/events') ? { 332: old } : { 332: metadata };
    const result = await loadEventCatalog(true);
    assert.equal(result[332].bestdoriStartAt[3], null);
    assert.equal(result[332].eventName[3], '国服名称');
    assert.equal(metadata.startAt[3], null);
    Object.assign(events, result);
    await query(1000);
    assert.deepEqual(calls, [[332, 1000, 3, 801]]);
    deps['@/api/getApi'].callAPIAndCacheResponse = async () => { throw new Error('offline'); };
    assert.deepEqual(await loadEventCatalog(false, result), result);
});

test('各服分别回退，不跨服混用歌曲，旧服断连时保留采集记录', async () => {
    const { deps } = setup();
    const { loadEventCatalog } = load('api/eventSchedule', deps);
    const record = event('challenge', tracks(789, 448, 570), now + 10000);
    record.musicRankingIds = cn([789, 448, 570]);
    const alternate = structuredClone(record);
    alternate.startAt[0] = now - 1000;
    alternate.endAt[0] = now + 1000;
    alternate.musicRankingIds[0] = [789, 448, 791];
    alternate.musics[0] = tracks(789, 448, 791);
    alternate.musicRankingIds[3] = [111];
    const requests = [];
    deps['@/api/getApi'].callAPIAndCacheResponse = async url => {
        requests.push(url);
        return { 329: url.includes('one.test') ? record : alternate };
    };
    const data = await loadEventCatalog(false);
    assert.deepEqual(requests, ['https://one.test/api/events', 'https://two.test/api/events']);
    assert.deepEqual(data[329].musicRankingIds[3], [789, 448, 570]);
    assert.deepEqual(data[329].musicRankingIds[0], [789, 448, 791]);
    assert.equal(record.musicRankingIds[0], null);
});

test('首个数据源只到上一期时继续请求，预告活动不覆盖正在举办的 332', async () => {
    const { events, deps } = setup();
    const { loadEventCatalog } = load('api/eventSchedule', deps);
    const { getPresentEvent } = deps['@/types/Event'];
    const next = event('challenge', tracks(123), now + 180000);
    next.startAt[3] = now + 60000;
    const current = { ...event('versus', tracks(801), now + 10000), musicRankingIds: cn([801]) };
    deps['@/api/getApi'].callAPIAndCacheResponse = async url => url.includes('one.test')
        ? { 331: event('live_try', null) } : { 332: current, 333: next };
    Object.assign(events, await loadEventCatalog(false));
    assert.equal(getPresentEvent(3, now).eventId, 332);
    assert.equal(getPresentEvent(3, now + 20000).eventId, 333);
    assert.equal(getPresentEvent(3, now + 200000).eventId, 333);
    assert.equal(getPresentEvent(0, now), null);
});

test('只有采集资料也能识别活动，组曲合计编号不会误当歌曲 ID', async () => {
    const { events, query, calls, deps } = setup();
    const { loadEventCatalog } = load('api/eventSchedule', deps);
    const { Event } = deps['@/types/Event'];
    const local = { eventType: 'versus', eventName: cn('新活动'), startAt: cn(now - 9000), endAt: cn(now + 10000), musicRankingIds: cn([801]) };
    deps['@/api/getApi'].callAPIAndCacheResponse = async url => {
        if (url.endsWith('/api/events')) return { 332: local };
        throw new Error('offline');
    };
    Object.assign(events, await loadEventCatalog(false));
    assert.equal(new Event(332).scheduleOnly, true);
    await query(1000, undefined, 332);
    events[323].musicRankingIds = cn([1]);
    events[323].musics = [tracks(42), null, null, null, null];
    assert.deepEqual(new Event(323).getRankingMusicIds(3), []);
    await query(1000, 323);
    events[332].musicRankingIds[3] = null;
    await query(1000, 801, 332);
    assert.deepEqual(calls, [[332, 1000, 3, 801], [323, 1000, 3, 1], [332, 1000, 3, 801]]);
});

test('歌曲资料或图片缺失时按 ID 显示歌榜', async () => {
    const { deps } = setup();
    deps['@/components/dataBlock'] = { drawDatablock: ({ list }) => list };
    deps['@/components/list'] = { drawList: ({ text }) => text };
    deps['@/components/list/song'] = { drawSongInList: () => { throw new Error('offline'); } };
    const { drawMusicRankingSongs } = load('components/dataBlock/musicRanking', deps);
    assert.deepEqual(await drawMusicRankingSongs({eventType: 'challenge'}, 3, 448), ['歌曲 ID 448']);
    assert.deepEqual(await drawMusicRankingSongs({eventType: 'versus'}, 3, 801), ['歌曲 ID 801']);
});

test('卡片与称号资料不可用时，前十保留名次、昵称和分数', async () => {
    const { deps } = setup();
    const drawn = [];
    deps['skia-canvas'] = { Canvas: class {
        getContext() { return { fillRect() {}, drawImage: image => drawn.push(image.text) }; }
    } };
    deps['@/types/Card'] = { Card: class { constructor() { throw new Error('no card metadata'); } } };
    deps['@/components/card'] = {};
    deps['@/components/degree'] = {};
    deps['@/types/Degree'] = {};
    deps['@/image/text'] = { drawText: ({ text }) => ({ text, width: 80 }) };
    const { drawPlayerRankingInList } = load('components/list/playerRanking', deps);
    await drawPlayerRankingInList({ ranking: 4, name: '测试', currentPt: 3403467 }, 'white', 3);
    assert.deepEqual(drawn.slice(-3), ['#4', '测试', '3403467分']);
});

test('歌榜忽略空结果，跳过会返回活动总榜的 Bestdori 档线及重定向', async () => {
    const { deps } = setup();
    const { MusicRankingCutoff, MusicRankingCutoffTop } = load('types/MusicRankingCutoff', deps);
    const sources = [];
    deps['@/api/getApi'].callAPIAndCacheResponse = async (url, cache, retries, options) => {
        const { host, pathname } = new URL(url);
        sources.push([host, options.maxRedirects]);
        if (pathname.includes('eventtop')) return host === 'one.test' ? { users: [], points: [] }
            : { users: [{ uid: 1 }], points: [{ timestamp: 10, uid: 1, value: 30 }] };
        return { result: true, cutoffs: host === 'one.test' ? [] : [{ time: 10, ep: 123 }] };
    };
    const border = new MusicRankingCutoff(329, 3, 1000, 448);
    await border.initFull();
    assert.equal(border.latestCutoff.ep, 123);
    assert.deepEqual(sources, [['one.test', 0], ['two.test', 0]]);
    const top = new MusicRankingCutoffTop(329, 3, 448);
    await top.initFull();
    assert.equal(top.getLatestRanking()[0].point, 30);
    assert.deepEqual(sources.slice(2), [['one.test', 0], ['bestdori.com', 0]]);
    deps['@/api/getApi'].callAPIAndCacheResponse = async () => ({ result: true, cutoffs: [] });
    const empty = new MusicRankingCutoff(329, 3, 1000, 570);
    await empty.initFull();
    assert.equal(empty.isExist, false);
    assert.equal(empty.latestCutoff, undefined);
});

test('前十图只合并连续同分采样，保留变分、掉榜间隔和原始排名记录', () => {
    const { deps } = setup();
    const { MusicRankingCutoffTop } = load('types/MusicRankingCutoff', deps);
    const top = new MusicRankingCutoffTop(329, 3, 448);
    const minute = 60_000;
    top.points = [1, 2, 3, 4, 5, 6, 7, 36, 80, 81, 82].map(t => ({
        time: top.startAt + t * minute, uid: 1, value: t < 4 ? 100 : 200,
    }));
    const chart = top.getChartData(true, 30)[1];
    assert.deepEqual(chart.map(p => [Number(p.x) / minute, p.y]), [
        [0, 100], [1, 100], [3, 100], [4, 200], [7, 200], [36, 200], [80, 200], [82, 200],
    ]);
    assert.equal(top.getChartData()[1].length, 12);
    assert.deepEqual(top.getLatestRanking(), [{ uid: 1, point: 200 }]);
});
