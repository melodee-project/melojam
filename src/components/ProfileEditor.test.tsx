import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { settingsMock, updateSettingsMock, uploadAvatarMock, deleteAvatarMock, notifyMock } = vi.hoisted(
  () => ({
    settingsMock: vi.fn(),
    updateSettingsMock: vi.fn(),
    uploadAvatarMock: vi.fn(),
    deleteAvatarMock: vi.fn(),
    notifyMock: vi.fn(),
  }),
);

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    auth: { ...actual.auth, openExternal: vi.fn(async () => undefined) },
    profileApi: {
      settings: settingsMock,
      updateSettings: updateSettingsMock,
      uploadAvatar: uploadAvatarMock,
      deleteAvatar: deleteAvatarMock,
    },
  };
});
vi.mock("../lib/toast", () => ({
  notify: notifyMock,
}));
vi.mock("../lib/clipboard", () => ({
  copyText: vi.fn(async () => true),
}));

import { ApiError } from "../lib/api";
import type { SessionInfo } from "../lib/types";
import { ProfileEditor } from "./ProfileEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session: SessionInfo = {
  serverUrl: "https://melodee.test",
  clientId: "melojam",
  scopes: ["listener.read", "listener.write"],
  account: {
    id: "account-1",
    displayName: "Listener",
    avatarRevision: null,
  },
};

const settings = {
  profileKey: "0123456789abcdef0123456789abcdef",
  profilePath: "/user/0123456789abcdef0123456789abcdef",
  emailPath: null,
  isPublic: false,
  displayName: "Listener",
  tagline: null,
  showEmail: false,
  email: null,
  websiteUrl: null,
  showWebsiteUrl: false,
  avatarRevision: 2,
  updatedAtMillis: 1,
};

describe("ProfileEditor", () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    settingsMock.mockReset();
    updateSettingsMock.mockReset();
    uploadAvatarMock.mockReset();
    deleteAvatarMock.mockReset();
    notifyMock.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    queryClient.clear();
    container.remove();
  });

  async function render(currentSession = session) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ProfileEditor session={currentSession} />
        </QueryClientProvider>,
      );
    });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it("renders the editable profile form when settings are available", async () => {
    settingsMock.mockResolvedValue(settings);
    await render();

    expect(container.textContent).toContain("Your details");
    expect(container.textContent).toContain("Public link");
    expect(container.querySelector('input[type="email"]')).not.toBeNull();
    expect(container.querySelector('input[type="url"]')).not.toBeNull();
    expect(container.textContent).toContain("Save profile");
    expect(container.textContent).toContain("Upload avatar");
    expect(container.textContent).toContain("https://melodee.test/user/0123456789abcdef0123456789abcdef");
  });

  it("shows the avatar size limit advertised by the server", async () => {
    settingsMock.mockResolvedValue(settings);
    await render({
      ...session,
      capabilities: {
        apiVersion: "1.17.0",
        serverVersion: "1.17.0",
        maxArtworkBytes: 2 * 1024 * 1024,
      },
    });

    expect(container.textContent).toContain("up to 2 MiB");
  });

  it("offers WebP avatars only when the server contract supports them", async () => {
    settingsMock.mockResolvedValue(settings);
    await render({
      ...session,
      capabilities: {
        apiVersion: "1.19.0",
        serverVersion: "1.19.0",
      },
    });
    expect(container.querySelector('input[type="file"]')?.getAttribute("accept")).toBe(
      "image/jpeg,image/png",
    );

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await render({
      ...session,
      capabilities: {
        apiVersion: "1.20.2",
        serverVersion: "1.20.2",
      },
    });
    expect(container.querySelector('input[type="file"]')?.getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/webp",
    );
    expect(container.textContent).toContain("JPEG, PNG or WebP");
  });

  it("explains the server restriction when device credentials are refused", async () => {
    settingsMock.mockRejectedValue(new ApiError("forbidden", 403, "forbidden"));
    await render();

    expect(settingsMock).toHaveBeenCalled();
    expect(container.textContent).toContain("does not allow profile changes");
    expect(container.textContent).toContain("Manage account on Melodee");
    expect(container.querySelector('input[type="email"]')).toBeNull();
  });
});
