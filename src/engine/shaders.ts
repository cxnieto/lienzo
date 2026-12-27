export const quad = `#version 300 es
out vec2 uv;
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }`

const head = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 color;
`

const cover = `
/** How much of this layer there is at a point of the document, and with which color (premultiplied). */
uniform vec2 size;
vec4 pick(sampler2D t, mat3 m, vec2 px, vec2 at) {
  vec2 p = (m * vec3(at, 1.0)).xy;
  vec2 far = max(abs(p - px * 0.5) - px * 0.5, 0.0);
  vec2 step_ = max(fwidth(p), vec2(1e-4));
  vec2 inside = clamp((px * 0.5 - abs(p - px * 0.5)) / step_ + 0.5, 0.0, 1.0);
  if (far.x > step_.x || far.y > step_.y) return vec4(0);
  return texture(t, p / px) * inside.x * inside.y;
}
float maskAt(sampler2D t, int mode, mat3 m, vec2 px, vec2 at) {
  if (mode == 0) return 1.0;
  if (mode == 1) return texture(t, (m * vec3(at, 1.0)).xy / px).r;
  return texture(t, at / size).r;
}
`

const mixing = `
uniform int blend;
float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipColor(vec3 c) {
  float l = lum(c), n = min(c.r, min(c.g, c.b)), x = max(c.r, max(c.g, c.b));
  if (n < 0.0) c = l + (c - l) * l / (l - n);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / (x - l);
  return c;
}
vec3 setLum(vec3 c, float l) { return clipColor(c + l - lum(c)); }
float sat(vec3 c) { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
vec3 setSat(vec3 c, float s) {
  float n = min(c.r, min(c.g, c.b)), x = max(c.r, max(c.g, c.b));
  return x > n ? (c - n) * s / (x - n) : vec3(0);
}
float hard(float b, float s) { return s <= 0.5 ? b * 2.0 * s : b + (2.0 * s - 1.0) - b * (2.0 * s - 1.0); }
float dodge(float b, float s) { return b == 0.0 ? 0.0 : s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s)); }
float burn(float b, float s) { return b >= 1.0 ? 1.0 : s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s); }
float soft(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}
vec3 mixed(vec3 b, vec3 s) {
  if (blend == 1) return b * s;
  if (blend == 2) return b + s - b * s;
  if (blend == 3) return vec3(hard(s.r, b.r), hard(s.g, b.g), hard(s.b, b.b));
  if (blend == 4) return min(b, s);
  if (blend == 5) return max(b, s);
  if (blend == 6) return vec3(dodge(b.r, s.r), dodge(b.g, s.g), dodge(b.b, s.b));
  if (blend == 7) return vec3(burn(b.r, s.r), burn(b.g, s.g), burn(b.b, s.b));
  if (blend == 8) return vec3(hard(b.r, s.r), hard(b.g, s.g), hard(b.b, s.b));
  if (blend == 9) return vec3(soft(b.r, s.r), soft(b.g, s.g), soft(b.b, s.b));
  if (blend == 10) return abs(b - s);
  if (blend == 11) return b + s - 2.0 * b * s;
  if (blend == 12) return setLum(setSat(s, sat(b)), lum(b));
  if (blend == 13) return setLum(setSat(b, sat(s)), lum(b));
  if (blend == 14) return setLum(s, lum(b));
  if (blend == 15) return setLum(b, lum(s));
  return s;
}
/** W3C compositing. Both colors arrive premultiplied, and so does the result. */
vec4 over(vec4 back, vec4 front) {
  vec3 b = back.a > 0.0 ? back.rgb / back.a : vec3(0), s = front.a > 0.0 ? front.rgb / front.a : vec3(0);
  vec3 c = blend == 0 ? s : mix(s, clamp(mixed(clamp(b, 0.0, 1.0), clamp(s, 0.0, 1.0)), 0.0, 1.0), back.a);
  return vec4(c * front.a + back.rgb * (1.0 - front.a), front.a + back.a * (1.0 - front.a));
}
`

const layerUniforms = `
uniform sampler2D back, layer, mask, under, underMask;
uniform mat3 toLayer, toUnder;
uniform vec2 layerSize, underSize;
uniform int maskMode, underMode;
uniform bool clipped;
uniform float opacity;
float allowed(vec2 at) {
  float a = opacity * maskAt(mask, maskMode, toLayer, layerSize, at);
  if (clipped) a *= pick(under, toUnder, underSize, at).a * maskAt(underMask, underMode, toUnder, underSize, at);
  return a;
}
`

export const layer = `${head}${cover}${mixing}${layerUniforms}
void main() {
  vec2 at = uv * size;
  color = over(texture(back, uv), pick(layer, toLayer, layerSize, at) * allowed(at));
}`

export const adjust = `${head}${cover}${mixing}${layerUniforms}
uniform int fx;
uniform vec4 p, q;
uniform sampler2D lut, blurred;
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 gam(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float hash(vec2 v) { uvec2 u = uvec2(v) * uvec2(1597334673u, 3812015801u); uint n = (u.x ^ u.y) * 1597334673u; n ^= n >> 15; return float(n * 2246822519u) / 4294967295.0; }
vec3 light(vec3 c) {
  c = gam(lin(c) * exp2(p.x));
  float l = lum(clamp(c, 0.0, 1.0));
  float up = q.x * 0.5 * smoothstep(0.35, 1.0, l) * (1.0 - 0.35 * l), low = p.w * 0.6 * (1.0 - smoothstep(0.0, 0.6, l)) * (0.25 + l);
  c += (up + low) * (l > 0.0 ? c / max(l, 0.05) * 0.5 + 0.5 : vec3(1));
  float w = 1.0 - q.y * 0.25, b = -q.z * 0.2;
  c = (c - b) / max(0.05, w - b);
  vec3 k = clamp(c, 0.0, 1.0);
  vec3 s = k * k * (3.0 - 2.0 * k);
  return p.y >= 0.0 ? mix(k, mix(s, s * s * (3.0 - 2.0 * s), max(0.0, p.y * 2.0 - 1.0)), min(1.0, p.y * 2.0)) : mix(k, vec3(0.5), -p.y * 0.8);
}
vec3 tune(vec3 c) {
  vec3 l = lin(c) * vec3(1.0 + 0.35 * p.x + 0.12 * p.y, 1.0 - 0.2 * p.y, 1.0 - 0.35 * p.x + 0.12 * p.y);
  float before = dot(lin(c), vec3(0.2126, 0.7152, 0.0722)), after = dot(l, vec3(0.2126, 0.7152, 0.0722));
  c = gam(l * (after > 0.0 ? before / after : 1.0));
  if (q.x != 0.0) {
    float a = q.x * 3.14159265, co = cos(a), si = sin(a);
    float y = dot(c, vec3(0.299, 0.587, 0.114)), i = dot(c, vec3(0.596, -0.274, -0.322)), k = dot(c, vec3(0.211, -0.523, 0.312));
    float i2 = i * co - k * si, k2 = i * si + k * co;
    c = vec3(y + 0.956 * i2 + 0.621 * k2, y - 0.272 * i2 - 0.647 * k2, y - 1.106 * i2 + 1.703 * k2);
  }
  float g = dot(c, vec3(0.2126, 0.7152, 0.0722)), s = sat(clamp(c, 0.0, 1.0));
  return mix(vec3(g), c, max(0.0, 1.0 + p.w) * (1.0 + p.z * (1.0 - s)));
}
vec3 changed(vec3 c, vec2 at) {
  if (fx == 0) return light(c);
  if (fx == 1) return tune(c);
  if (fx == 2) { c = clamp(c, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0; return vec3(texture(lut, vec2(c.r, 0.5)).r, texture(lut, vec2(c.g, 0.5)).g, texture(lut, vec2(c.b, 0.5)).b); }
  if (fx == 3) { float g = dot(c, p.rgb); return clamp(vec3(g + 0.12 * p.w * (1.0 - g), g + 0.03 * p.w * (1.0 - g), g - 0.1 * p.w * (1.0 - g)), 0.0, 1.0); }
  if (fx == 4) return mix(p.rgb, q.rgb, lum(c));
  if (fx == 5) {
    vec2 d = (at - size * 0.5) / (size * 0.5);
    float edge = smoothstep(p.y * 1.2, p.y * 1.2 + 0.9, length(d) / 1.2);
    c = p.x >= 0.0 ? c * (1.0 - edge * p.x) : c + (1.0 - c) * edge * -p.x;
    return c + (hash(floor(at)) - 0.5) * p.z * 0.35;
  }
  vec4 near = texture(blurred, uv);
  vec3 n = near.a > 0.0 ? near.rgb / near.a : vec3(0);
  if (fx == 7) return c + (c - n) * p.x;
  return 1.0 - c;
}
void main() {
  vec2 at = uv * size;
  vec4 b = texture(back, uv);
  float a = allowed(at);
  if (fx == 6 || fx == 8) { color = blend == 0 ? mix(b, texture(blurred, uv), a) : over(b, texture(blurred, uv) * a); return; }
  vec3 c = b.a > 0.0 ? b.rgb / b.a : vec3(0);
  vec3 r = clamp(changed(c, at), 0.0, 1.0);
  if (blend != 0) r = clamp(mixed(c, r), 0.0, 1.0);
  color = vec4(mix(c, r, a) * b.a, b.a);
}`

export const blur = `${head}
uniform sampler2D back;
uniform vec2 dir;
uniform float radius;
void main() {
  float s = max(radius * 0.5, 0.01), total = 0.0;
  vec4 sum = vec4(0);
  float gap = max(1.0, radius / 32.0);
  for (float i = -ceil(radius / gap) * gap; i <= radius + 0.5; i += gap) {
    float w = exp(-i * i / (2.0 * s * s));
    sum += texture(back, uv + dir * i) * w;
    total += w;
  }
  color = sum / total;
}`

export const pixelate = `${head}
uniform sampler2D back;
uniform vec2 size;
uniform float cell;
void main() {
  vec2 from = floor(uv * size / cell) * cell;
  vec4 sum = vec4(0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) sum += texture(back, min(from + (vec2(x, y) + 0.5) * cell / 4.0, size - 0.5) / size);
  color = sum / 16.0;
}`

export const show = `${head}
uniform sampler2D image, picked, shade;
uniform mat3 toDoc;
uniform vec2 view, size;
uniform float time, zoom, dark;
uniform bool ants, masked;
float sel(vec2 p) { return p.x < 0.0 || p.y < 0.0 || p.x >= size.x || p.y >= size.y ? 0.0 : step(0.5, texture(picked, p / size).r); }
void main() {
  vec2 screen = vec2(uv.x, 1.0 - uv.y) * view;
  vec2 p = (toDoc * vec3(screen, 1.0)).xy;
  if (p.x < 0.0 || p.y < 0.0 || p.x >= size.x || p.y >= size.y) { color = vec4(0); return; }
  vec2 cell = floor(screen / (8.0 * dark));
  vec3 board = vec3(mod(cell.x + cell.y, 2.0) < 1.0 ? 0.78 : 0.92);
  vec4 c = vec4(0);
  if (zoom >= 2.0) c = texelFetch(image, ivec2(p), 0);
  else {
    int n = clamp(int(ceil(0.5 / zoom)), 1, 4);
    for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) c += texture(image, (p + ((vec2(x, y) + 0.5) / float(n) - 0.5) / zoom) / size);
    c /= float(n * n);
  }
  vec3 o = c.rgb + board * (1.0 - c.a);
  if (masked) o = mix(o, vec3(1.0, 0.25, 0.3), (1.0 - texture(shade, p / size).r) * 0.55);
  if (ants) {
    float g = 1.0 / zoom * dark, s = sel(p);
    if (s != sel(p + vec2(g, 0)) || s != sel(p + vec2(0, g))) o = vec3(mod(floor((screen.x + screen.y) / dark / 5.0 + time * 6.0), 2.0) < 1.0 ? 0.0 : 1.0);
  }
  color = vec4(o, 1);
}`

export const copy = `${head}
uniform sampler2D image;
void main() { vec4 c = texture(image, uv); color = vec4(c.a > 0.0 ? clamp(c.rgb / c.a, 0.0, 1.0) : vec3(0), c.a); }`
