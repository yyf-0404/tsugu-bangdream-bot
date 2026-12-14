import { callAPIAndCacheResponse } from '@/api/getApi';
import { Image, loadImage } from 'skia-canvas'
import { downloadFileCache } from '@/api/downloadFileCache'
import { Server, getServerByPriority } from '@/types/Server'
import mainAPI, { eventCharacterParameterBonusFix } from '@/types/_Main';
import { Attribute } from '@/types/Attribute';
import { Character } from '@/types/Character';
import { globalDefaultServer, Bestdoriurl } from '@/config';
import { stringToNumberArray } from '@/types/utils'
import { Card } from './Card';

var eventDataCache = {}
import { GetProbablyTimeDifference } from '@/components/list/time';
import { arraysEqual } from '@/api/utils';

const typeName = {
    "story": "一般活动 (协力)",
    "versus": "竞演LIVE (对邦)",
    "live_try": "LIVE试炼 (EX)",
    "challenge": "挑战LIVE (CP)",
    "mission_live": "任务LIVE (协力)",
    "festival": "团队LIVE FES (5v5)",
    "medley": "组曲LIVE (3组曲)"
}
export interface EventTeamListEntry {
    eventId: number;
    teamId: number;
    teamName: string;
    iconFileName: string;
    themeTitle: string;
}

export interface EventTeamList {
    entries: EventTeamListEntry[];
}
export class Event {
    eventId: number;
    isExist: boolean = false;
    scheduleOnly: boolean = false;
    isInitFull = false;
    eventType: string;
    eventName: Array<string | null>;
    bannerAssetBundleName: string;
    startAt: Array<number | null>;
    endAt: Array<number | null>;
    attributes: Array<{
        attribute: "happy" | "cool" | "powerful" | "pure";
        percent: number;
    }>;
    characters: Array<{
        characterId: number;
        percent: number;
    }>;
    eventAttributeAndCharacterBonus: {
        pointPercent: number;
        parameterPercent: number;
    }
    members: Array<{
        eventId: number;
        situationId: number;
        percent: number;
        seq: number;
    }>;
    musicRankingIds?: Array<number[] | null>
    musics?: Array<
        Array<
            {
                musicId: number,
                musicRankingRewards?: Array<{
                    fromRank: number,
                    toRank: number,
                    resourceType: string,
                    resourceId: number,
                    quantity: number
                }>
            }
        >
        | null>
    rewardCards: Array<number>
    teamList: EventTeamList = { entries: [] };
    //other
    //enableFlag: Array<null>;
    assetBundleName: string;
    publicStartAt: Array<number | null>;
    publicEndAt: Array<number | null>;
    /*
    distributionStartAt: Array<number | null>;
    distributionEndAt: Array<number | null>;
    bgmAssetBundleName: string;
    bgmFileName: string;
    aggregateEndAt: Array<number | null>;
    exchangeEndAt: Array<number | null>;
    */
    pointRewards: Array<
        Array<
            {
                point: string,
                rewardType: string,
                rewardId?: number
                rewardQuantity: number,
            }
        >
        | null
    >
    rankingRewards: Array<
        Array<
            {
                fromRank: number,
                toRank: number,
                rewardType: string,
                rewardId: number
                rewardQuantity: number,
            }
        >
        | null
    >
    eventCharacterParameterBonus?: {//偏科
        performance?: number,
        technique?: number,
        visual?: number
    } = {}

    limitBreaks: Array<Array<number>>
    themeTitle:string[]
    //以下用于模糊搜索
    characterId: number[]
    attribute: string[]
    bandId: number[]

    isInitfull: boolean = false

