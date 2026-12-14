import { callAPIAndCacheResponse } from '@/api/getApi';
import mainAPI from '@/types/_Main';
import { Bestdoriurl, USE_HHWX_SOURCE_PREFER, USE_STAR_VIEWER_SOURCE_PREFER, EVENTRANKING_TURNS, resolveSourceUrls, tierListOfServer } from '@/config';
import { Server } from '@/types/Server';
import { Event, getPresentEvent } from '@/types/Event';
import { predict } from '@/api/cutoff.cjs'
import { logger } from '@/logger';
import { normalizeTimestamp, getDateByServerTimezone, getServerUtcOffset, GetProbablyTimeDifference } from '@/components/list/time';
import { getJsonAndSave } from '@/api/downloader';

const predictServerURL = (process.env.PREDICT_SERVER_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '') + '/predictions/';
const hour = 60 * 60 * 1000;

type CutoffPoint = { time: number; ep: number };
type CutoffResponse = { result?: boolean; cutoffs: CutoffPoint[] };
type PredictionResponse = {
    event_id?: number;
    server?: number;
    tier?: number;
    history?: CutoffPoint[];
    latest_slice?: {
        total_sum_hat: number;
        prefix_curve?: CutoffPoint[];
        issued_at_ms?: number;
        anchor_at_ms?: number;
    } | null;
};

function predictionPoints(points: CutoffPoint[], earliest: number, latest: number): CutoffPoint[] {
    if (!Array.isArray(points)) return [];
    return points.filter(p => Number.isSafeInteger(p?.time) && p.time >= earliest && p.time <= latest
        && Number.isFinite(p.ep) && p.ep > 0);
}

function getLatestCutoffTime(cutoffs?: CutoffPoint[]): number {
    const time = Number(cutoffs?.at(-1)?.time);
    return Number.isFinite(time) ? time : -Infinity;
}

export class Cutoff {
    eventId: number;
    server: Server;
    tier: number;
    isExist = false;
    cutoffs: CutoffPoint[];
    prefix_curve: { time: number, ep: number }[] = [];
    history: { time: number, ep: number }[] = [];
    eventType: string;
    latestCutoff: CutoffPoint;
    rate: number | null;
    predictEP: number;
    startAt: number;
    endAt: number;
    status: 'not_start' | 'in_progress' | 'ended';
    isInitfull: boolean = false;
    useHHWX = USE_HHWX_SOURCE_PREFER;
    useSTAR_VIEWER = USE_STAR_VIEWER_SOURCE_PREFER;
    dailyIncrement = [];
    currentGetDataTime
    constructor(eventId: number, server: Server, tier: number) {
        const event = new Event(eventId)
        //如果活动不存在，直接返回
        if (!event.isExist) {
            this.isExist = false;
            return
        }
        this.eventType = event.eventType
        this.eventId = eventId
        this.server = server
        //如果该档线不在该服的档线列表中，直接返回
        if (!tierListOfServer[Server[server]].includes(tier)) {
            this.isExist = false;
            return
        }
        this.tier = tier
        this.isExist = true;
        // this.startAt = event.startAt[server]
        // this.endAt = event.endAt[server]
        // 当该活动在服务器上尚未存在时，使用预测的时间去推断startAt以及endAt，以解决部分情况下卡死及档线状态不对的问题
        const estimatedStartAt = server == Server.cn && (event.startAt[server] == null || event.endAt[server] == null)
            ? GetProbablyTimeDifference(this.eventId, getPresentEvent(this.server))
            : undefined
        this.startAt = event.startAt[server] ?? estimatedStartAt
        this.endAt = event.endAt[server] ?? (
            estimatedStartAt == null
                ? undefined
                : estimatedStartAt + (event.endAt[Server.jp] - event.startAt[Server.jp])
        )
        this.currentGetDataTime = new Date().getTime()
        //状态
        var time = new Date().getTime()
        if (time < this.startAt) {
            this.status = 'not_start'
        }
        else if (time > this.endAt) {
            this.status = 'ended'
        }
        else {
            this.status = 'in_progress'
        }
    }
    getFinalApiUrl(reverse: boolean) {
        const sources = this.getTrackerSources();
        return sources[reverse ? 1 : 0]?.url ?? sources[0]?.url;
    }
    get hasFinalCutoff(): boolean {
        return this.status === 'ended' && getLatestCutoffTime(this.cutoffs) >= this.endAt;
    }

