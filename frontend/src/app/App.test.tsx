import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("App", () => {
  it("renders the Hello placeholder page", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Hello" })).toBeInTheDocument();
  });
});
