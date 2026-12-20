import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { AuthContext } from "@/auth/useAuth";
import { ThemeProvider } from "@/context/ThemeContext";
import type { Memory } from "@/lib/memoryApi";

/**
 * The memory manager page (Index) and its sidebar, header, card and editor, with
 * useMemoryApi replaced: load, create, edit, delete, toggle, the category filter,
 * the sidebar search and the debounced semantic search with its text fallback.
 */

const api = vi.hoisted(() => ({
  getAllMemories: vi.fn(),
  createMemory: vi.fn(),
  updateMemory: vi.fn(),
  deleteMemory: vi.fn(),
  toggleMemoryActive: vi.fn(),
  searchMemories: vi.fn(),
}));
const toast = vi.hoisted(() => vi.fn());

vi.mock("@/lib/memoryApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/memoryApi")>()),
  useMemoryApi: () => api,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

const { default: Index } = await import("@/pages/Index");
const { MemoryEditor } = await import("@/components/MemoryEditor");

const HOUR = 3600 * 1000;
const mem = (id: string, over: Partial<Memory> = {}): Memory => ({
  id,
  content: `memory ${id}`,
  category: "preference",
  importance: "medium",
  tags: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  accessCount: 0,
  lastAccessedAt: null,
  source: "manual",
  isActive: true,
  ...over,
});
const MEMORIES = [
  mem("a", { content: "Likes green tea", tags: ["drink", "tea", "morning"] }),
  mem("b", {
    category: "fact",
    importance: "critical",
    updatedAt: new Date(Date.now() - 5 * HOUR),
    source: "inferred",
  }),
  mem("c", {
    category: "context",
    importance: "high",
    isActive: false,
    updatedAt: new Date(Date.now() - 3 * 24 * HOUR),
    source: "imported",
  }),
  mem("d", {
    category: "instruction",
    importance: "low",
    updatedAt: new Date(Date.now() - 30 * 24 * HOUR),
  }),
];

const logoutUser = vi.fn();
function renderPage() {
  return render(
    <AuthContext.Provider
      value={
        { user: { name: "Ann Lee", email: "ann@x.test" }, logoutUser } as never
      }
    >
      <ThemeProvider>
        <Index />
      </ThemeProvider>
    </AuthContext.Provider>,
  );
}
const main = () => document.querySelector("main") ?? document.body;
const card = (text: string) =>
  screen
    .getAllByText(text)
    .map((el) => el.closest(".rounded-lg.border, [class*='border-l-4']"))
    .find((el) => el?.querySelector("[title='Edit memory']")) as HTMLElement;
const openMenu = (trigger: HTMLElement) =>
  fireEvent.keyDown(trigger, { key: "Enter" });

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  vi.clearAllMocks();
  // The header's connection probe: no network in unit tests.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  api.getAllMemories.mockResolvedValue({
    memories: MEMORIES,
    pagination: { total: 4 },
  });
  api.searchMemories.mockResolvedValue([]);
});

