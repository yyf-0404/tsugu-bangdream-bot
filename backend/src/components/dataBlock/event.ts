import { Event } from "@/types/Event";
import { drawListWithLine, drawList } from "@/components/list";
import { drawDatablock } from '@/components/dataBlock'
import { drawCharacterInList } from '@/components/list/character'
import { drawAttributeInList } from "@/components/list/attribute";
import { Canvas } from 'skia-canvas';
import { drawBannerImageCanvas } from '@/components/dataBlock/utils'
import { changeTimefomant, drawTimeInList } from '@/components/list/time'
import { Server } from '@/types/Server';
import { globalDefaultServer, serverNameFullList } from '@/config'
import { logger } from '@/logger'

export async function drawEventDatablock(event: Event, displayedServerList: Server[] = globalDefaultServer, topLeftText?: string) {
    if (!event.scheduleOnly) {
        try {
            return await drawEventWithAssets(event, displayedServerList, topLeftText);
        } catch (error) {
            logger('event', `活动 ${event.eventId} 素材未就绪，显示日程。 ${error.message}`);
        }
    }
    // 采集到新活动时，即使横幅、角色资料尚未上架，依然显示本服活动及档线。
    const server = displayedServerList.find(id => event.startAt[id] != null) ?? displayedServerList[0];
    const list = [
        drawList({ text: `${event.getTypeName()}   ID: ${event.eventId}` }),
        drawList({ text: event.eventName[server] || serverNameFullList[server] }),
        drawList({ text: `开始  ${changeTimefomant(event.startAt[server])}` }),
        drawList({ text: `结束  ${changeTimefomant(event.endAt[server])}` }),
    ];
    return drawDatablock({ list: [drawListWithLine(list)], topLeftText });
}

async function drawEventWithAssets(event: Event, displayedServerList: Server[], topLeftText?: string) {
    var list = []
    var eventBannerImage = await event.getBannerImage()
    var eventBannerImageCanvas = drawBannerImageCanvas(eventBannerImage)
    list.push(eventBannerImageCanvas)

    var textImageList: Array<Canvas> = []
    /*
    //活动名称
    textImageList.push(await drawListByServerList({
        content: event.eventName
    }))
    */

    //活动类型与ID
    textImageList.push(drawList({
        text: `${event.getTypeName()}   ID: ${event.eventId}`
    }))


    //活动加成
    //attribute
    var attributeList = event.getAttributeList()
    for (const i in attributeList) {
        if (Object.prototype.hasOwnProperty.call(attributeList, i)) {
            const element = attributeList[i];
            textImageList.push(await drawAttributeInList({
                content: element,
                text: ` +${i}%`
            }))
        }
    }
    //character 
    var characterList = event.getCharacterList()
    for (const i in characterList) {
        if (Object.prototype.hasOwnProperty.call(characterList, i)) {
            const element = characterList[i];
            textImageList.push(await drawCharacterInList({
                content: element,
                text: ` +${i}%`
            }))
        }
    }

    //活动时间
    textImageList.push(await drawTimeInList({
        content: event.startAt,
        eventId: event.eventId,
        estimateCNTime: true
    }, displayedServerList))

    //画左侧有竖线的排版
    var textImageListImage = drawListWithLine(textImageList)
    list.push(textImageListImage)

    return (drawDatablock({ list, topLeftText }))
}