    async getFinalCutoffsData(forceReadCache = false): Promise<CutoffResponse | null> {
        return await this.tryTrackerSources(forceReadCache);
    }

    private getTrackerSources(): { url: string, name: string }[] {
        return resolveSourceUrls(Server[this.server], EVENTRANKING_TURNS);
    }

    private async tryTrackerSources(forceReadCache: boolean): Promise<CutoffResponse | null> {
        const cacheTime = forceReadCache ? Infinity : 0;
        const sources = this.getTrackerSources();
        const requireFresh = !forceReadCache && this.status === 'in_progress' && [Server.cn, Server.jp].includes(this.server);
        const minimumTime = this.status === 'ended' ? this.endAt : requireFresh ? Date.now() - 45 * 60 * 1000 : -Infinity;
        let fallback: CutoffResponse | null = null;
        let newestTime = -Infinity;

        for (const source of sources) {
            try {
                const data = await callAPIAndCacheResponse(
                    `${source.url}/api/tracker/data?server=${this.server}&event=${this.eventId}&tier=${this.tier}`,
                    cacheTime, 1, { timeout: 5000, maxRedirects: 0 }
                ) as CutoffResponse;
                if (data?.result === false || !Array.isArray(data?.cutoffs)) continue;
                if (!data.cutoffs.length) {
                    fallback ??= data;
                    continue;
                }
                const latestTime = getLatestCutoffTime(data.cutoffs);
                if (!Number.isFinite(latestTime)) continue;
                if (latestTime >= minimumTime) return data;
                if (latestTime > newestTime) {
                    fallback = data;
                    newestTime = latestTime;
                }
                const reason = this.status === 'ended'
                    ? `缺少 ${this.eventId} 期 T${this.tier} 终榜点`
                    : '数据超过45分钟未更新';
                logger('Cutoff.ts/tryTrackerSources', `${source.name} ${reason}，尝试下一个数据源`);
            } catch (e) {
                if (e.response?.status != 404) {
                    logger('Cutoff.ts/tryTrackerSources', `${source.name}获取失败，尝试下一个`);
                }
            }
        }
        return fallback;
    }
    async initFull() {
        if (this.isInitfull) {
            return
        }
        if (this.isExist == false) {
            return
        }
        const useCache = this.status === 'ended' && Date.now() >= this.endAt + 2 * 24 * 60 * 60 * 1000;
        let cutoffData = await this.getFinalCutoffsData(useCache);
        const cachedLatestTime = getLatestCutoffTime(cutoffData?.cutoffs);
        if (useCache && cutoffData && cachedLatestTime < this.endAt) {
            const refreshed = await this.getFinalCutoffsData();
            if (refreshed && getLatestCutoffTime(refreshed.cutoffs) >= cachedLatestTime) {
                cutoffData = refreshed;
            }
        }
        if (!cutoffData || cutoffData.result === false) {
            this.isExist = false;
            return
        }
        this.isExist = true;
        this.cutoffs = cutoffData.cutoffs;
        const latestCutoff = this.cutoffs.at(-1);
        if (!latestCutoff) {
            if (this.status !== 'ended') {
                const event = new Event(this.eventId);
                this.latestCutoff = { time: event.startAt[this.server], ep: 0 };
            }
            this.isInitfull = true;
            return;
        }
        this.latestCutoff = latestCutoff;
        // 只有非国服的本地算法需要 Bestdori 的倍率表。
        const rates = mainAPI['rates'];
        this.rate = this.server !== Server.cn && Array.isArray(rates)
            ? rates.find(item => item.server == this.server && item.type == this.eventType && item.tier == this.tier)?.rate ?? null
            : null;
        try{
            this.getDailyIncrement()
        }
        catch{

        }
        if (this.status == 'in_progress') {
            await this.predict()
        }
        this.isInitfull = true
    }
    // 国服公开日程可能是预告时间。与 bangdream-predict 的 get_start_at 保持一致。
    get predictionAvailableAt(): number {
        const start = new Date(this.startAt);
        const openingHour = this.eventId === 293 ? 16 : [312, 313].includes(this.eventId) ? 14 : 15;
        const opening = start.setUTCHours(openingHour - 8, 0, 0, 0);
        return Math.max(this.startAt, opening) + 24 * hour;
    }

