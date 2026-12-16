import { describe, expect, it } from "vitest";
import { parseRoute, routeHref, routeParams } from "./router";

describe("parseRoute", () => {
  it("reads known routes", () => {
    expect(parseRoute("#/settings")).toBe("settings");
    expect(parseRoute("#/translate")).toBe("translate");
    expect(parseRoute("#settings")).toBe("settings");
    expect(parseRoute("#/settings?tab=camera")).toBe("settings");
  });

  it("falls back to the Home page", () => {
    expect(parseRoute("")).toBe("home");
    expect(parseRoute("#/")).toBe("home");
    expect(parseRoute("#/does-not-exist")).toBe("home");
    expect(parseRoute("#/home?section=team")).toBe("home");
  });

  it("carries parameters to a screen (Accuracy Test → re-record a word)", () => {
    const href = routeHref("train", { word: "thank-you" });
    expect(href).toBe("#/train?word=thank-you");
    expect(parseRoute(href)).toBe("train");
    expect(routeParams(href).get("word")).toBe("thank-you");
    expect(routeParams("#/train").get("word")).toBeNull();
    expect(parseRoute("#/accuracy")).toBe("accuracy");
  });
});