    constructor(eventId: number) {
        this.eventId = eventId
        const eventData = mainAPI['events'][eventId.toString()]
        if (eventData == undefined) {
            this.isExist = false;
            return
        }
        this.isExist = true;
        this.scheduleOnly = !Array.isArray(eventData.attributes) || !Array.isArray(eventData.characters)
        this.assetBundleName = eventData['assetBundleName']
        this.eventType = eventData['eventType'];
        this.eventName = eventData['eventName'];
        this.bannerAssetBundleName = eventData['bannerAssetBundleName'];
        this.startAt = stringToNumberArray(eventData['startAt']);
        this.endAt = stringToNumberArray(eventData['endAt']);
        this.attributes = eventData['attributes'] ?? [];
        this.characters = eventData['characters'] ?? [];
        this.members = eventData['members'] ?? [];
        this.musics = eventData['musics'];
        this.musicRankingIds = eventData['musicRankingIds'];
        this.rewardCards = eventData['rewardCards'] ?? [];
        this.publicStartAt = stringToNumberArray(eventData['publicStartAt'] ?? []);
        this.publicEndAt = stringToNumberArray(eventData['publicEndAt'] ?? []);
        this.teamList = eventData['teamList'] ?? { entries: [] };
        //用于模糊搜索
        this.characterId = []
        for (let i = 0; i < this.characters.length; i++) {
            const element = this.characters[i];
            this.characterId.push(element.characterId)
        }
        this.attribute = []
        for (let i = 0; i < this.attributes.length; i++) {
            const element = this.attributes[i];
            this.attribute.push(element.attribute)
        }
        //如果所有character来自同一个band，则bandId为该bandId
        this.bandId = []
        let isSameBand = true
        for (var i = 0; i < this.characters.length; i++) {
            if (new Character(this.characters[i].characterId).bandId != new Character(this.characters[0].characterId).bandId) {
                isSameBand = false
                break
            }
        }
        if (isSameBand && this.characters.length) {
            this.bandId.push(new Character(this.characters[0].characterId).bandId)
        }
        else {
            this.bandId.push(0)
        }
    }
    getRankingMusicIds(server: Server): number[] {
        // 组曲的 mid=1 只标识合计榜，不能作为曲目展示。
        const captured = this.musicRankingIds?.[server];
        if (this.eventType !== 'medley' && captured?.length) {
            return [...new Set(captured.filter(id => Number.isSafeInteger(id) && id > 0))];
        }
        const local = this.musics?.[server];
        // 旧接口没有采集清单时才借用其他服候选，分数始终向本服核实。
        const tracks = local?.length || this.musicRankingIds || this.eventType === 'medley'
            ? local ?? [] : (this.musics ?? []).flatMap(list => list ?? []);
        const ids = tracks.map(track => track.musicId).filter(id => Number.isSafeInteger(id) && id > 0);
        return [...new Set(ids)];
    }
    async initFull(useCache: boolean = true) {
        if (this.isInitFull) {
            return
        }

        if (this.isExist == false) {
            return
        }
        const eventData = await this.getData(!useCache)
        this.isInitFull = true;
        this.eventType ??= eventData['eventType'];
        this.eventName = this.eventName.map((name, i) => name ?? eventData['eventName'][i]);
        this.assetBundleName ??= eventData['assetBundleName'];
        this.bannerAssetBundleName ??= eventData['bannerAssetBundleName'];
        this.startAt = stringToNumberArray(eventData['startAt']).map((time, i) => this.startAt[i] ?? time);
        this.endAt = stringToNumberArray(eventData['endAt']).map((time, i) => this.endAt[i] ?? time);
        this.attributes = eventData['attributes'];
        this.characters = eventData['characters'];
        this.eventAttributeAndCharacterBonus = eventData['eventAttributeAndCharacterBonus'];
        // 详情可补奖励信息，不能替换本服采集到的曲目或顺序。
        this.musics = eventData['musics']?.map((list, i) => {
            const local = this.musics?.[i];
            if (!local?.length) return list;
            return local.map(track => list?.find(item => item.musicId === track.musicId) ?? track);
        }) ?? this.musics;
        if (!this.rewardCards.length) this.rewardCards = eventData['rewardCards'] ?? [];
        this.scheduleOnly = false;
        //other
        //this.enableFlag = eventData['enableFlag'];
        this.publicStartAt = stringToNumberArray(eventData['publicStartAt']).map((time, i) => this.publicStartAt[i] ?? time);
        this.publicEndAt = stringToNumberArray(eventData['publicEndAt']).map((time, i) => this.publicEndAt[i] ?? time);
        this.pointRewards = eventData['pointRewards'];
        this.rankingRewards = eventData['rankingRewards'];
        this.teamList = eventData['teamList'] ?? { entries: [] };
        this.themeTitle = eventData['themeTitle']??[];
        /*
        this.distributionStartAt = eventData['distributionStartAt'];
        this.distributionEndAt = eventData['distributionEndAt'];
        this.bgmAssetBundleName = eventData['bgmAssetBundleName'];
        this.bgmFileName = eventData['bgmFileName'];
        this.aggregateEndAt = eventData['aggregateEndAt'];
        this.exchangeEndAt = eventData['exchangeEndAt'];
        */
        if (eventData['eventCharacterParameterBonus'] != undefined) {
            this.eventCharacterParameterBonus = eventData['eventCharacterParameterBonus']
        }

        this.limitBreaks = Array.from({ length: 6 }, () => (new Array<number>(5)).fill(0))
        for (const { rarity, rank, percent } of eventData["limitBreaks"]) {
            this.limitBreaks[rarity][rank] = percent
        }

        this.isInitfull = true
    }
    async getData(update: boolean = true) {
        var time = update ? 0 : 1 / 0
        var eventData = await callAPIAndCacheResponse(`${Bestdoriurl}/api/events/${this.eventId}.json`, time);
        eventData["eventCharacterParameterBonus"] = eventData["eventCharacterParameterBonus"] ?? eventCharacterParameterBonusFix[this.eventId.toString()]
        const summary = mainAPI['events'][this.eventId.toString()]
        if (!update && !arraysEqual(eventData['startAt'], summary.bestdoriStartAt ?? summary.startAt)){
            eventData = await callAPIAndCacheResponse(`${Bestdoriurl}/api/events/${this.eventId}.json`, 0)
        }
        return eventData
    }
    async getBannerImage(displayedServerList: Server[] = globalDefaultServer): Promise<Image> {
        if (!displayedServerList) displayedServerList = globalDefaultServer
        // 排名源已发布活动时间时，Bestdori 可能还没有本服素材。
        const assetDates = mainAPI['events'][this.eventId]?.bestdoriStartAt ?? this.startAt
        var server = getServerByPriority(assetDates, displayedServerList)
        try {
            var BannerImageBuffer = await downloadFileCache(`${Bestdoriurl}/assets/${Server[server]}/event/${this.assetBundleName}/images_rip/banner.png`, false)
            return await loadImage(BannerImageBuffer)
        } catch (e) {
            var server = Server.jp
            var BannerImageBuffer = await downloadFileCache(`${Bestdoriurl}/assets/${Server[server]}/homebanner_rip/${this.bannerAssetBundleName}.png`)
            return await loadImage(BannerImageBuffer)
        }
    }
    async getEventBGImage(): Promise<Image> {
        var server = getServerByPriority(this.startAt)
        var BGImageBuffer = await downloadFileCache(`${Bestdoriurl}/assets/${Server[server]}/event/${this.assetBundleName}/topscreen_rip/bg_eventtop.png`)
        return await loadImage(BGImageBuffer)
    }
    //活动规则轮播图
    async getEventSlideImage(tempServer: Server): Promise<Image[]> {
        const server = getServerByPriority(this.startAt, [tempServer])
        const result: Image[] = []
        const baseUrl = `${Bestdoriurl}/assets/${Server[server]}/event/${this.assetBundleName}/slide_rip/`
        let ruleNumber = 1
        while (true) {
            try {
                const url = `${baseUrl}rule${ruleNumber}.png`
                const SlideImageBuffer = await downloadFileCache(url, false)
                result.push(await loadImage(SlideImageBuffer))
            } catch (e) {
                break
            }
            ruleNumber++
        }
        return result
    }
    //活动主界面trim
    async getEventTopscreenTrimImage(): Promise<Image> {
        const server = getServerByPriority(this.startAt)
        const url = `${Bestdoriurl}/assets/${Server[server]}/event/${this.assetBundleName}/topscreen_rip/trim_eventtop.png`
        const TopscreenTrimImageBuffer = await downloadFileCache(url)
        return await loadImage(TopscreenTrimImageBuffer)
    }
    async getEventLogoImage(tempServer: Server): Promise<Image> {
        const server = getServerByPriority(this.startAt, [tempServer])
        var LogoImageBuffer = await downloadFileCache(`${Bestdoriurl}/assets/${Server[server]}/event/${this.assetBundleName}/images_rip/logo.png`)
        return await loadImage(LogoImageBuffer)
    }
    getTypeName() {
        if (typeName[this.eventType] == undefined) {
            return this.eventType || '活动'
        }
        return typeName[this.eventType]
    }
    getAttributeList() {//反向排序加成，返回{percent:[attribute]}
        var attribute = this.attributes
        var attributeList: { [precent: string]: Array<Attribute> } = {}
        for (const i in attribute) {
            if (Object.prototype.hasOwnProperty.call(attribute, i)) {
                const element = attribute[i];
                var percent = element.percent
                if (attributeList[percent.toString()] == undefined) {
                    attributeList[percent.toString()] = []
                }
                attributeList[percent.toString()].push(new Attribute(element.attribute))
            }
        }
        return (attributeList)
    }
    getCharacterList() {
        var character = this.characters
        var characterList: { [precent: string]: Array<Character> } = {}
        for (const i in character) {
            if (Object.prototype.hasOwnProperty.call(character, i)) {
                const element = character[i];
                var percent = element.percent
                if (characterList[percent.toString()] == undefined) {
                    characterList[percent.toString()] = []
                }
                characterList[percent.toString()].push(new Character(element.characterId))
            }
        }
        return (characterList)
    }
    getMemberList() {
        var member = this.members
        var memberList: { [precent: string]: Array<Card> } = {}
        for (const i in member) {
            if (Object.prototype.hasOwnProperty.call(member, i)) {
                const element = member[i];
                var percent = element.percent
                if (memberList[percent.toString()] == undefined) {
                    memberList[percent.toString()] = []
                }
                memberList[percent.toString()].push(new Card(element.situationId))
            }
        }
        return (memberList)
    }
    async getRewardStamp(server:Server): Promise<Image[]> {
        const stampReardsId:number[] = []   // 贴纸合集
        //const allStamps = await callAPIAndCacheResponse(`${Bestdoriurl}/api/stamps/all.2.json`)
        const allStamps = mainAPI['stamps']
        const rewards = this.pointRewards[0]?this.pointRewards[0].concat(server==Server.jp?[]:this.pointRewards[server]).filter(Boolean):[]
        const rankingRewards = this.rankingRewards[0]?this.rankingRewards[0].concat(server==Server.jp?[]:this.rankingRewards[server]).filter(Boolean):[]
        //let rewardId = -1
        for(let i = 0; i < rewards?.length; i++){
            if(rewards[i].rewardType == 'stamp'){
                if (!stampReardsId.includes(rewards[i].rewardId)){
                    stampReardsId.push(rewards[i].rewardId)
                }
                //rewardId = rewards[i].rewardId
                //stampReardsId.push(rewards[i].rewardId)
                //break
            }
        }
        
        for(let i = 0; i < rankingRewards?.length; i++){
            if(rankingRewards[i].rewardType == 'voice_stamp'){
                if (!stampReardsId.includes(rankingRewards[i].rewardId)){
                    stampReardsId.push(rankingRewards[i].rewardId)
                }
            }
        }
        const stampAssetName:string[] = []
        for(const i in allStamps){
            for(const j of stampReardsId){
                if (j.toString() == i){
                    if(allStamps[i]['imageName'][server]){
                        stampAssetName.push(allStamps[i]['imageName'][server])
                    }else if(allStamps[i]['imageName'][0]){
                        stampAssetName.push(allStamps[i]['imageName'][0])
                    }
                }
            }
        }
        if(stampAssetName.length == 0){
            return undefined
        }
        let serverName = 'jp'
        if(this.startAt[server] && this.startAt[server] < Date.now()){
            serverName = Server[server]
        }
        try {
            const ImageListPromise:Promise<Buffer>[] = []
            for(const assetName of stampAssetName){
                ImageListPromise.push(downloadFileCache(`${Bestdoriurl}/assets/${serverName}/stamp/01_rip/${assetName}.png`,false).catch(() => undefined))
            }
            const ImageBufferList = await Promise.all(ImageListPromise)
            let ImageList:Image[] = []
            for(const ImageBuffer of ImageBufferList){
                if(ImageBuffer) ImageList.push(await loadImage(ImageBuffer))
            }
            if (ImageList.length == 0) return undefined
            return ImageList
        }
        catch{
            return undefined
        }
    }
    async getRewardDeco(server:Server): Promise<Image> {
        const allDeco = mainAPI['deco']
        if(!this.rankingRewards[server]){   // Undefined处理
            return undefined
        }
        const rewards = this.rankingRewards[server].filter(Boolean)
        let rewardId = -1
        for(let i = 0; i < rewards?.length; i++){
            if(rewards[i].rewardType == 'deco_pins'){
                rewardId = rewards[i].rewardId
                break
            }
        }
        if (rewardId == -1) return undefined
        let decoAssentName = ''
        for(const i in allDeco){
            if(i == rewardId.toString()){
                decoAssentName = allDeco[i]['assetBundleName']
            }
        }
        if(decoAssentName == ''){
            return undefined
        }
        let serverName = 'cn'
        if(this.startAt[server] && this.startAt[server] < Date.now()){
            serverName = Server[server]
        }
        try {
            const decoBuffer = await downloadFileCache(`${Bestdoriurl}/assets/${serverName}/deco/pins_rip/${decoAssentName}.png`)
            return await loadImage(decoBuffer)
        }
        catch{
            return undefined
        }
    }
    async getTeamIcon(server:Server): Promise<Image[]>{
        let teamIconAssetName  = []
        if ((this.teamList.entries.length!=0)){
            teamIconAssetName.push(this.teamList.entries[0].iconFileName)
            teamIconAssetName.push(this.teamList.entries[1].iconFileName)
        }
        
        else return undefined
        if (teamIconAssetName.length<2) return undefined
        try {
            const ImageListPromise:Promise<Buffer>[] = []
            for(const assetName of teamIconAssetName){
                ImageListPromise.push(downloadFileCache(`${Bestdoriurl}/assets/jp/event/${this.assetBundleName}/images_rip/${assetName}.png`,false).catch(() => undefined))
            }
            const ImageBufferList = await Promise.all(ImageListPromise)
            let ImageList:Image[] = []
            for(const ImageBuffer of ImageBufferList){
                if(ImageBuffer) ImageList.push(await loadImage(ImageBuffer))
            }
            if (ImageList.length == 0) return undefined
            return ImageList
        }
        catch{
            return undefined
        }
    }
}

