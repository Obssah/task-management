"use client";

/**
 * The entrance screen (SPEC.md §15.2): the office, the time and a QR code that changes every 30
 * seconds. It runs unattended for months, so it recovers on its own from a lost connection and
 * never shows a code that has stopped working.
 */
import { toDataURL } from "qrcode";
import { useEffect, useState } from "react";
import { clock } from "@/lib/attendance-view";

interface Code {
  office: string;
  timezone: string;
  qr: string;
  /** On this device's clock, which may be wrong: worked out from the server's. */
  expiresAt: number;
  /** Server time minus this device's time. */
  skew: number;
}

const RETRY_MS = 5_000;
/** A revoked screen asks rarely, in case attendance was only switched off for a while. */
const UNPAIRED_RETRY_MS = 60_000;

export function EntranceScreen({ token }: { token: string }) {
  const [code, setCode] = useState<Code | null>(null);
  const [problem, setProblem] = useState<"offline" | "unpaired" | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    const load = async () => {
      let wait = RETRY_MS;
      try {
        const res = await fetch("/api/attendance/display", {
          headers: { authorization: `Bearer ${token}` },
          cache: "no-store",
          credentials: "omit",
        });
        if (res.status === 404) {
          if (stopped) return;
          setCode(null);
          setProblem("unpaired");
          wait = UNPAIRED_RETRY_MS;
        } else if (res.ok) {
          const c = (await res.json()) as {
            office: string;
            timezone: string;
            url: string;
            expiresAt: string;
            serverNow: string;
          };
          const left = Date.parse(c.expiresAt) - Date.parse(c.serverNow);
          const qr = await toDataURL(c.url, { margin: 2, width: 900, errorCorrectionLevel: "M" });
          if (stopped) return;
          setCode({
            office: c.office,
            timezone: c.timezone,
            qr,
            expiresAt: Date.now() + left,
            skew: Date.parse(c.serverNow) - Date.now(),
          });
          setNow(Date.now());
          setProblem(null);
          wait = left + 250;
        } else throw new Error(String(res.status));
      } catch {
        if (stopped) return;
        setProblem("offline");
      }
      timer = window.setTimeout(() => void load(), wait);
    };
    void load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [token]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  // Keep the screen lit where the browser allows it; asked again when the page is shown again.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const keep = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      lock = await navigator.wakeLock.request("screen").catch(() => null);
    };
    void keep();
    document.addEventListener("visibilitychange", keep);
    return () => {
      document.removeEventListener("visibilitychange", keep);
      void lock?.release();
    };
  }, []);

  if (problem === "unpaired")
    return (
      <Centered>
        <h1 className="text-2xl font-semibold">This screen isn’t paired</h1>
        <p className="text-fg-muted max-w-md text-lg">
          An Admin can pair it again under Admin settings, Attendance.
        </p>
      </Centered>
    );
  // The server also accepts the code before this one, so a short delay never costs anyone.
  const live = code && now < code.expiresAt + 25_000;
  if (!live)
    return (
      <Centered>
        <h1 className="text-2xl font-semibold">
          {problem === "offline" || code ? "Reconnecting…" : "Starting…"}
        </h1>
        {(problem === "offline" || code) && (
          <p className="text-fg-muted max-w-md text-lg">
            The screen has lost its connection. The code comes back on its own.
          </p>
        )}
      </Centered>
    );
  return (
    <Centered>
      <div className="flex w-full max-w-[min(70vh,90vw)] items-baseline justify-between gap-4">
        <h1 className="truncate text-[clamp(1.25rem,3vh,2.5rem)] leading-tight font-semibold">
          {code.office}
        </h1>
        <p className="tabular text-[clamp(1.25rem,3vh,2.5rem)] leading-tight">
          {clock(new Date(now + code.skew), code.timezone)}
        </p>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated on the client */}
      <img
        src={code.qr}
        alt="Entrance code. Scan it with your phone’s camera."
        className="aspect-square w-full max-w-[min(70vh,90vw)] rounded-lg bg-white"
      />
      <p className="text-[clamp(1rem,2.6vh,2rem)] leading-snug">
        Scan with your phone’s camera to clock in, take lunch or clock out
      </p>
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="bg-bg text-fg flex min-h-dvh flex-col items-center justify-center gap-[2.5vh] p-[3vh] text-center">
      {children}
    </main>
  );
}
