import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { playlistApi } from "./api";

type Invocation = { command: string; args: Record<string, unknown> };

function invocations(): Invocation[] {
  return invokeMock.mock.calls.map(([command, args]) => ({
    command: command as string,
    args: args as Record<string, unknown>,
  }));
}

function track(id: string, title: string) {
  return { id, title, favorite: false, durationMs: 60_000 };
}

describe("dynamic playlist API", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("reads a dynamic result count through a short-lived evaluation", async () => {
    invokeMock.mockImplementation(async (_command: string, args: { method: string; path: string }) => {
      if (args.method === "POST" && args.path === "/api/v1/playlists/p1/evaluations") {
        return {
          status: 201,
          data: {
            evaluationId: "e1",
            resultCount: 25,
            hasMoreMatches: true,
            appliedPolicy: { order: "title_asc", maxTracks: 25 },
          },
        };
      }
      if (args.method === "DELETE" && args.path === "/api/v1/playlist-evaluations/e1") {
        return { status: 204, data: null };
      }
      throw new Error(`unexpected ${args.method} ${args.path}`);
    });

    await expect(playlistApi.count("p1", 3)).resolves.toEqual({
      count: 25,
      hasMoreMatches: true,
      maxTracks: 25,
      legacy: false,
    });
    const calls = invocations();
    expect(calls[0].args.body).toMatchObject({ revision: 3, mode: "explicit", pageSize: 1 });
    expect(calls[0].args.idempotencyKey).toEqual(expect.any(String));
    expect(calls.some((call) => call.args.method === "DELETE")).toBe(true);
  });

  it("falls back to legacy detail pages when no explicit policy exists", async () => {
    invokeMock.mockImplementation(async (_command: string, args: { method: string; path: string }) => {
      if (args.method === "POST" && args.path === "/api/v1/playlists/legacy-1/evaluations") {
        return {
          status: 409,
          data: { error: { code: "result_policy_required", message: "save an explicit result policy" } },
        };
      }
      if (args.method === "GET" && args.path === "/api/v1/playlists/legacy-1?limit=100") {
        return {
          status: 200,
          data: { evaluated: { items: [track("t1", "One")], nextCursor: "next" } },
        };
      }
      if (
        args.method === "GET" &&
        args.path.includes("/api/v1/playlists/legacy-1?") &&
        args.path.includes("cursor=next")
      ) {
        return {
          status: 200,
          data: { evaluated: { items: [track("t2", "Two")], nextCursor: null } },
        };
      }
      throw new Error(`unexpected ${args.method} ${args.path}`);
    });

    await expect(playlistApi.count("legacy-1", 1)).resolves.toEqual({
      count: 2,
      hasMoreMatches: false,
      legacy: true,
      capped: false,
    });
    expect(invocations().some((call) => call.args.method === "DELETE")).toBe(false);
  });

  it("enriches evaluated results from the ordered snapshot", async () => {
    invokeMock.mockImplementation(async (_command: string, args: { method: string; path: string }) => {
      if (args.method === "POST" && args.path === "/api/v1/playlists/p2/evaluations") {
        return {
          status: 201,
          data: {
            evaluationId: "e2",
            resultCount: 1,
            hasMoreMatches: false,
            appliedPolicy: { order: "title_asc", maxTracks: 100 },
            items: [{ occurrenceId: "o1", ordinal: 1, trackId: "t1", title: "One", available: true }],
            nextCursor: null,
          },
        };
      }
      if (args.method === "GET" && args.path === "/api/v1/playlist-evaluations/e2/snapshot") {
        return {
          status: 200,
          data: {
            schema: "melodee-playlist-snapshot/1",
            kind: "static",
            evaluationId: "e2",
            selectionMode: "explicit",
            resultPolicy: { order: "title_asc", maxTracks: 100 },
            entries: [
              {
                occurrenceId: "o1",
                ordinal: 1,
                available: true,
                track: {
                  namespace: "melodee",
                  instance: "i1",
                  id: "t1",
                  capturedTitle: "One",
                  capturedDurationMillis: 60_000,
                  artist: "An Artist",
                  release: "An Album",
                  releaseYear: 1999,
                },
              },
            ],
          },
        };
      }
      if (args.method === "DELETE" && args.path === "/api/v1/playlist-evaluations/e2") {
        return { status: 204, data: null };
      }
      throw new Error(`unexpected ${args.method} ${args.path}`);
    });

    const result = await playlistApi.evaluateAll("p2", 1);
    expect(result.resultCount).toBe(1);
    expect(result.items[0]).toMatchObject({
      trackId: "t1",
      title: "One",
      durationMillis: 60_000,
      available: true,
      artistName: "An Artist",
      releaseTitle: "An Album",
      releaseYear: 1999,
    });
    expect(invocations().some((call) => call.args.method === "DELETE")).toBe(true);
  });

  it("falls back to evaluation pages when snapshot export is unavailable", async () => {
    invokeMock.mockImplementation(async (_command: string, args: { method: string; path: string }) => {
      if (args.method === "POST" && args.path === "/api/v1/playlists/p3/evaluations") {
        return {
          status: 201,
          data: {
            evaluationId: "e3",
            resultCount: 2,
            hasMoreMatches: false,
            appliedPolicy: { order: "title_asc", maxTracks: 100 },
            items: [{ occurrenceId: "o1", ordinal: 1, trackId: "t1", title: "One", available: true }],
            nextCursor: "page-2",
          },
        };
      }
      if (args.method === "GET" && args.path.endsWith("/api/v1/playlist-evaluations/e3/snapshot")) {
        return { status: 403, data: { error: { code: "forbidden", message: "not allowed" } } };
      }
      if (
        args.method === "GET" &&
        args.path.includes("/api/v1/playlist-evaluations/e3?") &&
        args.path.includes("cursor=page-2")
      ) {
        return {
          status: 200,
          data: {
            evaluationId: "e3",
            resultCount: 2,
            hasMoreMatches: false,
            items: [{ occurrenceId: "o2", ordinal: 2, trackId: "t2", title: "Two", available: true }],
            nextCursor: null,
          },
        };
      }
      if (args.method === "DELETE" && args.path === "/api/v1/playlist-evaluations/e3") {
        return { status: 204, data: null };
      }
      throw new Error(`unexpected ${args.method} ${args.path}`);
    });

    const result = await playlistApi.evaluateAll("p3", 1);
    expect(result.items.map((item) => item.title)).toEqual(["One", "Two"]);
    expect(result.items[1].artistName).toBeUndefined();
    expect(invocations().some((call) => call.args.method === "DELETE")).toBe(true);
  });
});
