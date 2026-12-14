import { Server } from '@/types/Server';
import { Event } from '@/types/Event';
import { Bestdoriurl, MUSICRANKING_TOP_TURNS, MUSICRANKING_TURNS } from '@/config';
import { predict } from '@/api/cutoff.cjs';
import { callRankingSources } from '@/api/rankingSources';

type MusicRankingBorderPoint = {
    time: number;
    ep: number;
};

type MusicRankingBorderResponse = {
    result: boolean;
    cutoffs: MusicRankingBorderPoint[];
};

type MusicRankingTopPoint = {
    timestamp?: number;
    time?: number;
    uid: number;
    value: number;
};

type MusicRankingPlayer = {
    uid: number;
    name: string;
    introduction: string;
    rank: number;
    sid: number;
    strained: number;
    degrees: number[];
};

type MusicRankingTopResponse = {
    result?: boolean;
    points: MusicRankingTopPoint[];
    users: MusicRankingPlayer[];
};

function validTopPoint(point: MusicRankingTopPoint): boolean {
    return point != null && Number.isFinite(Number(point.time ?? point.timestamp))
        && Number.isFinite(point.uid) && Number.isFinite(point.value);
}

export class MusicRankingCutoff {
    eventId: number;
    server: Server;
    tier: number;
    musicId: number;
    isExist = false;
    cutoffs: { time: number, ep: number }[];
    latestCutoff: { time: number, ep: number };
    predictEP: number;
    startAt: number;
    endAt: number;
    status: 'not_start' | 'in_progress' | 'ended';
    isInitfull: boolean = false;
    event: Event;

    constructor(eventId: number, server: Server, tier: number, musicId: number) {
        this.eventId = eventId;
        this.server = server;
        this.tier = tier;
        this.musicId = musicId;
        this.event = new Event(eventId);

        if (!this.event.isExist) {
            this.isExist = false;
            return;
        }

        const startAt = this.event.startAt[server];
        const endAt = this.event.endAt[server];
        if (startAt == null || endAt == null) {
            this.isExist = false;
            return;
        }

        this.startAt = startAt;
        this.endAt = endAt;
        this.isExist = tier > 0;

        const time = Date.now();
        if (time < this.startAt) {
            this.status = 'not_start';
        } else if (time > this.endAt) {
            this.status = 'ended';
        } else {
            this.status = 'in_progress';
        }
    }

    async initFull() {
        if (this.isInitfull || !this.isExist) {
            return;
        }

        const cutoffData = await this.getFinalCutoffsData();
        if (!cutoffData?.cutoffs?.length || cutoffData.result === false) {
            this.isExist = false;
            return;
        }

        this.cutoffs = cutoffData.cutoffs;
        this.latestCutoff = this.cutoffs[this.cutoffs.length - 1];
        if (this.status === 'in_progress') {
            this.predict();
        }
        this.isInitfull = true;
    }

    async getFinalCutoffsData(): Promise<MusicRankingBorderResponse | undefined> {
        return callRankingSources<MusicRankingBorderResponse>(
            this.server,
            MUSICRANKING_TURNS,
            `/api/tracker/data?server=${<number>this.server}&event=${this.eventId}&tier=${this.tier}&mid=${this.musicId}`,
            0, 1,
            data => data?.result !== false && Array.isArray(data?.cutoffs) && data.cutoffs.length > 0
                && data.cutoffs.every(point => Number.isFinite(point?.time) && Number.isFinite(point?.ep)),
            // SpeedTracker 无数据时会重定向到 Bestdori，其档线接口忽略 mid 并返回活动总榜。
            { timeout: 10000, maxRedirects: 0, excludeUrls: [Bestdoriurl] },
        );
    }

