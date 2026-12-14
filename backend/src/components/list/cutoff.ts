import { changeTimefomant } from '@/components/list/time';
import type { Cutoff } from '@/types/Cutoff';

export function getEndedCutoffRows(cutoff: Cutoff): { key: string; text: string }[] {
    if (cutoff.hasFinalCutoff) {
        return [{ key: '最终分数线', text: String(cutoff.latestCutoff.ep) }];
    }
    const rows = [{ key: '终榜', text: '待更新' }];
    if (cutoff.latestCutoff) {
        rows.push(
            { key: '最后采集分数线', text: String(cutoff.latestCutoff.ep) },
            { key: '采集时间', text: changeTimefomant(cutoff.latestCutoff.time) },
        );
    }
    return rows;
}

export function formatEndedCutoff(cutoff: Cutoff): string[] {
    return getEndedCutoffRows(cutoff).map(({ key, text }) => `${key}: ${text}\n`);
}
