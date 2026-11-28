import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cloudVpsLabel, cloudVpsList, type CloudVps, type CloudVpsMachine } from "@cloudroom/sdk/browser";
import { Button } from "@cloudroom/shared-ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@cloudroom/shared-ui/dialog";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Input } from "@cloudroom/shared-ui/input";
import { Switch } from "@cloudroom/shared-ui/switch";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { MachineLaunchCommand } from "@/components/dialogs/AddMachineDialog";
import { MachineStatusDot } from "@/components/machines/MachineStatusDot";
import { SETTINGS_CARD_CLASS, SETTINGS_CARD_ROW_CLASS } from "@/components/ui/settings-section";
import { OsTile, PlaceChip, osFromName, shortOsName } from "@/components/machines/OsTile";
import { useCloudroomAccount } from "@/hooks/queries/cloudroom-queries";
import { getMutationErrorMessage } from "@/lib/display/errors";
import { sdk } from "@/lib/net/sdk";

const KEY = ["cloudroom-vps"];
const GB = 1024 ** 3;
export function useCloudVps({ poll = false }: { poll?: boolean | number } = {}) {
  const account = useCloudroomAccount();
  return useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => sdk.cloudroom.vps(signal),
    enabled: Boolean(account.data?.account),
    retry: false,
    staleTime: 30_000,
    refetchInterval: poll === true ? 3_000 : poll,
  });
}

export function vpsSummary(vps: Pick<CloudVpsMachine, "health" | "busy">): string {
  if (!vps.health) return "Offline";
  if (vps.busy) return `Busy: ${vps.busy}`;
  return `CPU ${Math.round(vps.health.cpu * 100)}% · ${vps.health.running} ${vps.health.running === 1 ? "agent" : "agents"} running`;
}

/** Whether the account can connect another VPS: none yet, or a website that keeps several (it lists `vpses`). */
export function canConnectVps(status: CloudVps | undefined): boolean {
  return status !== undefined && (!status.connected || Array.isArray(status.vpses));
}

/** One row per VPS on the account (ADR 0319). */
export function VpsMachineRows() {
  const vps = useCloudVps();
  return cloudVpsList(vps.data).map((entry) => <VpsMachineRow key={entry.id || "vps"} vps={entry} />);
}

