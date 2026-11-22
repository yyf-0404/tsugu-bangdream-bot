const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

// Isolate ranking logic from API polling and canvas initialization in imports.
function loadModel(file, dependencies = {}) {
    const source = readFileSync(path.join(__dirname, '../src/types', file), 'utf8');
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const exports = {};
    new Function('require', 'exports', outputText)(name => dependencies[name] ?? {}, exports);
    return exports;
}

const snapshots = loadModel('TopRanking.ts');
const { MonthlyRankingCutoffTop } = loadModel('MonthlyRankingCutoff.ts', { '@/types/TopRanking': snapshots });

function getRanking(points) {
    const top = Object.create(MonthlyRankingCutoffTop.prototype);
    top.snapshots = snapshots.normalizeLegacyTop({ points, users: [] }).snapshots;
    return top.getLatestRanking();
}

test('repeated updates with fewer than ten players only show the latest snapshot', () => {
    const points = [];
    for (let time = 1; time <= 8; time++) {
        points.push({ time, uid: 1, value: time * 100 }, { time, uid: 2, value: time * 200 });
    }
    assert.deepEqual(getRanking(points), [{ uid: 2, point: 1600 }, { uid: 1, point: 800 }]);
});

test('a single player does not repeat across updates', () => {
    const points = Array.from({ length: 12 }, (_, time) => ({ time, uid: 1, value: time }));
    assert.deepEqual(getRanking(points), [{ uid: 1, point: 11 }]);
});

test('older players are not carried forward and timestamp order is irrelevant', () => {
    const points = [
        { time: 2, uid: 2, value: 200 },
        { time: 1, uid: 1, value: 900 },
        { time: 2, uid: 3, value: 300 },
        { time: 1, uid: 2, value: 100 },
    ];
    const original = structuredClone(points);
    assert.deepEqual(getRanking(points), [{ uid: 3, point: 300 }, { uid: 2, point: 200 }]);
    assert.deepEqual(points, original);
});

test('duplicate accounts within the latest snapshot appear once', () => {
    assert.deepEqual(getRanking([
        { time: 1, uid: 1, value: 100 },
        { time: 1, uid: 1, value: 100 },
    ]), [{ uid: 1, point: 100 }]);
});

test('a full snapshot is sorted by score and limited to ten players', () => {
    for (const count of [10, 12]) {
        const points = Array.from({ length: count }, (_, uid) => ({ time: 1, uid, value: uid * 100 }));
        assert.deepEqual(getRanking(points), Array.from({ length: 10 }, (_, i) => ({
            uid: count - i - 1, point: (count - i - 1) * 100,
        })));
    }
});

test('empty data returns an empty ranking', () => {
    assert.deepEqual(getRanking([]), []);
});