//获取当前进行中的活动,如果期间没有活动，则返回上一个刚结束的活动
export function getPresentEvent(server: Server, time: number = Date.now()) {
    let active: { id: number; start: number };
    let upcoming: { id: number; start: number };
    let previous: { id: number; end: number };
    // 按本服真实时间选活动，避免提前收录的下一期盖过仍在进行的活动。
    const events = mainAPI['events'];
    for (const key in events) {
        const id = Number(key);
        const start = Number(events[key]?.startAt?.[server]);
        const end = Number(events[key]?.endAt?.[server]);
        if (!(start > 0 && end > start)) continue;
        if (start <= time && time <= end) {
            if (!active || start >= active.start) active = { id, start };
        } else if (start > time && start - time <= 24 * 60 * 60 * 1000) {
            if (!upcoming || start < upcoming.start) upcoming = { id, start };
        } else if (end < time && (!previous || end > previous.end)) {
            previous = { id, end };
        }
    }
    // 沿用休息日规则，开场前一天可查下一期，其余时间查最近结束的一期。
    const selected = active ?? upcoming ?? previous;
    return selected ? new Event(selected.id) : null;
}

//根据服务器，将活动列表排序
export function sortEventList(tempEventList: Event[], displayedServerList: Server[] = globalDefaultServer) {
    let presentEventCN = getPresentEvent(Server.cn)
    tempEventList.sort((a, b) => {
        for (var i = 0; i < displayedServerList.length; i++) {
            var server = displayedServerList[i]
            if (a.startAt[server] == null || b.startAt[server] == null) {
                if (displayedServerList[0] == Server.cn){
                    // 再尝试通过预估时间排序
                    let prvEvent = null
                    let nxtEvent = null
                    if (a.startAt[server] == null){
                        prvEvent = GetProbablyTimeDifference(a.eventId,presentEventCN)
                    }else{
                        prvEvent = a.startAt[server]
                    }
                    if (b.startAt[server] == null){
                        nxtEvent = GetProbablyTimeDifference(b.eventId,presentEventCN)
                    }else{
                        nxtEvent = b.startAt[server]
                    }
                    if (prvEvent != null || nxtEvent != null){
                        return prvEvent - nxtEvent
                    }
                }
                continue
            }
            if (a.startAt[server] != b.startAt[server]) {
                return a.startAt[server] - b.startAt[server]
            }
        }
    })
}

