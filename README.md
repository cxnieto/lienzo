# Lienzo

A photo editor for the browser: layers, masks, retouching, Photoshop files, and a box where you write what you want. Photos never leave the device, and it works offline.

![The editor with a blurred gray background behind a cat](docs/editor.png)

## What it does

- **Layers that keep the original.** Images, text, shapes and adjustments, with 16 blend modes, opacity, masks and clipping. Moving a slider never changes the photo underneath.
- **Written orders, in Spanish and English.** "Blur the background and write "Hello"" becomes separate layers that can be edited or undone.
- **Remove the background** with a small neural network that runs on the device.
- **Remove an object** by painting over it: the hole is filled with pieces of the same photo.
- **Cut out an object** by drawing a box around it.
- **Light, color, curves, black and white, blur, sharpen, grain** and 11 looks.
- Brush, eraser, clone, fill, gradient, wand, lasso, crop and straighten. Photoshop's usual shortcuts.
- Opens JPG, PNG, WebP and PSD. Saves JPG, PNG, WebP, PSD and its own `.lienzo` project. Installed as an app, it opens them from the system too.
- **Nothing to save by hand.** The last eight works stay on the device and wait on the start page, also when the tab is closed right after a change.

## Run it

```sh
npm install
npm run dev
```

`npm run build` leaves a static site in `dist/`. It needs no server of its own.

## How it works

| Part | Where | How |
| --- | --- | --- |
| Joining layers | `engine/render.ts`, `engine/shaders.ts` | WebGL2, 16-bit float per channel, W3C compositing formulas |
| Object from a box | `engine/cut.ts` | GrabCut: color mixtures plus a Boykov-Kolmogorov minimum cut, then a guided filter so the edge follows the photo |
| Removing objects | `engine/heal.ts` | PatchMatch from small to large |
| Finding the subject | `engine/worker.ts` | U²-Net small (4.6 MB) with ONNX Runtime Web |
| Written orders | `engine/commands.ts` | Rules, not a language model: instant, private and predictable |

The heavy parts run in a worker, so the page keeps answering.

## What was measured

- **Blend modes** against Chrome's own canvas on random opaque pixels: 15 of 16 differ by at most 1 level out of 255. Color burn reaches 8 on some pixels.
- **PSD round trip**: exporting and opening again changes the image by at most 2 levels.
- **Written orders**: 45 of 50 phrases understood on a list written after the rules and before fixing its misses. I wrote that list myself, so expect less with other people's words.

## Limits

- Images up to 8192 px per side.
- PSD: adjustments and editable text from Photoshop are not brought in as such. When a Lienzo document has adjustments, the exported PSD holds the finished image on top and the layers in a hidden group.
- No CMYK, no RAW, no vector paths.
- The background remover works best with one clear subject, and fine hair comes out soft.

## Tests

`npm test` checks the engine and the written orders. `npm run e2e` opens the built editor in Chrome and uses it: painting, cutting, healing, PSD, project files, export and offline.

## Credits

[U²-Net](https://github.com/xuebinqin/U-2-Net) (Apache 2.0) through [rembg](https://github.com/danielgatis/rembg)'s ONNX file, [ONNX Runtime](https://onnxruntime.ai) (MIT), [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT). Sample photos of the cat and the coffee come from [scikit-image](https://scikit-image.org).

MIT License.