    get predictionText(): string {
        if (this.predictEP > 0) return String(this.predictEP);
        if (this.server !== Server.cn) return '?';
        return Date.now() < this.predictionAvailableAt ? '开场满24小时后开放' : '暂无预测';
    }

    private async predictCN(): Promise<number> {
        this.predictEP = 0;
        this.history = [];
        this.prefix_curve = [];
        const earliest = this.predictionAvailableAt;
        const now = Date.now();
        if (!Number.isFinite(earliest) || now < earliest || now > this.endAt || this.status !== 'in_progress') return 0;
        try {
            const data = await getJsonAndSave(
                `${predictServerURL}${this.eventId}?server=${this.server}&tier=${this.tier}`,
                undefined, undefined, 0, { timeout: 5000, maxRedirects: 0 },
            ) as PredictionResponse;
            const slice = data?.latest_slice;
            if (!slice || !Number.isFinite(slice.total_sum_hat) || slice.total_sum_hat < 1
                || (data.event_id != null && Number(data.event_id) !== Number(this.eventId))
                || (data.server != null && data.server !== this.server)
                || (data.tier != null && data.tier !== this.tier)
                || (slice.issued_at_ms != null && !(slice.issued_at_ms >= earliest && slice.issued_at_ms <= this.endAt))
                || (slice.anchor_at_ms != null && !(slice.anchor_at_ms >= earliest && slice.anchor_at_ms <= this.endAt))) return 0;
            this.history = predictionPoints(data.history, earliest, Date.now());
            // 模型以整点为结算时间，活动日程的 endAt 通常是该整点前一秒。
            this.prefix_curve = predictionPoints(slice.prefix_curve, earliest, this.endAt + 1000);
            this.predictEP = Math.floor(slice.total_sum_hat);
        } catch (e) {
            if (e.response?.status !== 404) {
                logger('Cutoff.ts/predict', `国服 ${this.eventId} 期 T${this.tier} 预测暂不可用: ${e.message}`);
            }
        }
        return this.predictEP;
    }

