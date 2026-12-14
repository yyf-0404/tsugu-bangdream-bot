const assert = require('node:assert/strict')
const { test } = require('node:test')
const { Context } = require('koishi')
const axios = require('axios')
const plugin = require('../lib')

test('Koishi 歌榜解析新旧输入并转发全部图片', async t => {
  const ctx = new Context()
  plugin.apply(ctx, { backendUrl: 'http://test.invalid', compress: true })
  const session = {
    platform: 'test', userId: 'test',
    observeUser: async () => ({ tsugu: { mainServer: 3 } }),
  }
  const requests = []
  const original = axios.defaults.adapter
  t.after(() => { axios.defaults.adapter = original })
  axios.defaults.adapter = async config => {
    const body = JSON.parse(config.data)
    if (config.url.endsWith('/fuzzySearch')) {
      const id = { jp: 0, cn: 3, 国服: 3 }[body.text]
      return { status: 200, data: { status: 'success', data: id == null ? {} : { server: [id] } } }
    }
    requests.push([config.url, body])
    return { status: 200, data: [1, 2, 3].map(() => ({ type: 'base64', string: 'YQ==' })) }
  }
  async function run(line) {
    const [name, ...args] = line.split(' ')
    const command = ctx.$commander.resolve(name)
    return command.execute({ ...command.parse(args.join(' ')), session })
  }
  for (const name of ['ycxmusic', '歌榜']) {
    assert.match(await run(name), /档位/)
    assert.match(await run(name + ' 0'), /档位/)
  }
  assert.equal(requests.length, 0)
  for (const [line, expected] of [
    ['ycxmusic 1000', {}],
    ['歌榜 1000 国服', {}],
    ['ycxmusic 10 jp', { mainServer: 0, tier: 10 }],
    ['歌榜 1000 329 cn', { music: 329 }],
    ['ycxmusic 1000 全部 329 cn', { eventId: 329 }],
    ['ycxmusic 1000 801', { music: 801 }],
    ['ycxmusic 1000 Amore', { music: 'Amore' }],
    ['ycxmusic 1000 448 329 cn', { music: 448, eventId: 329 }],
    ['ycxmusic 1000 "Invincible Fighter" 329', { music: 'Invincible Fighter', eventId: 329 }],
    ['歌榜 1000 无敌 jp', { mainServer: 0, music: '无敌' }],
  ]) {
    const images = await run(line)
    assert.equal(images.length, 3, line)
    assert.ok(images.every(image => image.type === 'img'), line)
    assert.deepEqual(requests.shift(), ['http://test.invalid/cutOffMusic', {
      mainServer: 3, tier: 1000, compress: true, ...expected,
    }], line)
  }
})
