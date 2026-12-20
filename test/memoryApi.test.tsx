import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { InternalAxiosRequestConfig } from "axios";
import { AuthContext } from "@/auth/useAuth";

/**
 * useMemoryApi: each call goes to memory-api with the stub token when there is
 * one, converts snake_case answers, and retries twice (1 s, then 2 s) before
 * giving up. Every axios instance is real; only its transport is replaced.
 */

type Reply = { status?: number; data?: unknown };
const net = vi.hoisted(() => ({
  sent: [] as InternalAxiosRequestConfig[],
  answer: (() => ({})) as (c: InternalAxiosRequestConfig) => Reply,
}));

vi.mock("axios", async (importOriginal) => {
  const real = (await importOriginal<typeof import("axios")>()).default;
  const adapter = async (config: InternalAxiosRequestConfig) => {
    net.sent.push(config);
    const { status = 200, data = {} } = net.answer(config);
    const response = { data, status, statusText: "", headers: {}, config };
    if (status >= 400)
      throw new real.AxiosError("fail", "ERR", config, null, response);
    return response;
  };
  const realCreate = real.create.bind(real);
  const create: typeof real.create = (cfg) => realCreate({ ...cfg, adapter });
  return { default: Object.assign(real, { create }) };
});

const { useMemoryApi } = await import("@/lib/memoryApi");

