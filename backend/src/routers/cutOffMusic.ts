import express from 'express';
import { body } from 'express-validator';
import { Request, Response } from 'express';
import { middleware } from '@/routers/middleware';
import { listToBase64 } from '@/routers/utils';
import { isServer, Server, getServerByServerId } from '@/types/Server';
import { Event, getPresentEvent } from '@/types/Event';
import { Song } from '@/types/Song';
import { serverNameFullList } from '@/config';
import { drawMusicRankingCutoffDetail } from '@/view/musicRankingCutoffDetail';
import { drawMusicRankingCutoffTop } from '@/view/musicRankingCutoffTop';
import { logger } from '@/logger';

const router = express.Router();

router.post(
    '/',
    [
        body('mainServer').custom(isServer),
        body('tier').isInt({ min: 1 }).toInt(),
        body('eventId').optional().isInt({ min: 1 }).toInt(),
        body('music').optional().custom(value => {
            if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return Boolean(value.trim());
            return ['number', 'string'].includes(typeof value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
        }),
        body('compress').optional().isBoolean(),
    ],
    middleware,
    async (req: Request, res: Response) => {
        const { mainServer, tier, eventId, music, compress } = req.body;
        try {
            const result = await commandCutOffMusic(
                getServerByServerId(mainServer),
                tier,
                compress,
                music,
                eventId
            );
            res.send(listToBase64(result));
        } catch (e) {
            console.log(e);
            res.status(500).send({ status: 'failed', data: '内部错误' });
        }
    }
);

function matchesMusic(id: number, query: string): boolean {
    const song = new Song(id);
    if (!song.isExist) return false;
    const aliases = [...(song.musicTitle ?? []), ...(song.nickname?.split(',') ?? [])];
    return aliases.some(title => title?.trim().toLowerCase().includes(query));
}

export async function commandCutOffMusic(
    mainServer: Server,
    tier: number,
    compress: boolean,
    music?: number | string,
    eventId?: number
): Promise<Array<Buffer | string>> {
    if (!tier) {
        return ['请输入排名'];
    }
    if (typeof music === 'string') {
        music = music.trim().toLowerCase();
        if (/^\d+$/.test(music)) music = Number(music);
    }
    let event = eventId ? new Event(eventId) : getPresentEvent(mainServer);
    // 单个数字兼容旧版歌曲 ID。命中本期曲目时只查该曲，否则按活动 ID 查全部。
    if (eventId === undefined && typeof music === 'number' &&
        !(event?.eventType === 'medley' && music === 1) && !event?.getRankingMusicIds(mainServer).includes(music)) {
        eventId = music;
        event = new Event(eventId);
        music = undefined;
    }
    const serverName = serverNameFullList[mainServer];
    if (!event?.isExist) {
        return [eventId ? `错误: 活动${eventId}不存在` : `错误: ${serverName}暂无活动`];
    }
    if (event.startAt[mainServer] == null || event.endAt[mainServer] == null) {
        return [`错误: 活动${event.eventId}在${serverName}尚未举办`];
    }

    const ids = event.getRankingMusicIds(mainServer);
    const noRanking = `错误: 活动${event.eventId}在${serverName}没有歌榜数据`;
    const medley = event.eventType === 'medley';
    // 旧服缺少曲目资料时，显式指定活动与单曲仍可直接核实本服榜单。
    if (!ids.length && eventId && typeof music === 'number' && ['challenge', 'versus'].includes(event.eventType)) {
        ids.push(music);
    }
    if (!ids.length && !medley) return [noRanking];
    let targets = ids;
    if (music !== undefined) {
        const query = music;
        const id = typeof query === 'number' ? query : ids.find(id => matchesMusic(id, query));
        if (!ids.includes(id) && !(medley && id === 1)) {
            return [`错误: 未在活动歌曲中匹配到 "${music}"`];
        }
        targets = [id];
    }
    // SpeedTracker 的组曲是三首合计的一张榜，mid=1，不是歌曲 1。
    if (medley) targets = [1];

    const result: Array<Buffer | string> = [];
    const missing: number[] = [];
    const failed: number[] = [];
    // 按活动曲序逐张生成，避免同时持有多首歌的完整前十历史和画布。
    for (const mid of targets) {
        try {
            const response = tier === 10
                ? await drawMusicRankingCutoffTop(event.eventId, mainServer, compress, mid)
                : await drawMusicRankingCutoffDetail(event.eventId, tier, mainServer, compress, mid);
            if (response.some(Buffer.isBuffer)) {
                result.push(...response);
            } else {
                missing.push(mid);
            }
        } catch (error) {
            logger('cutOffMusic', `活动 ${event.eventId} 歌榜 ${mid} 查询失败: ${error.message}`);
            failed.push(mid);
        }
    }
    if (failed.length) {
        const label = medley ? '组曲' : `歌曲 ${failed.join('、')}`;
        result.push(`${label} 的 T${tier} 歌榜查询失败，请稍后重试`);
    }
    if (!result.length) return [`${serverName}活动 ${event.eventId} 暂无 T${tier} 歌榜数据`];
    if (missing.length && event.musics?.[mainServer]?.length) {
        result.push(`歌曲 ${missing.join('、')} 暂无 T${tier} 歌榜数据`);
    }
    return result;
}

export { router as cutOffMusicRouter };