describe("Index (memory manager)", () => {
  it("loads and lists memories, with counts and relative times", async () => {
    renderPage();
    expect(screen.getByText("Loading memories...")).toBeInTheDocument();
    expect(await screen.findByText("3 active / 4 total")).toBeInTheDocument();
    for (const t of ["Just now", "5h ago", "3d ago", "4w ago", "+1"])
      expect(screen.getByText(t)).toBeInTheDocument();
    expect(screen.getByText("AI inferred")).toBeInTheDocument();
    expect(screen.getAllByText("Inactive").length).toBeGreaterThan(0);
  });

  it("shows the empty state, and a toast when loading fails", async () => {
    api.getAllMemories.mockRejectedValue(new Error("down"));
    renderPage();
    expect(await screen.findByText("No memories yet")).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive" }),
    );
    expect(screen.getByText(/No memories yet. Add your first/)).toBeVisible();
  });

  it("creates a memory through the editor", async () => {
    api.createMemory.mockResolvedValue(mem("new", { content: "Brand new" }));
    renderPage();
    await screen.findByText("3 active / 4 total");
    fireEvent.click(screen.getByRole("button", { name: /Add Memory/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Memory Content"), {
      target: { value: "  Brand new  " },
    });
    const tag = within(dialog).getByLabelText("Tags");
    fireEvent.change(tag, { target: { value: " Work " } });
    fireEvent.keyDown(tag, { key: "Enter" });
    fireEvent.change(tag, { target: { value: "work" } });
    fireEvent.keyDown(tag, { key: "Enter" }); // duplicate: ignored
    fireEvent.keyDown(tag, { key: "a" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Memory" }));

    await waitFor(() =>
      expect(api.createMemory).toHaveBeenCalledWith({
        content: "Brand new",
        category: "preference",
        importance: "medium",
        tags: ["work"],
      }),
    );
    expect((await screen.findAllByText("Brand new")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("edits a memory, and reports a failed save", async () => {
    api.updateMemory
      .mockRejectedValueOnce(new Error("nope"))
      .mockResolvedValue(mem("a", { content: "Likes black tea" }));
    renderPage();
    await screen.findByText("3 active / 4 total");
    fireEvent.click(
      within(card("Likes green tea")).getByTitle("Edit memory"),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Edit Memory")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Memory Content"), {
      target: { value: "Likes black tea" },
    });
    const update = within(dialog).getByRole("button", {
      name: "Update Memory",
    });
    fireEvent.click(update);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "destructive" }),
      ),
    );
    fireEvent.click(update);
    await waitFor(() =>
      expect(within(main()).getByText("Likes black tea")).toBeInTheDocument(),
    );
    expect(api.updateMemory).toHaveBeenLastCalledWith(
      "a",
      expect.objectContaining({ content: "Likes black tea" }),
    );
  });

  it("deletes a memory after confirmation, and reports a failure", async () => {
    api.deleteMemory
      .mockRejectedValueOnce(new Error("nope"))
      .mockResolvedValue(undefined);
    renderPage();
    await screen.findByText("3 active / 4 total");
    const del = () => {
      fireEvent.click(
        within(card("Likes green tea")).getByTitle("Delete memory"),
      );
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    };
    del();
    await waitFor(() => expect(api.deleteMemory).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText("Likes green tea").length).toBeGreaterThan(0);
    del();
    await waitFor(() =>
      expect(screen.queryByText("Likes green tea")).toBeNull(),
    );
  });

  it("toggles a memory's active state, and reports a failure", async () => {
    api.toggleMemoryActive
      .mockResolvedValueOnce({ ...MEMORIES[0], isActive: false })
      .mockResolvedValueOnce({ ...MEMORIES[0], isActive: true })
      .mockRejectedValueOnce(new Error("nope"));
    renderPage();
    await screen.findByText("3 active / 4 total");
    const toggle = (title: RegExp) =>
      fireEvent.click(within(card("Likes green tea")).getByTitle(title));
    toggle(/Deactivate/);
    expect(await screen.findByText("2 active / 4 total")).toBeInTheDocument();
    toggle(/Activate memory/);
    expect(await screen.findByText("3 active / 4 total")).toBeInTheDocument();
    toggle(/Deactivate/);
    await waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith(
        expect.objectContaining({ variant: "destructive" }),
      ),
    );
  });

  it("selects a memory in the sidebar, and deselects it", async () => {
    renderPage();
    await screen.findByText("3 active / 4 total");
    const item = () =>
      screen
        .getAllByText("Likes green tea")
        .find((el) => el.closest("[data-sidebar='menu-button']"))!;
    fireEvent.click(item());
    expect(card("Likes green tea").className).toMatch(/ring-2/);
    fireEvent.click(item());
    expect(card("Likes green tea").className).not.toMatch(/ring-2/);
  });

  it("filters by category from the sidebar", async () => {
    renderPage();
    await screen.findByText("3 active / 4 total");
    openMenu(screen.getByRole("button", { name: /All Categories/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /persona/i }));
    expect(
      await screen.findByText("No memories in this category"),
    ).toBeInTheDocument();
    expect(screen.getByText("No memories match your filters")).toBeVisible();
  });

  it("filters the sidebar by text and tag", async () => {
    renderPage();
    await screen.findByText("3 active / 4 total");
    const search = screen.getByPlaceholderText("Search memories...");
    fireEvent.change(search, { target: { value: "MORNING" } });
    const sidebar = search.closest("[data-sidebar='sidebar']") as HTMLElement;
    expect(within(sidebar).getByText("Likes green tea")).toBeInTheDocument();
    expect(within(sidebar).queryByText("memory b")).toBeNull();
  });

  it("searches semantically after a pause, then clears", async () => {
    api.searchMemories.mockResolvedValue([{ memoryId: "b" }]);
    renderPage();
    await screen.findByText("3 active / 4 total");
    const search = screen.getByPlaceholderText(
      "Search memories semantically...",
    );
    fireEvent.change(search, { target: { value: "facts" } });
    fireEvent.change(search, { target: { value: "fact" } });
    expect(await screen.findByText("1 result found")).toBeInTheDocument();
    expect(api.searchMemories).toHaveBeenCalledTimes(1);
    expect(api.searchMemories.mock.calls[0][0]).toBe("fact");
    expect(within(main()).queryByText("Likes green tea")).toBeNull();

    fireEvent.click(search.parentElement!.querySelector("button")!);
    await waitFor(() =>
      expect(within(main()).getAllByText("Likes green tea").length).toBe(1),
    );
  });

  it("falls back to a text match when the semantic search fails", async () => {
    api.searchMemories.mockRejectedValue(new Error("no vectors"));
    renderPage();
    await screen.findByText("3 active / 4 total");
    fireEvent.change(
      screen.getByPlaceholderText("Search memories semantically..."),
      { target: { value: "TEA" } },
    );
    expect(await screen.findByText("1 result found")).toBeInTheDocument();
  });

  it("opens settings and account from the user menu, and signs out", async () => {
    renderPage();
    await screen.findByText("3 active / 4 total");
    const userMenu = () => screen.getByRole("button", { name: /ann@x.test/ });
    expect(screen.getByText("AL")).toBeInTheDocument();

    openMenu(userMenu());
    fireEvent.click(screen.getByRole("menuitem", { name: /Settings/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    openMenu(userMenu());
    fireEvent.click(screen.getByRole("menuitem", { name: /Account/ }));
    expect(screen.getByDisplayValue("ann@x.test")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    openMenu(userMenu());
    fireEvent.click(screen.getByRole("menuitem", { name: /Log ?out/i }));
    expect(logoutUser).toHaveBeenCalled();
  });
});

describe("MemoryEditor", () => {
  it("removes tags, changes category and importance, and cancels", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(
      <MemoryEditor
        isOpen
        memory={mem("a", { tags: ["x", "y"] })}
        onClose={onClose}
        onSave={onSave}
      />,
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(within(dialog).getByText("x")).getByRole("button"));
    const [category, importance] = within(dialog).getAllByRole("combobox");
    fireEvent.keyDown(category, { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: /Fact/ }));
    fireEvent.keyDown(importance, { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "Critical" }));
    fireEvent.click(screen.getByRole("button", { name: "Update Memory" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "fact",
        importance: "critical",
        tags: ["y"],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("refuses an empty memory and shows the saving state", () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <MemoryEditor isOpen onClose={() => {}} onSave={onSave} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add Memory" }));
    expect(onSave).not.toHaveBeenCalled();
    rerender(
      <MemoryEditor isOpen isLoading onClose={() => {}} onSave={onSave} />,
    );
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(<MemoryEditor isOpen onClose={onClose} onSave={() => {}} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