const ROW = {
  memory_id: "m1",
  content: "likes tea",
  category: "preference",
  importance: "high",
  tags: ["drink"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  access_count: 3,
  last_accessed_at: "2026-01-03T00:00:00Z",
  source: "manual",
  is_active: false,
};

function hook(access?: string) {
  return renderHook(() => useMemoryApi(), {
    wrapper: ({ children }) => (
      <AuthContext.Provider
        value={
          { authTokens: access ? { access, refresh: "" } : null } as never
        }
      >
        {children}
      </AuthContext.Provider>
    ),
  }).result.current;
}

beforeEach(() => {
  net.sent = [];
  net.answer = () => ({});
});
afterEach(() => vi.useRealTimers());

describe("useMemoryApi", () => {
  it("refuses to run outside the AuthProvider", () => {
    // React reports the render error through console and window "error".
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const quiet = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener("error", quiet);
    expect(() => renderHook(() => useMemoryApi())).toThrow(/AuthProvider/);
    window.removeEventListener("error", quiet);
    spy.mockRestore();
  });

  it("lists memories with the token and converts them", async () => {
    net.answer = () => ({
      data: {
        data: [ROW, { ...ROW, memory_id: "m2", tags: null, access_count: 0, last_accessed_at: null, is_active: undefined }],
        pagination: { limit: 2, offset: 0, total: 9 },
      },
    });
    const { memories, pagination } = await hook("tok").getAllMemories({
      category: "fact",
    });

    expect(net.sent[0].url).toBe("/v1/memories");
    expect(net.sent[0].params).toEqual({ category: "fact" });
    expect(net.sent[0].headers.Authorization).toBe("Bearer tok");
    expect(memories[0]).toMatchObject({
      id: "m1",
      tags: ["drink"],
      accessCount: 3,
      isActive: false,
      updatedAt: new Date("2026-01-02T00:00:00Z"),
      lastAccessedAt: new Date("2026-01-03T00:00:00Z"),
    });
    expect(memories[1]).toMatchObject({
      tags: [],
      accessCount: 0,
      lastAccessedAt: null,
      isActive: true,
    });
    expect(pagination.total).toBe(9);
  });

  it("sends no Authorization header without a token (cookie only)", async () => {
    net.answer = () => ({ data: ROW });
    await hook().getMemoryById("m1");
    expect(net.sent[0].headers.Authorization).toBeUndefined();
    expect(net.sent[0].withCredentials).toBe(true);
  });

  it("creates, updates and deletes", async () => {
    net.answer = () => ({ data: ROW });
    const api = hook("tok");
    await api.createMemory({
      content: "c",
      category: "fact",
      importance: "low",
    });
    await api.updateMemory("m1", { content: "d" });
    await api.deleteMemory("m1");
    expect(net.sent.map((c) => [c.method, c.url])).toEqual([
      ["post", "/v1/memories"],
      ["patch", "/v1/memories/m1"],
      ["delete", "/v1/memories/m1"],
    ]);
    expect(JSON.parse(net.sent[1].data)).toEqual({ content: "d" });
  });

  it("toggles a memory from its current state", async () => {
    net.answer = (c) => ({
      data: c.method === "get" ? ROW : { ...ROW, is_active: true },
    });
    const toggled = await hook().toggleMemoryActive("m1");
    expect(JSON.parse(net.sent[1].data)).toEqual({ is_active: true });
    expect(toggled.isActive).toBe(true);
  });

  it("converts the stats", async () => {
    net.answer = () => ({
      data: {
        total_memories: 2,
        active_memories: 1,
        inactive_memories: 1,
        by_category: {},
        by_importance: {},
        by_source: {},
        most_accessed: [
          {
            memory_id: "m1",
            content: "c",
            category: "fact",
            importance: "low",
            access_count: 5,
          },
        ],
        recently_updated: [
          { memory_id: "m1", content: "c", updated_at: "2026-01-02T00:00:00Z" },
        ],
        storage_size_mb: 0.5,
      },
    });
    const stats = await hook("tok").getMemoryStats();
    expect(stats).toMatchObject({
      totalMemories: 2,
      mostAccessed: [{ memoryId: "m1", accessCount: 5 }],
      recentlyUpdated: [{ updatedAt: new Date("2026-01-02T00:00:00Z") }],
      storageSizeMb: 0.5,
    });
  });

  it("searches semantically and maps the results", async () => {
    net.answer = () => ({
      data: {
        results: [
          {
            memory_id: "m1",
            content: "c",
            category: "fact",
            relevance_score: 0.9,
          },
        ],
      },
    });
    const api = hook("tok");
    expect(await api.searchMemories("tea")).toEqual([
      { memoryId: "m1", content: "c", category: "fact", relevanceScore: 0.9 },
    ]);
    expect(JSON.parse(net.sent[0].data)).toEqual({
      query: "tea",
      limit: 10,
      min_relevance: 0.5,
    });
    net.answer = () => ({ data: {} });
    expect(await api.searchMemories("tea", 3, 0.1)).toEqual([]);
  });

  it("retries a failed call and succeeds on the next attempt", async () => {
    vi.useFakeTimers();
    let calls = 0;
    net.answer = () => (++calls === 1 ? { status: 503 } : { data: ROW });
    const p = hook().getMemoryById("m1");
    await vi.advanceTimersByTimeAsync(1000);
    expect((await p).id).toBe("m1");
    expect(calls).toBe(2);
  });

  it.each([
    ["getAllMemories", (a: ReturnType<typeof hook>) => a.getAllMemories()],
    ["getMemoryById", (a: ReturnType<typeof hook>) => a.getMemoryById("m")],
    [
      "createMemory",
      (a: ReturnType<typeof hook>) =>
        a.createMemory({ content: "c", category: "fact", importance: "low" }),
    ],
    [
      "updateMemory",
      (a: ReturnType<typeof hook>) => a.updateMemory("m", { content: "c" }),
    ],
    ["deleteMemory", (a: ReturnType<typeof hook>) => a.deleteMemory("m")],
    ["getMemoryStats", (a: ReturnType<typeof hook>) => a.getMemoryStats()],
  ])("%s gives up after three attempts", async (_name, call) => {
    vi.useFakeTimers();
    net.answer = () => ({ status: 500 });
    const p = call(hook());
    const settled = expect(p).rejects.toThrow("fail");
    await vi.advanceTimersByTimeAsync(3000);
    await settled;
    expect(net.sent).toHaveLength(3);
  });
});
