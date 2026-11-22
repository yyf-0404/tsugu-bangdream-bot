const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const source = readFileSync(path.join(__dirname, '../src/types/MusicRankingCutoff.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

test('a long music ranking history uses only the latest snapshot', async () => {
    const start = 1_794_546_000_000;
    const latest = start + 150_001;
    const points = Array.from({ length: 150_000 }, (_, index) => ({
        timestamp: start + index, uid: 1, value: index,
    }));
    points.unshift({ time: latest, uid: 2, value: 200 });
    points.push({ time: latest, uid: 2, value: 210 }, { timestamp: latest, uid: 3, value: 300 });
    const exports = {};
    const dependencies = {
        '@/types/Event': {
            Event: class {
                isExist = true;
                startAt = [start];
                endAt = [start + 360_000];
            },
        },
        '@/config': {},
        '@/api/cutoff.cjs': {},
        '@/api/rankingSources': {
            callRankingSources: async () => ({ points, users: [1, 2, 3].map(uid => ({ uid })) }),
        },
    };
    new Function('require', 'exports', outputText)(name => dependencies[name], exports);
    const cutoff = new exports.MusicRankingCutoffTop(329, 0, 448);

    await cutoff.initFull();

    assert.deepEqual(cutoff.getLatestRanking(), [{ uid: 3, point: 300 }, { uid: 2, point: 210 }]);
    assert.equal(cutoff.getUserByUid(1).ranking, 0);
    assert.equal(cutoff.getUserByUid(3).ranking, 1);
});