    async predict(): Promise<number> {
        if (this.isExist == false) {
            return
        }
        if (this.server === Server.cn) return this.predictCN();
        const event = new Event(this.eventId)
        let start_ts = Math.floor(event.startAt[this.server] / 1000)
        let end_ts = Math.floor(event.endAt[this.server] / 1000)
        let cutoff_ts: { time: number, ep: number }[] = []
        for (let i = 0; i < this.cutoffs.length; i++) {
            const element = this.cutoffs[i];
            cutoff_ts.push({ time: Math.floor(element.time / 1000), ep: element.ep })
        }
        try {
            var result = predict(cutoff_ts, start_ts, end_ts, this.rate)
        } catch (e) {
            console.log(e)
            this.predictEP = 0
            return this.predictEP
        }
        this.predictEP = Math.floor(result.ep)
        return this.predictEP
    }
    getPredictionHistory(): { time: number, ep: number }[] {
        if (this.server === Server.cn) return this.history;
        if (this.isExist == false || !this.cutoffs) {
            return []
        }
        const event = new Event(this.eventId)
        const start_ts = Math.floor(event.startAt[this.server] / 1000)
        const end_ts = Math.floor(event.endAt[this.server] / 1000)
        const cutoff_ts: { time: number, ep: number }[] = []
        for (let i = 0; i < this.cutoffs.length; i++) {
            const element = this.cutoffs[i]
            cutoff_ts.push({ time: Math.floor(element.time / 1000), ep: element.ep })
        }
        const history: { time: number, ep: number }[] = []
        for (let i = 0; i < cutoff_ts.length; i++) {
            let result
            try {
                result = predict(cutoff_ts.slice(0, i + 1), start_ts, end_ts, this.rate)
            } catch (e) {
                continue
            }
            if (result && result.ep && !isNaN(result.ep) && result.ep !== 0) {
                history.push({ time: this.cutoffs[i].time, ep: Math.floor(result.ep) })
            }
        }
        return history
    }
    getDaysOfEvent(ts: number) {
        if (!this.startAt) return 0
        const offsetMs = getServerUtcOffset(this.server) * 60 * 60 * 1000
        const eventStartAtTime = normalizeTimestamp(this.startAt)
        const timestamp = normalizeTimestamp(ts)

        const serverStartTime = eventStartAtTime + offsetMs

        const startDate = new Date(serverStartTime)

        const hour = startDate.getUTCHours()
        const minute = startDate.getUTCMinutes()
        const second = startDate.getUTCSeconds()
        const millisecond = startDate.getUTCMilliseconds()

        let firstDayEndServerTime =
            serverStartTime +
            ((86400000 + 4 * 60 * 60 * 1000)
                - hour * 60 * 60 * 1000
                - minute * 60 * 1000
                - second * 1000
                - millisecond)

        const firstDayEndTime = firstDayEndServerTime - offsetMs

        if (timestamp < firstDayEndTime) {
            return 0
        } else {
            return Math.ceil((timestamp - firstDayEndTime) / 86400000)
        }
    }
    getDailyIncrement(){
        let score:number[] = []
        let time:number[] = []
        if (!this.cutoffs || this.cutoffs.length === 0){
            return
        }
        for (const c of this.cutoffs) {
            const timestamp = normalizeTimestamp(c.time)
            const date = getDateByServerTimezone(timestamp, this.server)
            if ((this.server == Server.cn || this.server == Server.tw || this.server == Server.jp) && date.getUTCHours() === 3 && date.getUTCMinutes() === 45) {
                score.push(c.ep)
                time.push(timestamp)
            }
        }
        let dailyIncrement = []
        let dailyIncrementInvaildDays:number[]  = []
        let scoreFinal:number[] = []
        var j = 0   // 临时天数存放
        var cutoffLastDataDays = this.getDaysOfEvent(this.cutoffs[this.cutoffs.length-1].time)   // 最后一个数据的天数
        // 头处理
        if (score.length == 0){
            for (var i = 0;i<=this.getDaysOfEvent(this.cutoffs[this.cutoffs.length-1].time);i++){
                if (this.getDaysOfEvent(this.cutoffs[this.cutoffs.length-1].time) == 0){
                    scoreFinal.push(this.cutoffs[this.cutoffs.length-1].ep)
                    break
                }
                let avgIncrementValue = Math.round(((this.cutoffs[this.cutoffs.length-1].ep)/(this.getDaysOfEvent(this.cutoffs[this.cutoffs.length-1].time))))    // 计算丢失的天数的平均增量
                scoreFinal.push(Math.round(avgIncrementValue * (i+1)))  // 把丢失的天数的数据补全
                dailyIncrementInvaildDays.push(scoreFinal.length-1)  // 记录增量数据不完整的天数位置
                j++ // 增加一天
            }
        }

        for (var i = 0;i<score.length;i++){
            if (score.length == 0) break
            if (this.getDaysOfEvent(time[i]) == j){ // 如果当天相对于活动而言天数是i，说明数据完整
                if (this.getDaysOfEvent(time[i]) == 0){ // 如果是第0天，且有数据，说明第一天虽然不满24小时，但有数据了，就直接把第一天增量设为当天的ep
                    scoreFinal.push(score[i])
                    j++
                }
                else{       // 如果是第i天，且有数据，说明当天数据完整，直接用当天的ep减去前一天的ep就是当天的增量
                    scoreFinal.push(score[i])
                    j++
                }
            }else{  // i跟相对于getDaysOfEvent的结果不一致，说明当天数据不完整，进行插值计算
                // 当i = 0时，就说明要从0开始而不是score[i-1]开始插值
                if (this.getDaysOfEvent(time[i]) > j){  // 如果这个数据是大于标记天数的，则说明需要进行插值计算
                    let lostDays = this.getDaysOfEvent(time[i]) - j +1
                    let avgIncrementValue = Math.round((i==0?(score[i] - 0):(score[i] - score[i-1]))/lostDays)    // 计算丢失的天数的平均增量
                    for (var ld = 0;ld<lostDays;ld++){
                        scoreFinal.push(Math.round(i==0?0+ avgIncrementValue * (ld+1):score[i-1] + avgIncrementValue * (ld+1)))  // 把丢失的天数的数据补全
                        dailyIncrementInvaildDays.push(scoreFinal.length-1)  // 记录增量数据不完整的天数位置
                        j++ // 增加一天
                    }
                }
            }
        }
        // 尾处理 。当尾巴 this.getDaysOfEvent(time[time.length-1])不为1的时候，就说明尾是有多项数据缺失
        if (score.length != 0){
            for(var i = 0;i<cutoffLastDataDays - this.getDaysOfEvent(time[time.length-1]);i++){   // 如果tracker最后一个数据日期跟score最后一个数据的日期有差异，说名是尾巴，要处理
                if (score.length == 0) break
                let avgIncrementValue = Math.round(((this.cutoffs[this.cutoffs.length-1].ep - score[score.length-1]))/(cutoffLastDataDays - this.getDaysOfEvent(time[time.length-1])))    // 计算丢失的天数的平均增量
                scoreFinal.push(Math.round(score[score.length-1] + avgIncrementValue * (i+1)))  // 把丢失的天数的数据补全
                if(cutoffLastDataDays - this.getDaysOfEvent(time[time.length-1]) > 1)dailyIncrementInvaildDays.push(scoreFinal.length-1)
                j++ // 因该是没什么用的了，还是加一下吧
            }
        }
        for (var i = 0;i<scoreFinal.length;i++){   // 计算增量
            if (i == 0){
                dailyIncrement.push(`${Math.round(scoreFinal[i]/10000)}${dailyIncrementInvaildDays.includes(i) ? '!' : ''}`)
            }
            else{
                dailyIncrement.push(`${Math.round((scoreFinal[i] - scoreFinal[i-1])/10000)}${dailyIncrementInvaildDays.includes(i) ? '!' : ''}` )
            }
        }
        this.dailyIncrement = dailyIncrement
    }
    getYesterdayIncrementRate(){
        if (!this.cutoffs || this.cutoffs.length === 0){
            return '无数据'
        }
        let lastCutoffTime = this.cutoffs[this.cutoffs.length-1].time
        // HHWX数据源会在快要结活的时候改为每15分钟抓取一次，因此需要主动规避
        let usePrevPoint = false
        let UTCMin =  getDateByServerTimezone(lastCutoffTime, this.server).getUTCMinutes()
        let UTCHour = getDateByServerTimezone(lastCutoffTime,this.server).getUTCHours()
        let lengthLimit =2
        if (UTCMin < 3 || (UTCMin >= 25 && UTCMin <= 35)){
            lastCutoffTime = this.cutoffs[this.cutoffs.length-2].time
            usePrevPoint = true
        }
        if (UTCMin == 45 && UTCHour == 3) lengthLimit++
        let curEventDays = this.getDaysOfEvent(lastCutoffTime)
        let lastCutoffEp = this.cutoffs[this.cutoffs.length-(usePrevPoint?2:1)].ep

        // 目标时刻：最后一个数据点的UTC时分
        const dateNow = getDateByServerTimezone(lastCutoffTime, this.server)
        const targetUtcHour = dateNow.getUTCHours()
        const targetUtcMinutes = dateNow.getUTCMinutes()
        const targetMinutesOfDay = targetUtcHour * 60 + targetUtcMinutes

        // 收集 3:45 数据点（前天和昨天）
        let score:number[] = []
        let time:number[] = []
        // 收集昨天的所有数据点，用于找最近邻
        let yesterdayPoints: { ep: number, time: number }[] = []

        for (const c of this.cutoffs) {
            const timestamp = normalizeTimestamp(c.time)
            const d = this.getDaysOfEvent(timestamp)
            if (d < (curEventDays-2)){
                continue
            }
            const date = getDateByServerTimezone(timestamp, this.server)
            if ((this.server == Server.cn || this.server == Server.tw || this.server == Server.jp) && date.getUTCHours() === 3 && date.getUTCMinutes() === 45) {
                score.push(c.ep)
                time.push(timestamp)
            }
            // 收集昨天的所有数据点（不管什么时分，全收）
            if (d == (curEventDays - 1)) {
                yesterdayPoints.push({ ep: c.ep, time: timestamp })
            }
        }

        if (score.length < lengthLimit) return '数据缺失'
        if (yesterdayPoints.length == 0) return '数据缺失'

        // 在昨天的数据点中找最接近目标时刻的那个
        let nearestPoint = yesterdayPoints[0]
        let nearestDiff = Infinity
        for (const p of yesterdayPoints) {
            const d = getDateByServerTimezone(p.time, this.server)
            const minutesOfDay = d.getUTCHours() * 60 + d.getUTCMinutes()
            const diff = Math.abs(minutesOfDay - targetMinutesOfDay)
            if (diff < nearestDiff) {
                nearestDiff = diff
                nearestPoint = p
            }
        }

        // score[0] = 前天3:45, score[1] = 昨天3:45
        const dayBeforeYesterdayTime = time[0]
        const dayBeforeYesterdayEp = score[0]
        const yesterdayBaseTime = time[1]
        const yesterdayBaseEp = score[1]
        const yesterdayNearestTime = nearestPoint.time
        const yesterdayNearestEp = nearestPoint.ep

        // 今天的时间跨度：从昨天3:45到现在
        const todayTimeSpan = lastCutoffTime - yesterdayBaseTime
        // 昨天实际数据的时间跨度：从前天3:45到最近邻数据点
        const yesterdayTimeSpan = yesterdayNearestTime - dayBeforeYesterdayTime

        if (todayTimeSpan <= 0 || yesterdayTimeSpan <= 0) return '数据缺失'

        // 今天增量 = 最新ep - 昨天3:45的ep
        let TodaysIncrement = lastCutoffEp - yesterdayBaseEp
        // 昨天实际增量（原始时间跨度下的增量）
        let YesterdaysIncrementRaw = yesterdayNearestEp - dayBeforeYesterdayEp
        // 线性对齐：将昨天的增量按时间比例缩放到今天的等效时长
        let YesterdaysIncrement = Math.round(YesterdaysIncrementRaw * (todayTimeSpan / yesterdayTimeSpan))

        let rate:number = YesterdaysIncrement!=0?TodaysIncrement / YesterdaysIncrement:1
        let result =  `昨天同时刻日增${Math.round((YesterdaysIncrement)/10000)} 现在是昨天的${Math.round(rate * 100)}%${rate*100>=100?'↑':'↓'}`
        return result
    }
    getChartData(setStartToZero = false): { x: Date, y: number }[] {
        if (!this.isExist || (this.status === 'ended' && !this.latestCutoff)) {
            return [];
        }
        let chartData: { x: Date, y: number }[] = [];
        if (setStartToZero) {
            chartData.push({ x: new Date(0), y: 0 });
        } else {
            chartData.push({ x: new Date(this.startAt), y: 0 });
        }

        // 在访问 this.cutoffs[0].time 之前检查 this.cutoffs 是否存在且长度大于0
        let tempTime = this.cutoffs && this.cutoffs.length > 0 ? this.cutoffs[0].time : null;
        // 如果 tempTime 为 null，则后续逻辑应当考虑这种情况以避免错误

        for (let i = 0; i < this.cutoffs.length; i++) {
            const element = this.cutoffs[i];
            if (setStartToZero) {
                // 确保 tempTime 不为 null 才执行减法操作
                chartData.push({ x: tempTime ? new Date(element.time - this.startAt) : new Date(0), y: element.ep });
            } else {
                chartData.push({ x: new Date(element.time), y: element.ep });
            }
            tempTime = element.time;
        }
        return chartData;
    }

}