//通过活动与服务器，获得活动类型相同的 前5期活动
export function getRecentEventListByEventAndServer(event: Event, server: Server, count: number, sameType: boolean = false) {
    const eventIdList: Array<number> = Object.keys(mainAPI['events']).map(Number)
    //对活动列表进行排序,从新到旧
    eventIdList.sort((a, b) => {
        const eventA = new Event(a)
        const eventB = new Event(b)
        if (eventA.startAt[server] == null || eventB.startAt[server] == null) {
            return 0
        }
        return eventB.startAt[server] - eventA.startAt[server]
    })
    var tempEventList: Array<Event> = []
    for (var i = 0; i < eventIdList.length; i++) {
        var tempEvent = new Event(eventIdList[i])
        if (tempEvent.startAt[server] != null) {
            if (sameType && tempEvent.eventType != event.eventType) {
                continue
            }
            if (tempEvent.startAt[server] > event.startAt[server]) {
                continue
            }
            tempEventList.push(tempEvent)
        }
    }
    sortEventList(tempEventList, [server])
    return tempEventList.slice(tempEventList.length - count, tempEventList.length)
}

// 获取与指定时间范围有交集的活动，供月榜详情关联活动使用。
export function getEventListByTimeRange(
    rangeStart?: number,
    rangeEnd?: number,
    displayedServerList: Server[] = globalDefaultServer,
) {
    const eventIdList: number[] = Object.keys(mainAPI['events']).map(Number);
    const result: Event[] = [];
    if (rangeStart == null && rangeEnd == null) return result;

    const presentEventByServer = new Map<Server, Event | null>();
    for (const server of displayedServerList) {
        presentEventByServer.set(server, getPresentEvent(server));
    }

    for (const eventId of eventIdList) {
        const event = new Event(eventId);
        for (const server of displayedServerList) {
            const window = getEventTimeWindowByServer(
                event,
                server,
                presentEventByServer.get(server) ?? null,
            );
            if (!window) continue;
            if (
                (rangeEnd == null || window.startAt < rangeEnd) &&
                (rangeStart == null || window.endAt > rangeStart)
            ) {
                result.push(event);
                break;
            }
        }
    }
    return result;
}

function getEventTimeWindowByServer(
    event: Event,
    server: Server,
    presentEvent: Event | null,
): { startAt: number, endAt: number } | null {
    const startAt = event.startAt[server];
    const endAt = event.endAt[server];
    if (startAt != null && endAt != null) return { startAt, endAt };

    if (server != Server.cn || !presentEvent || event.eventId <= presentEvent.eventId) {
        return null;
    }

    const jpStartAt = event.startAt[Server.jp];
    const jpEndAt = event.endAt[Server.jp];
    if (jpStartAt == null || jpEndAt == null || jpEndAt <= jpStartAt) return null;

    const forecastStartAt = GetProbablyTimeDifference(event.eventId, presentEvent);
    if (!Number.isFinite(forecastStartAt)) return null;
    return {
        startAt: forecastStartAt,
        endAt: forecastStartAt + (jpEndAt - jpStartAt),
    };
}
