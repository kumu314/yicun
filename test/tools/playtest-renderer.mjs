import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyRenderer } from "../../scripts/playtest-renderer.mjs";

test("WebGL without an identifiable renderer is not hardware evidence", () => {
  for (const [webgl, renderer, unmasked] of [
    ["none", null, false], ["WebGL2", "WebKit WebGL", false],
    ["WebGL2", "unknown driver", true], ["WebGL2", null, true],
  ]) assert.equal(classifyRenderer({ webgl, renderer, unmasked }).software, null);
});

test("software signatures take precedence over hardware-like strings", () => {
  for (const renderer of ["ANGLE (NVIDIA SwiftShader Device)", "Mesa llvmpipe", "Microsoft Basic Render Driver"]) {
    assert.equal(classifyRenderer({ webgl: "WebGL2", renderer, unmasked: true }).software, true);
  }
  assert.equal(classifyRenderer({ webgl: "WebGL2", renderer: "ANGLE (NVIDIA GeForce RTX 3060)", unmasked: true }).software, false);
});
