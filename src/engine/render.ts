import { blends, curveTable, drawn, rgb, toLayer, type Adjust, type Doc, type Drawn, type Fx, type Layer } from './doc'
import type { Pixels } from './pixels'
import { Pixels as Image } from './pixels'
import * as glsl from './shaders'

const kinds: Fx['type'][] = ['light', 'color', 'curves', 'bw', 'duotone', 'vignette', 'blur', 'sharpen', 'pixelate', 'invert']
const marks = new WeakMap<object, number>()
let count = 0
const mark = (o: object) => { let n = marks.get(o); if (!n) marks.set(o, (n = ++count)); return n }

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer }
interface Program { it: WebGLProgram; at: Map<string, WebGLUniformLocation> }
export interface View { zoom: number; x: number; y: number; w: number; h: number; ratio: number }

/** Joins the layers on the graphics card and shows them. The document is always worked at its real size. */
export class Renderer {
  private gl: WebGL2RenderingContext
  private programs: Record<'layer' | 'adjust' | 'blur' | 'pixelate' | 'show' | 'copy', Program>
  private textures = new Map<Pixels, { tex: WebGLTexture; version: number; used: number }>()
  private targets: Target[] = []
  private size = [0, 0]
  private lut: WebGLTexture
  private empty: WebGLTexture
  private frame = 0
  private result: Target | null = null
  /** What was joined last, so the same thing is not joined twice. */
  last = ''
  readonly limit: number
  private float: boolean

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null
    if (!gl) throw new Error('webgl')
    this.gl = gl
    this.float = !!gl.getExtension('EXT_color_buffer_float')
    this.limit = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE))
    this.programs = { layer: this.program(glsl.layer), adjust: this.program(glsl.adjust), blur: this.program(glsl.blur), pixelate: this.program(glsl.pixelate), show: this.program(glsl.show), copy: this.program(glsl.copy) }
    this.lut = gl.createTexture()
    this.empty = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.empty)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    gl.bindVertexArray(gl.createVertexArray())
  }

  private program(fragment: string): Program {
    const gl = this.gl
    const it = gl.createProgram()
    for (const [type, text] of [[gl.VERTEX_SHADER, glsl.quad], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, text)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      gl.attachShader(it, s)
    }
    gl.linkProgram(it)
    if (!gl.getProgramParameter(it, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(it) ?? 'program')
    const at = new Map<string, WebGLUniformLocation>()
    for (let i = 0; i < gl.getProgramParameter(it, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(it, i)!; at.set(name, gl.getUniformLocation(it, name)!) }
    return { it, at }
  }

  private filter(kind: number) {
    const gl = this.gl
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, kind)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  private upload(px: Pixels, small = false) {
    const gl = this.gl
    let t = this.textures.get(px)
    const [format, inside] = px.channels === 4 ? [gl.RGBA, gl.RGBA8] : [gl.RED, gl.R8]
    if (!t) {
      t = { tex: gl.createTexture(), version: -1, used: 0 }
      this.textures.set(px, t)
    }
    gl.bindTexture(gl.TEXTURE_2D, t.tex)
    if (t.version !== px.version) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, px.channels === 4)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      const r = px.dirty
      if (t.version < 0 || !r) gl.texImage2D(gl.TEXTURE_2D, 0, inside, px.w, px.h, 0, format, gl.UNSIGNED_BYTE, new Uint8Array(px.data.buffer))
      else {
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, px.w)
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, r.x)
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, r.y)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, r.x, r.y, r.w, r.h, format, gl.UNSIGNED_BYTE, new Uint8Array(px.data.buffer))
        for (const k of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS]) gl.pixelStorei(k, 0)
      }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      px.dirty = null
      t.version = px.version
      if (small) gl.generateMipmap(gl.TEXTURE_2D)
    } else if (small && t.used !== this.frame) gl.generateMipmap(gl.TEXTURE_2D)
    this.filter(small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    t.used = this.frame
    return t.tex
  }

  private target(i: number) {
    const gl = this.gl
    if (!this.targets[i]) {
      const t = { tex: gl.createTexture(), fb: gl.createFramebuffer() }
      gl.bindTexture(gl.TEXTURE_2D, t.tex)
      if (this.float) gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, this.size[0], this.size[1])
      else gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.size[0], this.size[1])
      this.filter(gl.LINEAR)
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0)
      this.targets[i] = t
    }
    return this.targets[i]
  }

  private use(p: Program, into: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl
    gl.useProgram(p.it)
    gl.bindFramebuffer(gl.FRAMEBUFFER, into)
    gl.viewport(0, 0, w, h)
    let unit = 0
    const at = (name: string) => p.at.get(name) ?? null
    return {
      tex: (name: string, t: WebGLTexture) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(at(name), unit++) },
      int: (name: string, v: number) => gl.uniform1i(at(name), v),
      num: (name: string, ...v: number[]) => { if (v.length === 1) gl.uniform1f(at(name), v[0]); else if (v.length === 2) gl.uniform2f(at(name), v[0], v[1]); else gl.uniform4f(at(name), v[0], v[1], v[2], v[3]) },
      mat: (name: string, m: number[]) => gl.uniformMatrix3fv(at(name), false, [m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]),
      draw: () => gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
  }

  private maskMode = (l: Layer) => (!l.mask || l.maskOff ? 0 : l.kind === 'raster' ? 1 : 2)
  private isSmall = (l: Drawn) => Math.min(Math.abs(l.t.sx), Math.abs(l.t.sy)) < 0.75

  private common(u: ReturnType<Renderer['use']>, l: Layer, under: Drawn | undefined, back: WebGLTexture, pre: { layer: WebGLTexture; mask: WebGLTexture; under: WebGLTexture; underMask: WebGLTexture }) {
    const own = drawn(l) ? l : undefined
    u.tex('back', back)
    u.tex('layer', pre.layer)
    u.tex('mask', pre.mask)
    u.tex('under', pre.under)
    u.tex('underMask', pre.underMask)
    u.mat('toLayer', own ? toLayer(own) : [1, 0, 0, 1, 0, 0])
    u.num('layerSize', own?.px.w ?? 1, own?.px.h ?? 1)
    u.mat('toUnder', under ? toLayer(under) : [1, 0, 0, 1, 0, 0])
    u.num('underSize', under?.px.w ?? 1, under?.px.h ?? 1)
    u.int('maskMode', this.maskMode(l))
    u.int('underMode', under ? this.maskMode(under) : 0)
    u.int('clipped', under ? 1 : 0)
    u.num('opacity', l.opacity)
    u.int('blend', blends.indexOf(l.blend))
    u.num('size', this.size[0], this.size[1])
  }

  /** Joins every visible layer. */
  compose(doc: Doc) {
    const now = `${doc.w} ${doc.h} ${doc.layers.map(l => `${mark(l)} ${drawn(l) ? `${mark(l.px)}.${l.px.version}` : ''} ${l.mask ? `${mark(l.mask)}.${l.mask.version}` : ''}`).join()}`
    if (now === this.last) return
    this.last = now
    const gl = this.gl
    this.frame++
    if (doc.w !== this.size[0] || doc.h !== this.size[1]) {
      for (const t of this.targets) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb) }
      this.targets = []
      this.size = [doc.w, doc.h]
    }
    let [a, b] = [0, 1]
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target(a).fb)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    doc.layers.forEach((l, i) => {
      if (!l.visible || l.opacity === 0) return
      let below: Layer | undefined
      if (l.clip) for (let k = i - 1; k >= 0; k--) if (!doc.layers[k].clip) { below = doc.layers[k]; break }
      if (below && !below.visible) return
      const under = below && drawn(below) ? below : undefined
      const pre = {
        layer: drawn(l) ? this.upload(l.px, this.isSmall(l)) : this.empty,
        mask: this.maskMode(l) ? this.upload(l.mask!) : this.empty,
        under: under ? this.upload(under.px, this.isSmall(under)) : this.empty,
        underMask: under && this.maskMode(under) ? this.upload(under.mask!) : this.empty
      }
      const back = this.target(a)
      if (drawn(l)) {
        const u = this.use(this.programs.layer, this.target(b).fb, doc.w, doc.h)
        this.common(u, l, under, back.tex, pre)
        u.draw()
      } else this.adjustment(l, under, back.tex, pre, this.target(b).fb)
      ;[a, b] = [b, a]
    })
    this.result = this.target(a)
    for (const [px, t] of this.textures) if (this.frame - t.used > 60) { gl.deleteTexture(t.tex); this.textures.delete(px) }
  }

  private adjustment(l: Adjust, under: Drawn | undefined, back: WebGLTexture, pre: Parameters<Renderer['common']>[4], into: WebGLFramebuffer) {
    const gl = this.gl
    const [w, h] = this.size
    const { fx } = l
    let near = this.empty
    if (fx.type === 'blur' || fx.type === 'sharpen') {
      near = this.blurred(back, Math.max(0.1, fx.radius))
    } else if (fx.type === 'pixelate') {
      const u = this.use(this.programs.pixelate, this.target(2).fb, w, h)
      u.tex('back', back)
      u.num('size', w, h)
      u.num('cell', Math.max(1, fx.size))
      u.draw()
      near = this.target(2).tex
    }
    if (fx.type === 'curves') {
      const all = curveTable(fx.curves.rgb)
      const table = new Uint8Array(1024)
      ;(['r', 'g', 'b'] as const).forEach((k, c) => curveTable(fx.curves[k]).forEach((v, i) => { table[i * 4 + c] = all[v] }))
      gl.bindTexture(gl.TEXTURE_2D, this.lut)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, table)
      this.filter(gl.LINEAR)
    }
    const u = this.use(this.programs.adjust, into, w, h)
    this.common(u, l, under, back, pre)
    u.tex('lut', this.lut)
    u.tex('blurred', near)
    u.int('fx', kinds.indexOf(fx.type))
    const c = (s: string) => rgb(s).map(v => v / 255)
    const values: [number[], number[]] =
      fx.type === 'light' ? [[fx.exposure, fx.contrast / 100, 0, fx.shadows / 100], [fx.highlights / 100, fx.whites / 100, -fx.blacks / 100, 0]]
      : fx.type === 'color' ? [[fx.temperature / 100, fx.tint / 100, fx.vibrance / 100, fx.saturation / 100], [fx.hue / 180, 0, 0, 0]]
      : fx.type === 'bw' ? [[fx.red / 100, fx.green / 100, fx.blue / 100, fx.tone / 100], [0, 0, 0, 0]]
      : fx.type === 'duotone' ? [[...c(fx.dark), 0], [...c(fx.light), 0]]
      : fx.type === 'vignette' ? [[fx.amount / 100, fx.size / 100, fx.grain / 100, 0], [0, 0, 0, 0]]
      : fx.type === 'sharpen' ? [[fx.amount / 50, 0, 0, 0], [0, 0, 0, 0]]
      : [[0, 0, 0, 0], [0, 0, 0, 0]]
    u.num('p', ...values[0])
    u.num('q', ...values[1])
    u.draw()
  }

  private blurred(from: WebGLTexture, radius: number) {
    const [w, h] = this.size
    for (const [i, dx, dy] of [[2, 1 / w, 0], [3, 0, 1 / h]]) {
      const u = this.use(this.programs.blur, this.target(i).fb, w, h)
      u.tex('back', i === 2 ? from : this.target(2).tex)
      u.num('dir', dx, dy)
      u.num('radius', radius)
      u.draw()
    }
    return this.target(3).tex
  }

  show(view: View, selection: Pixels | null, shade: Pixels | null, time: number) {
    if (!this.result) return
    const gl = this.gl
    const picked = selection ? this.upload(selection) : this.empty
    const red = shade ? this.upload(shade) : this.empty
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bindTexture(gl.TEXTURE_2D, this.result.tex)
    const u = this.use(this.programs.show, null, view.w, view.h)
    u.tex('image', this.result.tex)
    u.tex('picked', picked)
    u.tex('shade', red)
    const k = 1 / view.zoom
    u.mat('toDoc', [k, 0, 0, k, -view.x * k, -view.y * k])
    u.num('view', view.w, view.h)
    u.num('size', this.size[0], this.size[1])
    u.num('time', time)
    u.num('zoom', view.zoom)
    u.num('dark', view.ratio)
    u.int('ants', selection ? 1 : 0)
    u.int('masked', shade ? 1 : 0)
    u.draw()
  }

  /** The joined image back in memory. */
  read(): Pixels {
    const gl = this.gl
    const [w, h] = this.size
    const t = { tex: gl.createTexture(), fb: gl.createFramebuffer() }
    gl.bindTexture(gl.TEXTURE_2D, t.tex)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0)
    const u = this.use(this.programs.copy, t.fb, w, h)
    u.tex('image', this.result!.tex)
    u.draw()
    const out = new Image(w, h)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(out.data.buffer))
    gl.deleteTexture(t.tex)
    gl.deleteFramebuffer(t.fb)
    return out
  }
}
