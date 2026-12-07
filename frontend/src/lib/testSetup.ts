import "@testing-library/jest-dom/vitest";

// jsdom does not implement 2D canvas contexts; provide a minimal stub so component
// tests render cleanly without stderr noise unless overridden by a test spy.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = () => null;
}
