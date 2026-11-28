// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sdk } from "@/lib/net/sdk";
import { ConnectVpsDialog, VpsMachineRows } from "./VpsSettings";

vi.mock("@/lib/net/sdk", () => ({
  sdk: {
    cloudroom: {
      status: vi.fn(async () => ({ account: { email: "user@example.com" } })),
      vps: vi.fn(),
      vpsAction: vi.fn(),
    },
  },
}));

const health = { cpu: 0.1, memory: { used: 1, total: 4 }, disk: { used: 1, total: 40 }, running: 0, os: "Ubuntu 24.04" };
const machine = (id: string, name: string | null, hostname: string) =>
  ({ id, name, hostname, useForCloud: false, fallback: true, busy: null, critical: null, health });
const status = (...vpses: ReturnType<typeof machine>[]) =>
  vpses.length ? { connected: true, ...vpses[0]!, vpses } : { connected: false, name: null, useForCloud: false, fallback: false, busy: null, health: null, vpses: [] };
const code = { code: "ABCD-EFGH", expiresAt: Date.now() + 900_000, command: "curl -fsSL https://www.cloudroom.dev/vps | sudo sh -s ABCD-EFGH" };

function wrap(children: ReactNode) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
}

describe("VPS settings", () => {
  beforeEach(() => {
    vi.mocked(sdk.cloudroom.vpsAction).mockImplementation(async (input) => (input.action === "code" ? code : { ok: true }));
  });
  afterEach(() => {
    cleanup();
    vi.mocked(sdk.cloudroom.vps).mockReset();
    vi.mocked(sdk.cloudroom.vpsAction).mockReset();
  });

  // The "Add a machine" menu takes focus back as it closes, right after this dialog opens (#1116).
  it("stays open when focus moves outside it", async () => {
    vi.mocked(sdk.cloudroom.vps).mockResolvedValue(status() as never);
    const onOpenChange = vi.fn();
    render(wrap(<><button type="button">Add a machine</button><ConnectVpsDialog open onOpenChange={onOpenChange} /></>));
    await screen.findByText(/sudo sh -s ABCD-EFGH/);
    screen.getByRole("button", { name: "Add a machine" }).focus();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("Connect your VPS")).toBeDefined();
  });

  it("gives a second VPS the name typed while it connects, and leaves the first one alone", async () => {
    const first = machine("v1", "Berlin", "srv1.example.cloud");
    vi.mocked(sdk.cloudroom.vps).mockResolvedValue(status(first) as never);
    render(wrap(<ConnectVpsDialog open onOpenChange={() => {}} />));
    await screen.findByText(/sudo sh -s ABCD-EFGH/);
    fireEvent.change(screen.getByRole("textbox", { name: "VPS name" }), { target: { value: "  Frankfurt  " } });
    expect(screen.getByText("Waiting for your VPS…")).toBeDefined();

    vi.mocked(sdk.cloudroom.vps).mockResolvedValue(status(first, machine("v2", null, "srv2.example.cloud")) as never);
    await waitFor(() => expect(sdk.cloudroom.vpsAction).toHaveBeenCalledWith({ action: "rename", vps: "v2", name: "Frankfurt" }), { timeout: 5_000 });
    expect(await screen.findByText("Frankfurt is connected")).toBeDefined();
    expect(vi.mocked(sdk.cloudroom.vpsAction).mock.calls.filter(([input]) => input.action === "rename")).toHaveLength(1);
  });

  it("lists each VPS by its name, with its hostname beside it", async () => {
    vi.mocked(sdk.cloudroom.vps).mockResolvedValue(status(machine("v1", "Berlin", "srv1.example.cloud"), machine("v2", null, "srv2.example.cloud")) as never);
    render(wrap(<VpsMachineRows />));
    expect(await screen.findByText("Berlin")).toBeDefined();
    expect(screen.getByText("srv1.example.cloud")).toBeDefined();
    expect(screen.getByText("srv2")).toBeDefined();
  });

  it("renames a VPS from its settings", async () => {
    vi.mocked(sdk.cloudroom.vps).mockResolvedValue(status(machine("v1", "Berlin", "srv1.example.cloud"), machine("v2", null, "srv2.example.cloud")) as never);
    render(wrap(<VpsMachineRows />));
    fireEvent.click(await screen.findByRole("button", { name: /srv2/ }));
    fireEvent.change(await screen.findByRole("textbox", { name: "VPS name" }), { target: { value: "Spare" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sdk.cloudroom.vpsAction).toHaveBeenCalledWith({ action: "rename", vps: "v2", name: "Spare" }));
  });

  it("still shows one VPS from a website that keeps one per account, with no name field", async () => {
    vi.mocked(sdk.cloudroom.vps).mockResolvedValue({ connected: true, name: "srv1.example.cloud", useForCloud: true, fallback: true, busy: null, health } as never);
    render(wrap(<VpsMachineRows />));
    fireEvent.click(await screen.findByRole("button", { name: /srv1/ }));
    await screen.findByText("Start new Cloud threads here");
    expect(screen.queryByRole("textbox", { name: "VPS name" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(sdk.cloudroom.vpsAction).toHaveBeenCalledWith({ action: "disconnect" }));
  });
});
