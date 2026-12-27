import { describe, expect, it } from 'vitest'
import { understand, type Action } from '../src/engine/commands'

const brief = (a: Action): string => {
  if (a.do === 'adjust') return `${a.where}:${Object.entries(a.fx).flatMap(([k, v]) => Object.keys(v).length ? Object.entries(v).map(([p, n]) => `${k}.${p}${(n as number) > 0 ? '+' : '-'}`) : [k]).join(' ')}`
  if (a.do === 'look') return `${a.where}:look ${a.name}`
  return Object.values(a).map(v => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)).join(' ')
}

const cases: [string, string][] = [
  ['quita el fondo', 'cutout'], ['Elimina el fondo por favor', 'cutout'], ['remove the background', 'cutout'], ['recorta al personaje', 'cutout'], ['fondo transparente', 'cutout'],
  ['pon el fondo blanco', 'fillBack #ffffff'], ['make the background red', 'fillBack #d92d2d'],
  ['desenfoca el fondo', 'background:blur.radius+'], ['blur the background a lot', 'background:blur.radius+'], ['oscurece el fondo', 'background:light.exposure-'], ['fondo en blanco y negro', 'background:look silver'], ['make the subject brighter', 'subject:light.exposure+'], ['más color al personaje', 'subject:color.vibrance+'],
  ['más brillo', 'all:light.exposure+'], ['menos brillo', 'all:light.exposure-'], ['sube el contraste', 'all:light.contrast+'], ['baja el contraste un poco', 'all:light.contrast-'], ['less contrast', 'all:light.contrast-'], ['está muy oscura', 'all:light.exposure+'], ['aclara la foto', 'all:light.exposure+'], ['make it darker', 'all:light.exposure-'], ['levanta las sombras', 'all:light.shadows+'], ['baja las luces', 'all:light.highlights-'],
  ['más cálido', 'all:color.temperature+'], ['más cálido y con grano', 'all:color.temperature+ | all:vignette.grain+'], ['colder', 'all:color.temperature-'], ['más frío', 'all:color.temperature-'], ['saturación 40', 'all:color.saturation+'], ['colores más vivos', 'all:color.vibrance+'], ['desatura un poco', 'all:color.saturation-'],
  ['más nitidez', 'all:sharpen.amount+'], ['sharpen it', 'all:sharpen.amount+'], ['desenfoca', 'all:blur.radius+'], ['pixela la foto', 'all:pixelate.size+'], ['ponle viñeta', 'all:vignette.amount+'], ['negativo', 'all:invert'],
  ['blanco y negro', 'all:look silver'], ['black and white', 'all:look silver'], ['estilo vintage', 'all:look film'], ['sepia', 'all:look sepia'], ['que parezca atardecer', 'all:look golden'],
  ['recorta cuadrado', 'crop 1'], ['crop 16:9', 'crop 1.78'], ['recorta para historia', 'crop 0.56'], ['recorta a 4:5', 'crop 0.8'],
  ['gira a la derecha', 'rotate 90'], ['rotate 45 degrees left', 'rotate -45'], ['voltea la foto', 'flip x'], ['flip vertically', 'flip y'],
  ['ancho 1080', 'resize 1080'], ['redimensiona a 1920x1080', 'resize 1920'], ['reduce a la mitad', 'resize 50'], ['resize to 50%', 'resize 50'],
  ['escribe "Hola, mundo"', 'text Hola, mundo'], ['agrega el texto Feliz año', 'text Feliz año'], ['add text "Sale and more"', 'text Sale and more'],
  ['exporta en jpg', 'export jpeg'], ['guarda como psd', 'export psd'], ['download as png', 'export png'],
  ['selecciona al personaje', 'select'], ['selecciona el fondo', 'selectBack'], ['invierte la selección', 'invertSelection'], ['duplica la capa', 'duplicate'], ['borra esta capa', 'delete'], ['nueva capa', 'newLayer'], ['deshacer', 'undo'], ['mejora la foto', 'auto'], ['auto enhance', 'auto'],
  ['está demasiado saturada', 'all:color.saturation-'], ['se ve muy apagada', 'all:color.vibrance+'], ['más apagada', 'all:color.vibrance-'], ['hazla para historia de instagram', 'crop 0.56'], ['que sea vertical', 'crop 0.56'], ['make it half the size', 'resize 50'], ['quiero el fondo borroso', 'background:blur.radius+'], ['ponla en blanco y negro pero deja al sujeto en color', 'background:look silver'], ['pon grano de película', 'all:vignette.grain+'],
  ['recorta cuadrado y más contraste', 'crop 1 | all:light.contrast+'], ['desenfoca el fondo y oscurécelo', 'background:blur.radius+ | background:light.exposure-'], ['quita el fondo, escribe "Oferta" y exporta en png', 'cutout | text Oferta | export png']
]

describe('written orders', () => {
  it.each(cases)('%s', (words, expected) => { expect(understand(words).actions.map(brief).join(' | ')).toBe(expected) })
  it('says what it did not understand', () => {
    expect(understand('hazme millonario')).toEqual({ actions: [], unknown: ['hazme millonario'] })
    expect(understand('más contraste y llama a mamá').unknown).toEqual(['llama a mamá'])
  })
  it('"a little" is less than "a lot"', () => {
    const n = (s: string) => (understand(s).actions[0] as Extract<Action, { do: 'adjust' }>).fx.light!.contrast!
    expect(n('un poco más de contraste')).toBeLessThan(n('más contraste'))
    expect(n('mucho más contraste')).toBeGreaterThan(n('más contraste'))
    expect(n('contraste 12')).toBe(12)
  })
})
