// Uses the real editor in Chrome, from opening a photo to reading back the exported files.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { initializeCanvas, readPsd } from 'ag-psd'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const server = await preview({ preview: { port: 5188 }, logLevel: 'error' })
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, locale: 'es-PA', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage()
initializeCanvas(() => { throw new Error('no canvas') }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }))
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('INTERNET_DISCONNECTED')) errors.push(m.text()) })
page.on('request', r => { if (!r.url().startsWith('http://localhost:5188') && !/^(blob|data):/.test(r.url())) errors.push(`went out: ${r.url()}`) })

const step = async (name, f) => { const t = Date.now(); await f(); if (shots) await page.screenshot({ path: `${shots}/${name.replaceAll(' ', '-')}.png` }); console.log(`ok  ${name} (${Date.now() - t} ms)`) }
const idle = async () => { await page.waitForTimeout(120); await page.waitForFunction(() => !window.editor.busy, null, { timeout: 90_000 }) }
const state = f => page.evaluate(f)
const say = async words => { await page.fill('.ask input', words); await page.keyboard.press('Enter'); await idle() }
const layers = () => state(() => window.editor.doc.layers.map(l => l.kind))
const pixel = (x, y) => page.evaluate(([x, y]) => { const f = window.editor.flat(); return [...f.data.slice((y * f.w + x) * 4, (y * f.w + x) * 4 + 4)] }, [x, y])
const at = (x, y) => page.evaluate(([x, y]) => { const v = window.editor.view, r = document.querySelector('.stage').getBoundingClientRect(); return [r.left + (x * v.zoom + v.x) / v.ratio, r.top + (y * v.zoom + v.y) / v.ratio] }, [x, y])
const drag = async (...points) => { const p = await Promise.all(points.map(q => at(...q))); await page.mouse.move(...p[0]); await page.mouse.down(); for (const q of p.slice(1)) await page.mouse.move(...q, { steps: 8 }); await page.mouse.up(); await idle() }
const tool = k => page.keyboard.press(k)
const saved = async act => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), act()]); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) } }
const near = (a, b, by, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${what}: ${a} and ${b}`))

await page.goto('http://localhost:5188/#test')
await page.waitForSelector('.start')

await step('open a photo', async () => {
  await page.setInputFiles('input[type=file]', 'public/samples/coffee.jpg')
  await page.waitForFunction(() => window.editor.doc?.w === 600)
  await idle()
  assert.deepEqual(await layers(), ['raster'])
})
const original = await pixel(500, 60)

await step('sliders do not touch the photo', async () => {
  const slider = page.locator('aside input[type=range]').first()
  await slider.focus()
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight')
  assert.deepEqual(await layers(), ['raster', 'adjust'])
  assert.ok((await pixel(500, 60))[0] > original[0])
  await page.keyboard.press('Control+z')
  assert.ok(await state(() => window.editor.at < window.editor.steps.length))
  await state(() => window.editor.go(0))
  assert.deepEqual(await pixel(500, 60), original)
})

await step('brush and undo', async () => {
  await tool('b')
  await drag([480, 60], [560, 60])
  near(await pixel(520, 60), [100, 255, 218, 255], 3, 'paint')
  await page.keyboard.press('Control+z')
  assert.deepEqual(await pixel(500, 60), original)
  await page.keyboard.press('Control+y')
  near(await pixel(520, 60), [100, 255, 218, 255], 3, 'redo')
  await page.keyboard.press('Control+z')
})

await step('object from a box', async () => {
  await tool('o')
  await drag([165, 10], [420, 215])
  const n = await state(() => window.editor.picked.data.reduce((s, v) => s + v, 0) / 255)
  assert.ok(n > 25_000 && n < 52_000, `${n}`)
  const inside = await page.evaluate(() => { const m = window.editor.picked; return [m.data[190 * 600 + 290], m.data[20 * 600 + 550]] })
  assert.deepEqual(inside, [255, 0])
})
await step('selection to its own layer', async () => {
  await page.getByRole('button', { name: 'Copiar a otra capa' }).click()
  assert.equal(await state(() => window.editor.doc.layers.length), 2)
  assert.ok(await state(() => !!window.editor.active.mask && !window.editor.picked))
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z')
})

await step('remove by painting over', async () => {
  await state(() => window.editor.go(0))
  await tool('j')
  await state(() => { window.editor.tip = { ...window.editor.tip, size: 90 }; window.editor.tell() })
  const before = await pixel(365, 275)
  await drag([365, 280], [368, 300])
  const after = await pixel(365, 275)
  assert.ok(Math.abs(before[0] - after[0]) + Math.abs(before[1] - after[1]) + Math.abs(before[2] - after[2]) > 60, `${before} ${after}`)
  assert.deepEqual(await pixel(500, 60), original)
})

await step('clone and gradient and shape', async () => {
  await tool('s')
  await state(() => { window.editor.tip = { size: 30, hard: 1, opacity: 1 }; window.editor.tell() })
  const from = await pixel(290, 60)
  const p = await at(290, 60)
  await page.keyboard.down('Alt'); await page.mouse.click(...p); await page.keyboard.up('Alt')
  await drag([540, 330], [545, 330])
  near(await pixel(540, 330), from, 2, 'clone')
  await tool('u')
  await drag([40, 40], [140, 100])
  near(await pixel(90, 70), [100, 255, 218, 255], 2, 'shape')
  assert.equal(await state(() => window.editor.tool), 'move')
  await drag([90, 70], [190, 270])
  near(await pixel(190, 270), [100, 255, 218, 255], 2, 'moved shape')
})

await step('text on top', async () => {
  await say('escribe "Buenos días"')
  assert.equal(await state(() => window.editor.active.kind), 'text')
  await page.fill('.options textarea', 'Café')
  assert.equal(await state(() => window.editor.active.text), 'Café')
  await page.locator('.options select').selectOption('Anton')
  await page.waitForFunction(() => window.editor.active.font === 'Anton')
})
await step('layers panel', async () => {
  await page.getByRole('tab', { name: 'Capas' }).click()
  const count = (await layers()).length
  await page.getByRole('button', { name: 'Duplicar' }).click()
  assert.equal((await layers()).length, count + 1)
  await page.getByLabel('Modo de mezcla').selectOption('multiply')
  assert.equal(await state(() => window.editor.active.blend), 'multiply')
  await page.getByLabel('Agregar ajuste').selectOption('curves')
  assert.equal(await state(() => window.editor.active.fx.type), 'curves')
  const box = await page.locator('.curves svg').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4, { steps: 4 }); await page.mouse.up()
  assert.equal(await state(() => window.editor.active.fx.curves.rgb.length), 3)
})

await step('photoshop file keeps the look', async () => {
  await state(() => window.editor.go(0))
  await say('escribe "PSD"')
  await page.getByRole('button', { name: 'Duplicar' }).click()
  await page.getByLabel('Modo de mezcla').selectOption('screen')
  const flat = await state(() => [...window.editor.flat().data])
  const file = await saved(() => say('guarda como psd'))
  assert.equal(file.name, 'coffee.psd')
  const psd = readPsd(file.data, { useImageData: true })
  assert.deepEqual(psd.children.map(c => c.blendMode), ['normal', 'normal', 'screen'])
  writeFileSync('/tmp/lienzo-e2e.psd', file.data)
  await page.setInputFiles('input[type=file]', '/tmp/lienzo-e2e.psd')
  await idle()
  const back = await state(() => [...window.editor.flat().data])
  let worst = 0
  for (let i = 0; i < flat.length; i++) worst = Math.max(worst, Math.abs(flat[i] - back[i]))
  // Two roundings of half-clear pixels, and each Chrome rounds its own way: 3 of 255 cannot be seen.
  assert.ok(worst <= 3, `differs by ${worst}`)
})

await step('written orders', async () => {
  await page.setInputFiles('input[type=file]', 'public/samples/cat.jpg')
  await idle()
  await say('desenfoca el fondo y oscurécelo')
  assert.deepEqual(await layers(), ['raster', 'adjust', 'adjust'])
  assert.ok(await state(() => window.editor.doc.layers.slice(1).every(l => l.mask)))
  await say('recorta cuadrado')
  assert.deepEqual(await state(() => [window.editor.doc.w, window.editor.doc.h]), [300, 300])
  await say('hazme millonario')
  assert.match(await page.locator('.note').textContent(), /No entendí/)
})
await step('background out', async () => {
  await state(() => window.editor.go(0))
  await say('quita el fondo')
  const n = await state(() => { const f = window.editor.flat(); let s = 0; for (let i = 3; i < f.data.length; i += 4) s += f.data[i] / 255; return s / (f.w * f.h) })
  assert.ok(n > 0.4 && n < 0.9, `${n}`)
  assert.ok((await pixel(225, 200))[3] > 250)
})
await step('project file comes back equal', async () => {
  const before = await state(() => [...window.editor.flat().data])
  const file = await saved(() => page.keyboard.press('Control+s'))
  assert.equal(file.name, 'cat.lienzo')
  writeFileSync('/tmp/cat.lienzo', file.data)
  await page.setInputFiles('input[type=file]', '/tmp/cat.lienzo')
  await idle()
  assert.deepEqual(await state(() => [...window.editor.flat().data]), before)
})
await step('straighten and crop', async () => {
  await tool('c')
  await page.locator('.options input[type=number]').fill('10')
  await page.keyboard.press('Enter')
  await page.locator('.stage').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('Enter')
  const [w, h] = await state(() => [window.editor.doc.w, window.editor.doc.h])
  assert.ok(w < 451 && h < 300 && Math.abs(w / h - 451 / 300) < 0.01, `${w} ${h}`)
})
await step('rotate flip and resize', async () => {
  await say('gira a la derecha')
  await say('voltea la foto')
  await say('ancho 120')
  assert.equal(await state(() => window.editor.doc.w), 120)
})
await step('export window', async () => {
  await page.getByRole('button', { name: 'Exportar' }).click()
  await page.waitForSelector('.export img')
  await page.waitForTimeout(400)
})
await step('export jpg', async () => {
  await page.getByRole('button', { name: 'JPG' }).click()
  const file = await saved(() => page.getByRole('button', { name: 'Descargar' }).click())
  assert.equal(file.name, 'cat.jpg')
  assert.equal(file.data.readUInt16BE(0), 0xffd8)
})
await step('work is kept after closing', async () => {
  await page.waitForTimeout(2500)
  await page.reload()
  await page.getByRole('button', { name: /Seguir donde/ }).click()
  await idle()
  assert.equal(await state(() => window.editor.doc.w), 120)
})
await step('works without internet', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForTimeout(3000)
  await context.setOffline(true)
  await page.reload()
  await page.waitForSelector('.start')
  await page.click('.samples button')
  await page.waitForFunction(() => window.editor.doc)
  await say('quita el fondo')
  assert.ok(await state(() => !!window.editor.active.mask))
  await context.setOffline(false)
})
assert.deepEqual(errors, [])
console.log('all good')
await browser.close()
process.exit(0)
