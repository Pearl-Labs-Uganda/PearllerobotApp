import React, { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Loader2, Smartphone, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useApi } from "@/contexts/ApiContext";
import type { ControlState } from "@/hooks/useWebControl";
import { JOINTS } from "@/lib/controlMethods";

interface RemoteStatus {
  running: boolean;
  url: string | null;
  success?: boolean;
  message?: string;
}

/** Pair a phone on the same Wi-Fi: it opens a small remote page that drives the follower. */
const PhonePanel: React.FC<{ state: ControlState | null }> = ({ state }) => {
  const { baseUrl, fetchWithHeaders } = useApi();
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const call = useCallback(
    async (path: string, method = "GET") => {
      const res = await fetchWithHeaders(`${baseUrl}${path}`, { method });
      return (await res.json()) as RemoteStatus;
    },
    [baseUrl, fetchWithHeaders]
  );

  useEffect(() => {
    call("/remote/status")
      .then(setStatus)
      .catch(() => setStatus({ running: false, url: null }));
  }, [call]);

  useEffect(() => {
    if (!status?.url) {
      setQr(null);
      return;
    }
    QRCode.toDataURL(status.url, { margin: 1, width: 360, color: { dark: "#002D5B", light: "#FFFFFF" } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [status?.url]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await call("/remote/start", "POST");
      if (s.success === false) setError(s.message ?? "Couldn't start pairing.");
      setStatus(s);
    } catch {
      setError("Launch Lab didn't answer. Is it still running?");
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      setStatus(await call("/remote/stop", "POST"));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!status?.url) return;
    await navigator.clipboard?.writeText(status.url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!status?.running) {
    return (
      <div className="space-y-3 px-1">
        <div className="flex gap-3 rounded-2xl bg-white/5 p-4">
          <Wifi className="mt-0.5 h-5 w-5 shrink-0 text-sky-300" />
          <p className="text-sm text-gray-300">
            Put the phone on the same Wi-Fi as this computer. Pairing opens a small remote page that only works with the
            code you scan, and ends when you end it here.
          </p>
        </div>
        <Button onClick={start} disabled={busy} className="h-11 w-full rounded-full bg-orange-500 font-semibold text-[#002D5B] hover:bg-orange-400">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Smartphone className="mr-2 h-4 w-4" />}
          Show pairing code
        </Button>
        {error && <p className="rounded-2xl bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3 px-1">
      <div className="mx-auto w-fit rounded-3xl bg-white p-3 shadow-lg">
        {qr ? (
          <img src={qr} alt="Pairing code. Scan it with the phone's camera." className="h-48 w-48" />
        ) : (
          <div className="grid h-48 w-48 place-items-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#002D5B]" />
          </div>
        )}
      </div>
      <p className="text-center text-sm text-gray-300">Scan with the phone's camera, then hold the buttons to move.</p>
      <button
        type="button"
        onClick={copy}
        className="flex w-full items-center gap-2 rounded-2xl bg-white/5 px-3 py-2 text-left text-xs text-gray-400 hover:bg-white/10"
      >
        <span className="min-w-0 flex-1 truncate font-mono">{status.url}</span>
        {copied ? <Check className="h-3.5 w-3.5 text-orange-400" /> : <Copy className="h-3.5 w-3.5" />}
        <span className="sr-only">Copy the link</span>
      </button>
      <p className="text-xs text-gray-500">
        If the phone can't open it, Windows may have asked whether Python can use private networks. Allow it, then scan
        again.
      </p>
      {state && (
        <div className="grid grid-cols-3 gap-1.5">
          {JOINTS.map(({ key, label }) => (
            <div key={key} className="rounded-xl bg-white/5 px-2 py-1.5">
              <p className="truncate text-[11px] text-gray-500">{label}</p>
              <p className="text-sm tabular-nums text-white">
                {Math.round(state.command[key])}
                {key === "gripper" ? "%" : "°"}
              </p>
            </div>
          ))}
        </div>
      )}
      <Button onClick={stop} disabled={busy} variant="outline" className="h-10 w-full rounded-full">
        End pairing
      </Button>
    </div>
  );
};

export default PhonePanel;
