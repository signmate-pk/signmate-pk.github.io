import { describe, expect, it } from "vitest";
import { isVendorNoise } from "./consoleFilter";

describe("isVendorNoise", () => {
  it("recognises MediaPipe's informational and warning lines", () => {
    expect(
      isVendorNoise(
        "W0000 00:00:1764500000.123000       1 landmark_projection_calculator.cc:186] Using NORM_RECT without IMAGE_DIMENSIONS",
      ),
    ).toBe(true);
    expect(isVendorNoise("I0000 00:00:1764500000.123000       1 gl_context.cc:369] GL version: 3.0")).toBe(true);
    expect(isVendorNoise("INFO: Created TensorFlow Lite XNNPACK delegate for CPU.")).toBe(true);
    expect(isVendorNoise("Graph successfully started running.")).toBe(true);
  });

  it("never hides real errors or the app's own messages", () => {
    expect(isVendorNoise("E0000 00:00:1764500000.123000 1 calculator_graph.cc:928] Calculator failed")).toBe(false);
    expect(isVendorNoise("Uncaught TypeError: x is undefined")).toBe(false);
    expect(isVendorNoise("Warning: something in React")).toBe(false);
  });
});
