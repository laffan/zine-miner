import { describe, expect, it } from "vitest";
import { imposeSaddle, planPrint, signatureSizes } from "../src/booklet/impose";
import { DEFAULT_BOOKLET, PAGE_SIZES } from "../src/booklet/settings";

describe("saddle-stitch imposition", () => {
  it("nests one signature of 8 pages", () => {
    expect(imposeSaddle(8)).toEqual([
      { front: { left: 7, right: 0 }, back: { left: 1, right: 6 } },
      { front: { left: 5, right: 2 }, back: { left: 3, right: 4 } },
    ]);
  });

  it("puts every page exactly once", () => {
    for (const n of [4, 8, 12, 16, 40, 64]) {
      for (const per of [0, 4, 8, 16]) {
        const seen = imposeSaddle(n, per).flatMap((s) => [s.front.left, s.front.right, s.back.left, s.back.right]);
        expect(seen.slice().sort((a, b) => a! - b!)).toEqual(Array.from({ length: n }, (_, i) => i));
      }
    }
  });

  it("splits into signatures", () => {
    expect(signatureSizes(40, 16)).toEqual([16, 16, 8]);
    expect(signatureSizes(10, 0)).toEqual([12]);
    expect(imposeSaddle(8, 4)).toEqual([
      { front: { left: 3, right: 0 }, back: { left: 1, right: 2 } },
      { front: { left: 7, right: 4 }, back: { left: 5, right: 6 } },
    ]);
  });

  it("leaves pages past the end blank", () => {
    const sheets = imposeSaddle(6);
    expect(sheets[0].front).toEqual({ left: null, right: 0 });
    expect(sheets[0].back).toEqual({ left: 1, right: null });
  });
});

describe("print plan", () => {
  const hl = PAGE_SIZES.halfLetter;
  const ql = PAGE_SIZES.quarterLetter;

  it("puts half-letter spreads on landscape letter, one per side", () => {
    const plan = planPrint(8, hl.w, hl.h, { ...DEFAULT_BOOKLET, sheetSize: "letter" });
    expect(plan.sheetW).toBe(792);
    expect(plan.sheetH).toBe(612);
    expect(plan.scale).toBe(1);
    expect(plan.rows * plan.cols).toBe(1);
    expect(plan.sides).toHaveLength(4);
    expect(plan.instructions[0]).toMatch(/short edge/);
  });

  it("stacks two quarter-letter spreads on portrait letter, cut-and-stack order", () => {
    const plan = planPrint(16, ql.w, ql.h, { ...DEFAULT_BOOKLET, sheetSize: "letter", fillSheet: true });
    expect([plan.sheetW, plan.sheetH]).toEqual([612, 792]);
    expect(plan.rows).toBe(2);
    expect(plan.paperSheets).toBe(2);
    // Paper sheet 1 holds folded sheets 1 (top) and 3 (bottom).
    const front1 = plan.sides[0].slots;
    expect(front1.map((s) => [s.left, s.right])).toEqual([
      [15, 0],
      [11, 4],
    ]);
    expect(plan.instructions[0]).toMatch(/long edge/);
  });

  it("mirrors columns on the back", () => {
    const plan = planPrint(16, 3 * 72, 4 * 72, { ...DEFAULT_BOOKLET, sheetSize: "tabloid", fillSheet: true });
    expect(plan.cols).toBeGreaterThan(1);
    const front = plan.sides[0].slots;
    const back = plan.sides[1].slots;
    // The spread in the first column on the front is backed by the last column.
    const f0 = front[0];
    const b0 = back[0];
    expect(b0.y).toBe(f0.y);
    expect(b0.x).toBeCloseTo(plan.sheetW - f0.x - plan.pageW * 2 * plan.scale, 3);
  });

  it("scales down when a spread is larger than the paper", () => {
    const a5 = PAGE_SIZES.a5;
    const plan = planPrint(4, a5.w, a5.h, { ...DEFAULT_BOOKLET, sheetSize: "letter" });
    expect(plan.scale).toBeLessThan(1);
    expect(plan.pageW * 2 * plan.scale).toBeLessThanOrEqual(plan.sheetW + 0.01);
    expect(plan.pageH * plan.scale).toBeLessThanOrEqual(plan.sheetH + 0.01);
  });

  it("prints reading order without imposition", () => {
    const plan = planPrint(5, hl.w, hl.h, { ...DEFAULT_BOOKLET, imposition: "none" });
    expect(plan.sides.map((s) => s.slots[0].right)).toEqual([0, 1, 2, 3, 4]);
    expect([plan.sheetW, plan.sheetH]).toEqual([hl.w, hl.h]);
  });
});
