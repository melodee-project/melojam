import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { ApiError, profileApi } from "./api";

describe("profileApi", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("reads profile settings over the authenticated proxy", async () => {
    invokeMock.mockResolvedValue({ status: 200, data: { displayName: "Listener" } });
    await expect(profileApi.settings()).resolves.toEqual({ displayName: "Listener" });
    expect(invokeMock).toHaveBeenCalledWith("api_request", {
      method: "GET",
      path: "/api/v1/profile/settings",
      body: null,
      idempotencyKey: null,
    });
  });

  it("sends partial profile updates with explicit null clears", async () => {
    invokeMock.mockResolvedValue({ status: 200, data: { displayName: "Updated" } });
    await profileApi.updateSettings({ displayName: "Updated", tagline: null });
    expect(invokeMock).toHaveBeenCalledWith("api_request", {
      method: "PATCH",
      path: "/api/v1/profile/settings",
      body: { displayName: "Updated", tagline: null },
      idempotencyKey: null,
    });
  });

  it("surfaces server validation failures as ApiError", async () => {
    invokeMock.mockResolvedValue({
      status: 422,
      data: { error: { code: "invalid_input", message: "websiteUrl must use http or https" } },
    });
    await expect(
      profileApi.updateSettings({ websiteUrl: "javascript:alert(1)" }),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 422,
      code: "invalid_input",
      message: "websiteUrl must use http or https",
    } satisfies Partial<ApiError>);
  });

  it("uploads and deletes the avatar through dedicated commands", async () => {
    invokeMock
      .mockResolvedValueOnce({
        status: 201,
        data: { revision: 3, width: 512, height: 512, mediaType: "image/png" },
      })
      .mockResolvedValueOnce({ status: 204, data: null });

    await expect(profileApi.uploadAvatar("aGVsbG8=", "image/png")).resolves.toEqual({
      revision: 3,
      width: 512,
      height: 512,
      mediaType: "image/png",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(1, "profile_upload_avatar", {
      bytesBase64: "aGVsbG8=",
      mediaType: "image/png",
    });

    await expect(profileApi.deleteAvatar()).resolves.toBeNull();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "profile_delete_avatar");
  });
});
