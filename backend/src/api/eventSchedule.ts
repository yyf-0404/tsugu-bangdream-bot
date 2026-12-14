import { callAPIAndCacheResponse } from '@/api/getApi';
import { BestdoriapiPath, Bestdoriurl, EVENT_SCHEDULE_TURNS, resolveSourceUrls } from '@/config';
import { logger } from '@/logger';
import { Server } from '@/types/Server';

type Times = (string | number | null)[];
type Schedule = {
    eventType: string;
    eventName: (string | null)[];
    startAt: Times;
    endAt: Times;
    bestdoriStartAt?: Times;
    musics?: ({ musicId: number }[] | null)[];
    musicRankingIds?: (number[] | null)[];
};
export type EventList = Record<string, Schedule>;

function validDates(event: Schedule, server: Server) {
    const start = Number(event?.startAt?.[server]);
    const end = Number(event?.endAt?.[server]);
    return Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) && end > start;
}

function catalog(data: object): EventList | undefined {
    if (!data || Array.isArray(data)) return;
    const entries = Object.entries(data as EventList).filter(([id, event]) =>
        /^[1-9]\d*$/.test(id) && (event?.eventType || Array.isArray(event?.musicRankingIds)) && Array.isArray(event.eventName)
        && Array.isArray(event.startAt) && Array.isArray(event.endAt));
    if (entries.length) return Object.fromEntries(entries);
}

// 一个实例通常同时提供多服的活动列表。每轮刷新只向同一个地址请求一次。
async function trackerCatalogs(useCache: boolean) {
    const now = Date.now();
    const requests = new Map<string, Promise<EventList | undefined>>();
    return Promise.all([Server.cn, Server.jp, Server.en, Server.tw, Server.kr].map(async server => {
        let latest: EventList | undefined;
        let latestEnd = 0;
        for (const { url, name } of resolveSourceUrls(Server[server], EVENT_SCHEDULE_TURNS)) {
            if (url === Bestdoriurl) continue;
            if (!requests.has(url)) {
                const request = callAPIAndCacheResponse(`${url}/api/events`, useCache ? Infinity : 60, 1, { timeout: 4000, maxRedirects: 0 })
                    .then(catalog).catch(() => {
                        logger('eventSchedule', `${name} 活动列表不可用，尝试下一个数据源`);
                        return undefined;
                    });
                requests.set(url, request);
            }
            const events = await requests.get(url);
            for (const event of Object.values(events ?? {})) {
                if (!validDates(event, server)) continue;
                const end = Number(event.endAt[server]);
                if (Number(event.startAt[server]) <= now && now <= end) return { server, events };
                // 首选源可能只同步到上一期。休息日则保留最新的有效列表。
                if (end > latestEnd) {
                    latestEnd = end;
                    latest = events;
                }
            }
        }
        return { server, events: latest };
    }));
}

/** 优先使用 SpeedTracker 活动列表。旧接口只有日程时，仍可从 Bestdori 补全其余资料。 */
export async function loadEventCatalog(useCache: boolean, previous: EventList = {}): Promise<EventList> {
    const trackers = await trackerCatalogs(useCache);
    let base = trackers.find(({ events }) => events &&
        Object.values(events).some(event => Array.isArray(event.musicRankingIds)))?.events;
    if (!base) {
        try {
            base = catalog(await callAPIAndCacheResponse(Bestdoriurl + BestdoriapiPath.events, useCache ? Infinity : 0, 1, { timeout: 5000 }));
        } catch {
            logger('eventSchedule', 'Bestdori 活动列表不可用，保留已获取的活动资料');
        }
    }
    const result: EventList = { ...previous };
    for (const [id, entry] of Object.entries(base ?? {})) {
        result[id] = {
            ...previous[id], ...entry,
            eventType: entry.eventType || previous[id]?.eventType,
            bestdoriStartAt: entry.bestdoriStartAt,
        };
    }
    for (const { server, events } of trackers) {
        for (const [id, source] of Object.entries(events ?? previous)) {
            if (!validDates(source, server)) continue;
            const entry = result[id] ?? source;
            if (!events && validDates(entry, server)) continue;
            const target = result[id] = {
                ...entry,
                startAt: [...entry.startAt],
                endAt: [...entry.endAt],
                eventName: [...entry.eventName],
            };
            if (source.bestdoriStartAt) target.bestdoriStartAt = source.bestdoriStartAt;
            else if (String(entry.startAt[server]) !== String(source.startAt[server])) target.bestdoriStartAt ??= entry.startAt;
            target.startAt[server] = source.startAt[server];
            target.endAt[server] = source.endAt[server];
            target.eventName[server] = source.eventName[server] || entry.eventName[server] || null;
            if (source.musics?.[server]?.length) {
                target.musics = [...(entry.musics ?? [])];
                target.musics[server] = source.musics[server];
            }
            if (source.musicRankingIds?.[server]?.length) {
                target.musicRankingIds = [...(entry.musicRankingIds ?? [])];
                target.musicRankingIds[server] = source.musicRankingIds[server];
            }
        }
    }
    return result;
}
