import { drawDatablock } from '@/components/dataBlock';
import { drawList, line } from '@/components/list';
import { drawSongInList } from '@/components/list/song';
import { logger } from '@/logger';
import { Event } from '@/types/Event';
import { Server } from '@/types/Server';
import { Song } from '@/types/Song';

async function drawRankedSong(id: number, server: Server) {
    // 排名由本服榜单确定，歌曲资料和封面还没同步时也能展示分数。
    try {
        const song = new Song(id);
        if (song.isExist && song.musicTitle?.some(Boolean)) {
            return await drawSongInList(song, undefined, undefined, [server]);
        }
    } catch (error) {
        logger('cutOffMusic', `歌曲 ${id} 展示资料不可用，改用 ID。 ${error.message}`);
    }
    return drawList({ text: `歌曲 ID ${id}` });
}

export async function drawMusicRankingSongs(event: Event, server: Server, mid: number) {
    const medley = event.eventType === 'medley';
    const ids = medley ? event.getRankingMusicIds(server) : [mid];
    const list = [];
    for (const id of ids) {
        if (list.length) list.push(line);
        list.push(await drawRankedSong(id, server));
    }
    if (!ids.length) list.push(drawList({ text: '暂无组曲曲目信息' }));
    return drawDatablock({ list, topLeftText: medley ? '组曲合计' : undefined, maxWidth: 800 });
}