function VpsMachineRow({ vps }: { vps: CloudVpsMachine }) {
  const [open, setOpen] = useState(false);
  const { health, busy, fallback } = vps;
  const os = health?.os ?? null;
  const label = cloudVpsLabel(vps);
  const host = vps.hostname && vps.hostname !== label ? vps.hostname : null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(SETTINGS_CARD_ROW_CLASS, "w-full text-left transition-colors hover:bg-state-hover")}
      >
        <OsTile os={osFromName(os) ?? "linux"} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm text-foreground">{label}</span>
            <PlaceChip place="vps" />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-subtle-foreground/75">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MachineStatusDot connected={health !== null} />
              {health !== null && busy ? (
                <span className="inline-flex min-w-0 items-center gap-1 text-warning-text">
                  <Icon name="AlertTriangle" className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{busy[0]!.toUpperCase() + busy.slice(1)}{fallback ? " · new threads start in Cloud" : ""}</span>
                </span>
              ) : <span className="min-w-0 truncate">{health === null ? "Offline" : "Online"}</span>}
            </span>
            {host ? <span className="min-w-0 truncate">{host}</span> : null}
            {os ? <span className="truncate">{shortOsName(os)}</span> : null}
            {health ? <span className="shrink-0">{health.running} {health.running === 1 ? "agent" : "agents"} running</span> : null}
          </div>
        </div>
        <Icon name="ChevronRight" className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <Dialog open={open} onOpenChange={setOpen} modal={false}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{vps.useForCloud ? "Cloud threads start here first. When it's busy, they use Cloudroom Cloud." : "Pick it when you start a Cloud thread. When it's busy, threads use Cloudroom Cloud."}</DialogDescription>
          </DialogHeader>
          <VpsSettingsBody vps={vps} onDisconnected={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

const VPS_NAME_MAX_LENGTH = 64;

export function ConnectVpsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) void queryClient.invalidateQueries({ queryKey: KEY }); onOpenChange(next); }} modal={false}>
      {/* The "Add a machine" menu takes focus back as it closes. Losing focus must not close this dialog (#1116). */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" onFocusOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Connect your VPS</DialogTitle>
          <DialogDescription>Run Cloud threads on your own server. When it's busy, new threads use Cloudroom Cloud.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so each opening starts over with a new code. */}
        <ConnectVpsSteps onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ConnectVpsSteps({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const code = useMutation({
    mutationFn: () => sdk.cloudroom.vpsAction({ action: "code" }) as Promise<{ code: string; expiresAt: number; command: string }>,
  });
  const rename = useMutation({
    mutationFn: (input: { vps: string; name: string }) => sdk.cloudroom.vpsAction({ action: "rename", ...input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const vps = useCloudVps({ poll: code.isSuccess });
  const [name, setName] = useState("");
  // The VPSs already connected when the dialog opened, so the new one is the one that wasn't.
  const [known, setKnown] = useState<Set<string> | null>(null);
  if (known === null && vps.data !== undefined) setKnown(new Set(cloudVpsList(vps.data).map((entry) => entry.id)));
  const start = code.mutate;
  useEffect(() => start(), [start]);
  const fresh = code.isSuccess && known !== null ? cloudVpsList(vps.data).find((entry) => !known.has(entry.id) && entry.health !== null) ?? null : null;
  const wanted = name.trim();
  // The new VPS takes the name typed here once it connects. Websites with one VPS have no ids and keep its hostname.
  useEffect(() => {
    if (!fresh?.id || !wanted || rename.isPending || rename.isSuccess || rename.isError) return;
    rename.mutate({ vps: fresh.id, name: wanted });
  }, [fresh?.id, wanted, rename]);
  const ready = fresh !== null;
  const shownName = rename.isSuccess && wanted ? wanted : fresh ? cloudVpsLabel(fresh) : "Your VPS";
  return (
    <ol className="flex flex-col gap-4">
      <Step n={1} title="Name it" detail="So you can tell your servers apart. Leave it empty to use its hostname.">
        <Input
          aria-label="VPS name"
          placeholder="e.g. Hetzner Berlin"
          value={name}
          maxLength={VPS_NAME_MAX_LENGTH}
          autoCorrect="off"
          spellCheck={false}
          disabled={rename.isPending || rename.isSuccess}
          onChange={(event) => setName(event.target.value)}
        />
      </Step>
      <Step n={2} title="Open your VPS terminal" detail="Hostinger: hPanel → VPS → Browser terminal. Anywhere else: ssh root@your-server" />
      <Step n={3} title="Paste this command">
        {code.isError ? (
          <p role="alert" className="text-sm text-destructive-text">{getMutationErrorMessage({ error: code.error, fallbackMessage: "Couldn't make a code." })}</p>
        ) : code.isSuccess ? (
          <MachineLaunchCommand key={code.data.command} command={code.data.command} expiresAt={code.data.expiresAt} onRegenerate={() => start()} />
        ) : (
          <p role="status" className="text-sm text-muted-foreground">Making a one-time code…</p>
        )}
      </Step>
      <Step n={4} title="Cloudroom sets up the rest" detail="Ubuntu or Debian. Installs Docker and Cloudroom. No domain, open ports, or tokens.">
        <div className="flex items-center gap-2.5 rounded-md bg-muted/40 px-3 py-2.5">
          {ready ? <MachineStatusDot connected /> : <Icon name="Spinner" className="size-4 shrink-0 animate-spin text-muted-foreground" />}
          <span role="status" className="min-w-0 flex-1 truncate text-sm text-foreground">
            {ready ? `${shownName} is connected` : "Waiting for your VPS…"}
          </span>
          {ready ? <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onDone}>Done</Button> : null}
        </div>
        {rename.isError ? <p role="alert" className="text-xs text-destructive-text">{getMutationErrorMessage({ error: rename.error, fallbackMessage: "Couldn't name it. Rename it in Settings." })}</p> : null}
      </Step>
    </ol>
  );
}

export function Step({
  n,
  title,
  detail,
  children,
}: {
  n: number;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-px grid size-5.5 shrink-0 place-items-center rounded-full bg-foreground/10 text-xs font-semibold text-foreground">{n}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <p className="text-sm text-foreground">{title}</p>
          {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
        </div>
        {children}
      </div>
    </li>
  );
}
function VpsSettingsBody({ vps, onDisconnected }: { vps: CloudVpsMachine; onDisconnected: () => void }) {
  const queryClient = useQueryClient();
  // Older websites keep one VPS and take no id.
  const target = vps.id ? { vps: vps.id } : {};
  const change = useMutation({
    mutationFn: (input: { action: "settings"; useForCloud?: boolean; fallback?: boolean } | { action: "disconnect" }) => sdk.cloudroom.vpsAction({ ...input, ...target }),
    onSuccess: async (_, input) => {
      await queryClient.invalidateQueries({ queryKey: KEY });
      if (input.action === "disconnect") onDisconnected();
    },
  });
  const { useForCloud, fallback, health } = vps;
  return (
    <div className="flex flex-col gap-3">
      <div className={SETTINGS_CARD_CLASS}>
        {vps.id ? <NameRow vps={vps} /> : null}
        <ToggleRow label="Start new Cloud threads here" description="New threads pick this VPS by default. Cloud stays one click away." checked={useForCloud} disabled={change.isPending} onChange={(on) => change.mutate({ action: "settings", useForCloud: on })} />
        <ToggleRow label="Use Cloud when it's busy" description="If CPU is over 95%, or memory or disk is over 90%, new threads start in Cloudroom Cloud and use Cloud Credits." checked={fallback} disabled={change.isPending} onChange={(on) => change.mutate({ action: "settings", fallback: on })} />
        <div className={SETTINGS_CARD_ROW_CLASS}>
          {health ? (
            <div className="grid w-full grid-cols-3 gap-5 py-1">
              <Meter label="CPU" value={`${Math.round(health.cpu * 100)}%`} used={health.cpu} />
              <Meter label="Memory" value={`${(health.memory.used / GB).toFixed(1)} of ${Math.round(health.memory.total / GB)} GB`} used={health.memory.used / health.memory.total} />
              <Meter label="Disk" value={`${Math.round(health.disk.used / GB)} of ${Math.round(health.disk.total / GB)} GB`} used={health.disk.used / health.disk.total} />
            </div>
          ) : (
            <p className="text-xs text-warning-text">This VPS is offline. New threads start in Cloud until it's back.</p>
          )}
        </div>
        <div className={SETTINGS_CARD_ROW_CLASS}>
          <div className="min-w-0 flex-1">
            <p className="text-foreground">Disconnect</p>
            <p className="text-xs text-subtle-foreground/75">Its threads stop waking. To remove Cloudroom from the VPS, run the install command with `uninstall`.</p>
          </div>
          <Button variant="outline" size="sm" disabled={change.isPending} onClick={() => change.mutate({ action: "disconnect" })}>Disconnect</Button>
        </div>
      </div>
      {change.isError ? <p role="alert" className="text-sm text-destructive-text">{getMutationErrorMessage({ error: change.error, fallbackMessage: "Couldn't save." })}</p> : null}
    </div>
  );
}

/** The VPS's own name, which tells it apart from the account's other VPSs. Empty goes back to its hostname. */
function NameRow({ vps }: { vps: CloudVpsMachine }) {
  const queryClient = useQueryClient();
  const saved = vps.name ?? "";
  const [name, setName] = useState(saved);
  const rename = useMutation({
    mutationFn: (next: string) => sdk.cloudroom.vpsAction({ action: "rename", vps: vps.id, name: next }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const trimmed = name.trim();
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trimmed && trimmed !== saved) rename.mutate(trimmed);
  };
  return (
    <form className={cn(SETTINGS_CARD_ROW_CLASS, "flex-wrap")} onSubmit={save}>
      <div className="min-w-0 flex-1">
        <p className="text-foreground">Name</p>
        <p className="text-xs text-subtle-foreground/75">{vps.hostname ? `Hostname: ${vps.hostname}` : "Shown in pickers and in Settings."}</p>
      </div>
      <Input
        aria-label="VPS name"
        className="h-8 w-44"
        value={name}
        placeholder={vps.hostname?.split(".")[0] ?? "VPS"}
        maxLength={VPS_NAME_MAX_LENGTH}
        autoCorrect="off"
        spellCheck={false}
        disabled={rename.isPending}
        onChange={(event) => setName(event.target.value)}
      />
      <Button type="submit" variant="outline" size="sm" disabled={rename.isPending || !trimmed || trimmed === saved}>Save</Button>
      {rename.isError ? <p role="alert" className="w-full text-xs text-destructive-text">{getMutationErrorMessage({ error: rename.error, fallbackMessage: "Couldn't rename it." })}</p> : null}
    </form>
  );
}

function ToggleRow({ label, description, checked, disabled, onChange }: { label: string; description: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={SETTINGS_CARD_ROW_CLASS}>
      <div className="min-w-0 flex-1">
        <p className="text-foreground">{label}</p>
        <p className="text-xs text-subtle-foreground/75">{description}</p>
      </div>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

function Meter({ label, value, used }: { label: string; value: string; used: number }) {
  return (
    <div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span className="text-foreground">{value}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", used > 0.9 ? "bg-warning" : "bg-primary")} style={{ width: `${Math.min(100, Math.round(used * 100))}%` }} />
      </div>
    </div>
  );
}