    predict(): number {
        if (this.isExist === false || !this.cutoffs || this.cutoffs.length === 0) {
            this.predictEP = 0;
            return this.predictEP;
        }

        const last = this.cutoffs[this.cutoffs.length - 1];
        if (last.time >= this.endAt) {
            this.predictEP = last.ep;
            return this.predictEP;
        }

        const start_ts = Math.floor(this.startAt / 1000);
        const end_ts = Math.floor(this.endAt / 1000);
        const cutoff_ts: { time: number, ep: number }[] = [];

        for (let i = 0; i < this.cutoffs.length; i++) {
            const element = this.cutoffs[i];
            cutoff_ts.push({
                time: Math.floor(element.time / 1000),
                ep: element.ep
            });
        }

        try {
            const result = predict(cutoff_ts, start_ts, end_ts, null);
            if (result && !isNaN(result.ep)) {
                this.predictEP = Math.floor(result.ep);
            } else {
                this.predictEP = last.ep;
            }
        } catch {
            this.predictEP = last.ep;
        }

        return this.predictEP;
    }

    getPredictionHistory(): { time: number, ep: number }[] {
        if (this.isExist == false || !this.cutoffs) {
            return [];
        }
        const event = new Event(this.eventId);
        const start_ts = Math.floor(event.startAt[this.server] / 1000);
        const end_ts = Math.floor(event.endAt[this.server] / 1000);
        const cutoff_ts: { time: number, ep: number }[] = [];
        for (let i = 0; i < this.cutoffs.length; i++) {
            const element = this.cutoffs[i];
            cutoff_ts.push({ time: Math.floor(element.time / 1000), ep: element.ep });
        }
        const history: { time: number, ep: number }[] = [];
        for (let i = 0; i < cutoff_ts.length; i++) {
            let result;
            try {
                result = predict(cutoff_ts.slice(0, i + 1), start_ts, end_ts, null);
            } catch {
                continue;
            }
            if (result && result.ep && !isNaN(result.ep) && result.ep !== 0) {
                history.push({ time: this.cutoffs[i].time, ep: Math.floor(result.ep) });
            }
        }
        return history;
    }

    getChartData(setStartToZero = false): { x: Date, y: number }[] {
        if (this.isExist == false) {
            return [];
        }
        const chartData: { x: Date, y: number }[] = [];
        const startY = this.cutoffs && this.cutoffs.length > 0
            ? Math.min(...this.cutoffs.slice(0, 10).map(c => c.ep))
            : 0;
        if (setStartToZero) {
            chartData.push({ x: new Date(0), y: startY });
        } else {
            chartData.push({ x: new Date(this.startAt), y: startY });
        }

        for (let i = 0; i < this.cutoffs.length; i++) {
            const element = this.cutoffs[i];
            if (setStartToZero) {
                chartData.push({ x: new Date(element.time - this.startAt), y: element.ep });
            } else {
                chartData.push({ x: new Date(element.time), y: element.ep });
            }
        }
        return chartData;
    }
}

export class MusicRankingCutoffTop {
    eventId: number;
    server: Server;
    musicId: number;
    startAt: number;
    endAt: number;
    status: 'not_start' | 'in_progress' | 'ended';
    isInitfull: boolean = false;
    isExist = false;
    points: {
        time: number,
        uid: number,
        value: number
    }[];
    users: {
        uid: number,
        name: string,
        introduction: string,
        rank: number,
        sid: number,
        strained: number,
        degrees: number[]
        ranking: number,
        currentPt: number
    }[];
    event: Event;

    constructor(eventId: number, server: Server, musicId: number) {
        this.eventId = eventId;
        this.server = server;
        this.musicId = musicId;
        this.event = new Event(eventId);

        if (!this.event.isExist) {
            this.isExist = false;
            return;
        }

        const startAt = this.event.startAt[server];
        const endAt = this.event.endAt[server];
        if (startAt == null || endAt == null) {
            this.isExist = false;
            return;
        }

        this.startAt = startAt;
        this.endAt = endAt;
        this.isExist = true;

        const time = Date.now();
        if (time < this.startAt) {
            this.status = 'not_start';
        } else if (time > this.endAt) {
            this.status = 'ended';
        } else {
            this.status = 'in_progress';
        }
    }

