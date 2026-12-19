import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Artwork } from "./Artwork";
import { clearMediaMemoryCache } from "../lib/mediaCache";

const { artworkDataUrl } = vi.hoisted(() => ({ artworkDataUrl: vi.fn() }));
vi.mock("../lib/api", () => ({ media: { artworkDataUrl } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe("Artwork", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clearMediaMemoryCache();
    artworkDataUrl.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("never paints the previous owner's image while the next one loads", async () => {
    let resolveNext: (value: string) => void = () => undefined;
    artworkDataUrl.mockImplementation((_kind: string, id: string) => {
      if (id === "old") return Promise.resolve("data:image/jpeg;base64,old");
      return new Promise<string>((resolve) => {
        resolveNext = resolve;
      });
    });

    await act(async () => {
      root.render(<Artwork kind="track" id="old" priority />);
      await Promise.resolve();
    });
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/jpeg;base64,old",
    );

    await act(async () => {
      root.render(<Artwork kind="track" id="new" priority />);
    });
    expect(container.querySelector("img")).toBeNull();

    await act(async () => {
      resolveNext("data:image/jpeg;base64,new");
      await Promise.resolve();
    });
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/jpeg;base64,new",
    );
  });
});
