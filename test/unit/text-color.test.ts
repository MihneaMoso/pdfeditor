/**
 * Unit tests: reading a line's ink colour off a rendered page.
 *
 * The sample must return the text's own colour, not the background's, on
 * light paper, on dark artwork and on mid-tone or coloured backgrounds alike.
 */

import { describe, expect, it } from "vite-plus/test";

import {
  sampleInkColorFromRaster,
  sampleLineColorsFromRaster,
} from "../../src/features/text-edit/text-color.ts";

const WIDTH = 80;
const HEIGHT = 24;

/** A tiny raster: `background` everywhere, `ink` in a small block of glyphs. */
function rasterOf(background: [number, number, number], ink: [number, number, number]) {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const offset = (y * WIDTH + x) * 4;
      const isInk = y >= 6 && y < 18 && x >= 10 && x < 30 && (x + y) % 3 !== 0;
      const [r, g, b] = isInk ? ink : background;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
  }
  return { width: WIDTH, height: HEIGHT, stride: WIDTH * 4, data: data.buffer };
}

const rect = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
const parse = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

describe("ink colour sampling", () => {
  it("reads dark ink off light paper", () => {
    const color = sampleInkColorFromRaster(rasterOf([255, 255, 255], [0, 0, 0]), rect, 1);
    expect(color).not.toBeNull();
    expect(parse(color!)).toEqual([0, 0, 0]);
  });

  it("reads light ink off dark artwork", () => {
    const color = sampleInkColorFromRaster(rasterOf([20, 25, 40], [255, 255, 255]), rect, 1);
    expect(color).not.toBeNull();
    expect(parse(color!)).toEqual([255, 255, 255]);
  });

  it("reads dark ink on a mid-tone background instead of the background", () => {
    const color = sampleInkColorFromRaster(rasterOf([128, 128, 128], [10, 10, 10]), rect, 1);
    expect(color).not.toBeNull();
    expect(parse(color!)).toEqual([10, 10, 10]);
  });

  it("reads dark ink on a saturated background instead of the background", () => {
    const color = sampleInkColorFromRaster(rasterOf([210, 48, 0], [0, 0, 0]), rect, 1);
    expect(color).not.toBeNull();
    expect(parse(color!)).toEqual([0, 0, 0]);
  });

  it("returns null when the region has no contrast", () => {
    const color = sampleInkColorFromRaster(rasterOf([255, 255, 255], [255, 255, 255]), rect, 1);
    expect(color).toBeNull();
  });

  it("reads the background behind light ink on dark artwork", () => {
    const colors = sampleLineColorsFromRaster(rasterOf([20, 25, 40], [255, 255, 255]), rect, 1);
    expect(colors).not.toBeNull();
    expect(parse(colors!.ink!)).toEqual([255, 255, 255]);
    expect(parse(colors!.background!)).toEqual([20, 25, 40]);
  });

  it("reads the background behind dark ink on coloured paper", () => {
    const colors = sampleLineColorsFromRaster(rasterOf([210, 48, 0], [0, 0, 0]), rect, 1);
    expect(colors).not.toBeNull();
    expect(parse(colors!.ink!)).toEqual([0, 0, 0]);
    expect(parse(colors!.background!)).toEqual([210, 48, 0]);
  });

  it("reads a short small line's ink when it is only a few pixels, not the paper", () => {
    // A page number or a single narrow glyph: fewer ink pixels than noise would
    // need. The majority white background must not be returned as the ink.
    const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
    for (const pixel of [(10 * WIDTH + 20) * 4, (11 * WIDTH + 20) * 4]) {
      data[pixel] = 0;
      data[pixel + 1] = 0;
      data[pixel + 2] = 0;
    }
    const sparse = { width: WIDTH, height: HEIGHT, stride: WIDTH * 4, data: data.buffer };
    const colors = sampleLineColorsFromRaster(sparse, rect, 1);
    expect(colors).not.toBeNull();
    expect(parse(colors!.ink!)).toEqual([0, 0, 0]);
    expect(parse(colors!.background!)).toEqual([255, 255, 255]);
  });
});
