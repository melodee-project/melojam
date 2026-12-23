import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { notificationApi } from "./api";

describe("notificationApi", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("reads and updates notification settings", async () => {
    invokeMock.mockResolvedValue({ enabled: true, mode: "always" });
    await expect(notificationApi.settings()).resolves.toEqual({
      enabled: true,
      mode: "always",
    });
    expect(invokeMock).toHaveBeenCalledWith("notification_settings_get");

    await notificationApi.updateSettings({ enabled: true, mode: "backgroundOnly" });
    expect(invokeMock).toHaveBeenLastCalledWith("notification_settings_set", {
      settings: { enabled: true, mode: "backgroundOnly" },
    });
  });

  it("sends a test notification with an optional track", async () => {
    invokeMock.mockResolvedValue(null);
    await notificationApi.sendTest(null);
    expect(invokeMock).toHaveBeenLastCalledWith("notification_send_test", { track: null });
    const track = {
      id: "track-1",
      title: "Song",
      artistName: "Artist",
      releaseTitle: "Album",
    };
    await notificationApi.sendTest(track);
    expect(invokeMock).toHaveBeenLastCalledWith("notification_send_test", { track });
  });
});
