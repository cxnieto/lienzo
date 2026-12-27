import type { Fx } from './doc'

export type Where = 'all' | 'subject' | 'background'
type Values = { [K in Fx['type']]?: Partial<Extract<Fx, { type: K }>> }
export type Action =
  | { do: 'adjust'; where: Where; fx: Values }
  | { do: 'look'; name: string; where: Where }
  | { do: 'crop'; ratio: number }
  | { do: 'resize'; width?: number; height?: number; percent?: number }
  | { do: 'rotate'; degrees: number }
  | { do: 'flip'; axis: 'x' | 'y' }
  | { do: 'text'; text: string }
  | { do: 'export'; format: 'png' | 'jpeg' | 'webp' | 'psd' }
  | { do: 'fillBack'; color: string }
  | { do: 'cutout' | 'select' | 'selectBack' | 'invertSelection' | 'deselect' | 'heal' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'newLayer' | 'flatten' | 'auto' }

export const looks: Record<string, Values> = {
  vivid: { light: { contrast: 18, highlights: -10, shadows: 12 }, color: { vibrance: 45, saturation: 8 } },
  film: { light: { contrast: -12, blacks: 28, highlights: -25, shadows: 18 }, color: { temperature: 14, saturation: -14 }, vignette: { amount: 22, size: 55, grain: 28 } },
  golden: { light: { exposure: 0.12, shadows: 18 }, color: { temperature: 42, tint: 6, vibrance: 20 } },
  cold: { light: { contrast: 14 }, color: { temperature: -38, saturation: -10 } },
  noir: { bw: { red: 40, green: 45, blue: 15, tone: 0 }, light: { contrast: 45, blacks: -20 }, vignette: { amount: 45, size: 45, grain: 20 } },
  silver: { bw: { red: 30, green: 59, blue: 11, tone: 0 }, light: { shadows: 20, highlights: -15 } },
  drama: { light: { contrast: 40, highlights: -20, shadows: -12, blacks: -8 }, color: { saturation: -12 }, vignette: { amount: 35, size: 50, grain: 0 } },
  sepia: { bw: { red: 35, green: 55, blue: 10, tone: 90 }, light: { contrast: 8, blacks: 14 } },
  dream: { light: { exposure: 0.2, contrast: -18, shadows: 25 }, color: { tint: 14, vibrance: 15 } },
  neon: { light: { contrast: 25, blacks: -10 }, color: { hue: 18, vibrance: 60, tint: 22, temperature: -22 } },
  dusk: { duotone: { dark: '#1a1038', light: '#ffd9a0' } }
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

const colors: Record<string, string> = {
  blanco: '#ffffff', white: '#ffffff', negro: '#000000', black: '#000000', rojo: '#d92d2d', red: '#d92d2d', azul: '#2563eb', blue: '#2563eb', verde: '#22a35a', green: '#22a35a',
  amarillo: '#f5c518', yellow: '#f5c518', naranja: '#f08a24', orange: '#f08a24', rosa: '#f07ab0', rosado: '#f07ab0', pink: '#f07ab0', morado: '#7c3aed', purple: '#7c3aed', gris: '#8a8f98', gray: '#8a8f98', grey: '#8a8f98'
}

const ratios: [RegExp, number][] = [
  [/\b(\d+(?:\.\d+)?)\s*(?::|x|por|by)\s*(\d+(?:\.\d+)?)\b/, 0],
  [/cuadrad|square|perfil|profile/, 1], [/historia|story|stories|reel|tiktok|vertical|celular|phone/, 9 / 16], [/portada|youtube|miniatura|thumbnail|horizontal|panoramic|wide/, 16 / 9], [/retrato|portrait|instagram|\bpost\b|publicacion/, 4 / 5]
]

/** Each property with the words that raise it and the words that lower it. */
const properties: { fx: 'light' | 'color' | 'vignette' | 'blur' | 'sharpen' | 'pixelate'; key: string; step: number; noun: RegExp; up?: RegExp; down?: RegExp }[] = [
  { fx: 'light', key: 'exposure', step: 0.5, noun: /brillo|brightness|exposicion|exposure|luminos|\bluz\b|\blight\b(?! blue)/, up: /aclar|ilumin|mas luminos|brighten|brighter|lighter|mas clar|lighten|(?:muy|esta|too) oscur|too dark/, down: /oscure|dimmer|darken|darker|mas oscur|(?:muy|esta|too) (?:clar|brillante|bright)|quemad/ },
  { fx: 'light', key: 'contrast', step: 30, noun: /contrast/ },
  { fx: 'light', key: 'shadows', step: 40, noun: /sombra|shadow/ },
  { fx: 'light', key: 'highlights', step: 40, noun: /\bluces\b|altas luces|highlight/ },
  { fx: 'color', key: 'temperature', step: 35, noun: /temperatur/, up: /calid|warm|calient/, down: /\bfri[oa]s?\b|cold|cool/ },
  { fx: 'color', key: 'vibrance', step: 45, noun: /color(?:es|s)?\b|vibran|viveza/, up: /mas viv|\bvida\b|alegre|vivid|colorful|colorid|vibrant|\bpop\b|cheerful|(?:muy|esta|too|looks?) (?:apagad|dull)/, down: /mas apagad|\bdull|muted|triste/ },
  { fx: 'color', key: 'saturation', step: 35, noun: /saturacion|saturation/, up: /\bsatura(?!d|c)|\bsaturate/, down: /desatura|(?:muy|demasiado|too|over) ?satura(?:d|ted)/ },
  { fx: 'vignette', key: 'amount', step: 45, noun: /vineta|vignette|bordes oscuros|dark edges/ },
  { fx: 'vignette', key: 'grain', step: 35, noun: /\bgrano\b|\bgrain\b/ },
  { fx: 'sharpen', key: 'amount', step: 70, noun: /nitidez|sharpness|enfoque\b|detalle/, up: /nitid|sharpen|sharper|crisp|\benfoca/ },
  { fx: 'blur', key: 'radius', step: 12, noun: /desenfoque|\bblur\b/, up: /desenfoc|desenfoq|difumin|borros|blurry|blur|suaviza|soften|fuera de foco|out of focus|bokeh/ },
  { fx: 'pixelate', key: 'size', step: 18, noun: /pixel|censura/ }
]

const named: [RegExp, string][] = [
  [/\bsepia\b/, 'sepia'], [/\bnoir\b|cine negro/, 'noir'], [/vintage|retro|antigu|\bfilm\b|pelicula|analogic/, 'film'], [/atardecer|dorad|golden|sunset/, 'golden'], [/\bneon\b|cyberpunk/, 'neon'], [/duotono|duotone/, 'dusk'], [/sonad|dream/, 'dream'], [/dramatic/, 'drama'], [/\bold (?:photo|look|school)|viejit|\bvieja/, 'film'], [/blanco y negro|black and white|black & white|\bb&w\b|\bbyn\b|\bgris(?:es)?\b|\bsin color|quit\w* (?:el |los |todo el )?color|remove (?:the |all )?color|no color|gr[ae]yscale|monoch?rom/, 'silver']
]

function one(raw: string): Action[] {
  const s = plain(raw).trim()
  if (!s) return []
  const says = /(?:que diga|que dice|saying|that says|with the words?|escribe(?:le)?|escribir|write|texto|text|t[ií]tulo|title|frase|letrero|caption)\s*:?\s+(?:(?:que diga|que dice|de|del|con|saying|that says)\s+)?(.+)$/i
  const quoted = raw.match(/["“«']([^"”»']+)["”»']/)
  const wants = (r: RegExp) => r.test(s)

  if (wants(/^(deshaz|deshacer|undo|vuelve atras|atras|regresa|go back|revert)\b/)) return [{ do: 'undo' }]
  if (wants(/^(rehaz|rehacer|redo)\b/)) return [{ do: 'redo' }]
  if (quoted || wants(/\b(texto|text|escrib|write|titulo|title|frase|letrero|caption)/)) {
    const text = quoted?.[1] ?? raw.match(says)?.[1]
    if (text) return [{ do: 'text', text: text.trim() }]
  }
  if (wants(/\b(exporta|guarda|descarga|export|save|download)/)) {
    const f = s.match(/\b(png|jpe?g|webp|psd|photoshop)\b/)?.[1]
    return [{ do: 'export', format: !f ? 'png' : f.startsWith('jp') ? 'jpeg' : f === 'photoshop' ? 'psd' : (f as 'png') }]
  }

  const everythingBut = wants(/(?:deja|mant|conserv|keep|leave|menos|excepto|except|salvo)\w*\s.*(?:sujeto|personaje|persona|protagonista|subject|person|character)/)
  const back = everythingBut || wants(/\bfondo\b|background|backdrop|de atras|\batras\b|\bbehind\b|\bdetras\b/)
  const fore = !everythingBut && wants(/sujeto|protagonista|subject|persona|person\b|personaje|character|objeto principal|primer plano|foreground/)
  const removes = wants(/\b(quit\w*|elimin\w*|borra(?:r|le|lo|la|s)?|bye|get rid|drop|take out|remov\w*|delete|erase|recorta\w*|saca\w*|cut out|sin|without|transparent\w*)\b/)

  if (back) {
    const color = Object.keys(colors).find(c => new RegExp(`\\b${c}\\b`).test(s))
    const bw = named.at(-1)![0].test(s) && !/fondo (?:color )?(?:de color )?gris\b|gr[ae]y background/.test(s)
    if (color && !bw && !wants(/\bmas\b|\bmore\b|\bmenos\b|\bless\b/)) return [{ do: 'fillBack', color: colors[color] }]
    if (removes && !wants(/color|satur|brillo|luz/)) return [{ do: 'cutout' }]
  }
  if (wants(/\bselec|\bmarca\b/)) {
    if (wants(/invert|invierte/)) return [{ do: 'invertSelection' }]
    if (wants(/deselec|quita la selec|clear (the )?selec/)) return [{ do: 'deselect' }]
    if (removes || wants(/rellena|fill/)) return [{ do: 'heal' }]
    return [{ do: back ? 'selectBack' : 'select' }]
  }
  if (wants(/\bcapas?\b|\blayers?\b/)) {
    if (wants(/duplic|copia|copy/)) return [{ do: 'duplicate' }]
    if (wants(/acopla|flatten|(junta|une|merge) tod|merge all/)) return [{ do: 'flatten' }]
    if (removes) return [{ do: 'delete' }]
    if (wants(/nueva|new|agrega|anade|add/)) return [{ do: 'newLayer' }]
  }
  if ((fore && (removes || wants(/isolate|aisla|solo|only/)) && wants(/recorta|cut out|saca|isolate|aisla|deja|keep/))) return [{ do: 'cutout' }]
  if (wants(/\brecort|\bcort|\bcrop|\bcut\b|\bencuadr|formato|proporcion|aspect|cuadrad|\bsquare\b|^(?:para|for) |historia|\bstory\b|\bsea (?:vertical|horizontal)|(?:hazla|make it) (?:vertical|horizontal|para|for)/)) {
    for (const [r, ratio] of ratios) { const m = s.match(r); if (m) return [{ do: 'crop', ratio: ratio || Number(m[1]) / Number(m[2]) }] }
  }
  if (wants(/redimension|tamano|resize|\bescala(?!\s+de)|\breduce|reducir|agranda|achica|\bancho\b|\bwidth\b|\balto\b|\bheight\b|\bhalf\b|\bwide\b|\btall\b|\bmida\b|pequen|\bgrande\b|smaller|bigger|larger|\d ?px/) && !properties.some(p => p.noun.test(s))) {
    const pair = s.match(/(\d{2,5})\s*(?:x|por|by)\s*(\d{2,5})/)
    const percent = s.match(/(\d{1,3})\s*%/)
    const n = s.match(/(\d{2,5})/)
    if (pair) return [{ do: 'resize', width: +pair[1] }]
    if (percent) return [{ do: 'resize', percent: +percent[1] }]
    if (wants(/mitad|half/)) return [{ do: 'resize', percent: 50 }]
    if (wants(/doble|double/)) return [{ do: 'resize', percent: 200 }]
    if (!n) return [{ do: 'resize', percent: wants(/pequen|smaller|reduc|achica/) ? 50 : 200 }]
    if (n) return [wants(/\balto\b|height|tall/) ? { do: 'resize', height: +n[1] } : { do: 'resize', width: +n[1] }]
  }
  if (wants(/cabeza|upside down/)) return [{ do: 'rotate', degrees: 180 }]
  if (wants(/\bvolte|\bflip|espejo|mirror|reflej|dale (?:la )?vuelta/)) return [{ do: 'flip', axis: wants(/vertical/) ? 'y' : 'x' }]
  if (wants(/\bgir[ae]|\brot|\bendere|straighten|\bturn\b/)) {
    const n = Number(s.match(/(-?\d+(?:\.\d+)?)/)?.[1] ?? 90)
    return [{ do: 'rotate', degrees: wants(/izquierda|left|antihorario|counter/) ? -n : n }]
  }
  if (wants(/^(auto|automatic)|mejora|mejorar|\benhance|\bimprove|arregla|\bfix\b|se vea (?:bien|mejor)|look (?:good|better)/)) return [{ do: 'auto' }]

  const where: Where = back ? 'background' : fore ? 'subject' : 'all'
  if (/\bgrano\b|\bgrain\b/.test(s)) return [{ do: 'adjust', where, fx: { vignette: { grain: 35 * (wants(/menos|less|quita|remove/) ? -1 : 1) } } }]
  const look = named.find(([r]) => r.test(s))
  if (look) return [{ do: 'look', name: look[1], where }]
  if (wants(/\binvert|\binvierte|negativo|negative/)) return [{ do: 'adjust', where, fx: { invert: {} } }]

  const amount = s.match(/(-?\d+(?:\.\d+)?)\s*%?/)
  const strength = wants(/un poco|poquito|ligera|leve|slight|a bit|a little|bit more|suave/) ? 0.5 : wants(/mucho|mucha|muchisim|bastante|a lot|much|very|strong|fuerte/) ? 1.8 : 1
  const less = wants(/\bmenos\b|\bbaj\w*|\breduc\w*|\bless\b|\blower\b|\bdecrease\b|\btone down\b|\bturn down\b|\bdisminuy|\bquita|\bremove/)
  const fx: Values = {}
  for (const p of properties) {
    const raised = p.up?.test(s), lowered = p.down?.test(s)
    if (!p.noun.test(s) && !raised && !lowered) continue
    if (p.key === 'exposure' && /altas luces|\bluces\b|highlight/.test(s)) continue
    if (p.key === 'vibrance' && fx.color) continue
    if (p.key === 'amount' && p.fx === 'sharpen' && /desenfo/.test(s)) continue
    let sign = lowered && !raised ? -1 : 1
    if (less) sign = -sign
    const exact = amount ? Math.abs(Number(amount[1])) : null
    const size = exact === null ? p.step * strength : p.key === 'exposure' ? exact / 50 : exact
    ;(fx as Record<string, Record<string, number>>)[p.fx] = { ...(fx as Record<string, Record<string, number>>)[p.fx], [p.key]: Math.round(sign * size * 100) / 100 }
  }
  return Object.keys(fx).length ? [{ do: 'adjust', where, fx }] : []
}

/** Splits a sentence in Spanish or English in steps, and says which parts were not understood. */
export function understand(sentence: string): { actions: Action[]; unknown: string[] } {
  const holes: string[] = []
  const safe = sentence.replace(/["“«][^"”»]+["”»]/g, m => { holes.push(m); return `\u0001${holes.length - 1}\u0001` }).replace(/blanco y negro/gi, 'monocromo').replace(/black (?:and|&) white/gi, 'monochrome')
  const parts = safe.split(/\s*(?:,|;|\.(?=\s|$)|\s+(?:y luego|y despues|y después|y|and then|then|and|luego|después|despues|e)\s+)\s*/i).map(p => p.replace(/\u0001(\d+)\u0001/g, (_, i) => holes[+i])).filter(p => p?.trim())
  const actions: Action[] = []
  const unknown: string[] = []
  let place: Where | null = null
  for (const part of parts) {
    const found = one(part)
    if (!found.length) { unknown.push(part.trim()); continue }
    for (const a of found) {
      if (a.do === 'adjust' || a.do === 'look') {
        if (a.where !== 'all') place = a.where
        else if (place && parts.length > 1 && !/\btod[oa]|\bfoto|\bimagen|\bphoto|\bimage|\bwhole/.test(plain(part))) a.where = place
      } else place = null
      actions.push(a)
    }
  }
  return { actions, unknown }
}