    async initFull(_interval = 3600000) {
        if (!this.isExist || this.isInitfull) {
            return;
        }
        const topData = await callRankingSources<MusicRankingTopResponse>(
            this.server,
            MUSICRANKING_TOP_TURNS,
            `/api/eventtop/data?server=${<number>this.server}&event=${this.eventId}&mid=${this.musicId}`,
            0, 1,
            data => data?.result !== false && Array.isArray(data?.users) && data.users.length > 0
                && Array.isArray(data.points) && data.points.some(validTopPoint),
            { timeout: 15000, maxRedirects: 0 },
        );
        if (topData == undefined) {
            this.isExist = false;
            return;
        }
        this.points = (topData.points ?? []).filter(validTopPoint).map((point) => ({
            time: Number(point.time ?? point.timestamp),
            uid: point.uid,
            value: point.value,
        }));
        this.users = (topData.users ?? []).map((user) => ({
            ...user,
            ranking: 0,
            currentPt: 0,
        }));
        if (this.points.length == 0 || this.users.length == 0) {
            this.isExist = false;
            return;
        }

        const latestRanking = this.getLatestRanking();
        for (let i = 0; i < this.users.length; i++) {
            for (let j = 0; j < latestRanking.length; j++) {
                if (this.users[i].uid == latestRanking[j].uid) {
                    this.users[i].ranking = j + 1;
                    this.users[i].currentPt = latestRanking[j].point;
                    break;
                }
            }
        }
        this.isInitfull = true;
    }

    getChartData(setStartToZero = false, maxGapMinutes = 0): { [key: number]: { x: Date, y: number }[] } {
        if (this.isExist == false) {
            return;
        }
        const startY = this.points && this.points.length > 0
            ? Math.min(...this.points.slice(0, 10).map(p => p.value))
            : 0;
        const chartData: { [key: number]: { x: Date, y: number }[] } = {};
        const offset = setStartToZero ? this.startAt : 0;
        const maxGap = maxGapMinutes * 60_000;
        for (const { uid, time, value } of this.points) {
            const series = chartData[uid] ??= [{ x: new Date(this.startAt - offset), y: startY }];
            const x = time - offset;
            const last = series[series.length - 1];
            const previous = series[series.length - 2];
            // 同分的水平线只需端点，保留采集中断处，避免压缩后被图表当成长时间断档。
            if (maxGap > 0 && series.length >= 3 && previous.y === value && last.y === value
                && previous.x <= last.x && last.x.getTime() <= x && x - previous.x.getTime() <= maxGap) {
                last.x.setTime(x);
            } else {
                series.push({ x: new Date(x), y: value });
            }
        }
        return chartData;
    }

    getLatestRanking(): { uid: number, point: number }[] {
        if (!this.points?.length) return [];
        const latestTime = this.points.reduce((latest, point) => Math.max(latest, point.time), -Infinity);
        const rankingByUid = new Map<number, { uid: number, point: number }>();
        for (const { time, uid, value } of this.points) {
            if (time === latestTime) {
                rankingByUid.set(uid, { uid, point: value });
            }
        }
        return [...rankingByUid.values()].sort((a, b) => b.point - a.point).slice(0, 10);
    }

    getUserByUid(id: number): {
        uid: number,
        name: string,
        introduction: string,
        rank: number,
        sid: number,
        strained: number,
        degrees: number[]
        ranking: number,
        currentPt: number
    } {
        for (let i = 0; i < this.users.length; i++) {
            if (this.users[i].uid == id) {
                return this.users[i];
            }
        }
        return;
    }

    getUserNameById(id: number): string {
        for (let i = 0; i < this.users.length; i++) {
            if (this.users[i].uid == id) {
                return this.users[i].name;
            }
        }
        return;
    }
}
