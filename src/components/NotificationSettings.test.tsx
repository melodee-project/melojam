import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { settingsMock, updateMock, sendTestMock, notifyMock } = vi.hoisted(() => ({
  settingsMock: vi.fn(),
  updateMock: vi.fn(),
  sendTestMock: vi.fn(),
  notifyMock: vi.fn(),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    notificationApi: {
      settings: settingsMock,
      updateSettings: updateMock,
      sendTest: sendTestMock,
    },
  };
});
vi.mock("../lib/toast", () => ({ notify: notifyMock }));

import { NotificationSettings } from "./NotificationSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const defaults = { enabled: false, mode: "backgroundOnly" as const };

describe("NotificationSettings", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    settingsMock.mockReset();
    updateMock.mockReset();
    sendTestMock.mockReset();
    notifyMock.mockReset();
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

  async function render() {
    await act(async () => {
      root.render(<NotificationSettings />);
    });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it("loads, toggles and persists notification settings", async () => {
    settingsMock.mockResolvedValue(defaults);
    updateMock.mockImplementation(async (next) => next);
    await render();

    expect(container.textContent).toContain("New track notifications");
    const toggle = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      toggle.click();
    });
    expect(updateMock).toHaveBeenCalledWith({ enabled: true, mode: "backgroundOnly" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    const always = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Always",
    ) as HTMLButtonElement;
    await act(async () => {
      always.click();
    });
    expect(updateMock).toHaveBeenLastCalledWith({ enabled: true, mode: "always" });
  });

  it("sends a test notification", async () => {
    settingsMock.mockResolvedValue(defaults);
    sendTestMock.mockResolvedValue(undefined);
    await render();

    const testButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Send test notification"),
    ) as HTMLButtonElement;
    await act(async () => {
      testButton.click();
    });
    expect(sendTestMock).toHaveBeenCalledWith(null);
    expect(notifyMock).toHaveBeenCalledWith(
      "Test notification sent",
      expect.any(String),
      "success",
    );
  });

  it("surfaces save failures", async () => {
    settingsMock.mockResolvedValue(defaults);
    updateMock.mockRejectedValue(new Error("save failed"));
    await render();

    const toggle = container.querySelector('button[role="switch"]') as HTMLButtonElement;
    await act(async () => {
      toggle.click();
    });
    expect(container.textContent).toContain("save failed");
    expect(notifyMock).toHaveBeenCalledWith(
      "Could not save notification settings",
      "save failed",
      "error",
    );
  });
});
