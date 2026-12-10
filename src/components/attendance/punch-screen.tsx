"use client";

/**
 * Making a punch (SPEC.md §15.2, §15.3). The camera and the location start as the page opens,
 * because the entrance code is only good for a minute; one tap then takes the photo, asks the
 * phone to recognise its owner, and sends everything. Both stop when the punch is made.
 */
import { startAuthentication } from "@simplewebauthn/browser";
import { Camera, CheckCircle2, MapPin } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { clock } from "@/lib/attendance-view";
import { PUNCH_LABEL, type PunchType } from "@/lib/domain/attendance";
import type { PunchView, TodayView } from "@/server/attendance/punch";
import { call, passkeyProblem } from "./api";

type Place = { field: true } | { field: false; officeId: string; code: string };
type AuthOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];
interface Reading {
  latitude: number;
  longitude: number;
  accuracyM: number;
  at: number;
}

/** Longest side of the photo; enough to recognise a face, 20 to 80 KB. */
const PHOTO_PX = 480;
/** A better reading replaces a worse one, but an old one is replaced by anything. */
const READING_AGE_MS = 20_000;

function snap(video: HTMLVideoElement | null): string | null {
  if (!video?.videoWidth) return null;
  const scale = Math.min(1, PHOTO_PX / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

export function PunchScreen({
  next: initialNext,
  place,
  timezone,
}: {
  next: PunchType[];
  place: Place;
  timezone: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const best = useRef<Reading | null>(null);
  const [camera, setCamera] = useState<"starting" | "ready" | "blocked">("starting");
  const [location, setLocation] = useState<"starting" | "blocked" | number>("starting");
  const [attempt, setAttempt] = useState(0);
  const [next, setNext] = useState(initialNext);
  const [busy, setBusy] = useState<PunchType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [done, setDone] = useState<PunchView | null>(null);
  const finished = done !== null;

  useEffect(() => {
    if (finished) return;
    let stream: MediaStream | null = null;
    let cancelled = false;
    const el = video.current;
    void (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 } },
          audio: false,
        });
        if (cancelled || !el) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        el.srcObject = s;
        await el.play();
        if (!cancelled) setCamera("ready");
      } catch {
        if (!cancelled) setCamera("blocked");
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
      if (el) el.srcObject = null;
    };
  }, [attempt, finished]);

  useEffect(() => {
    if (finished || !("geolocation" in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const old = best.current;
        if (old && p.coords.accuracy > old.accuracyM && Date.now() - old.at < READING_AGE_MS)
          return;
        best.current = {
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracyM: p.coords.accuracy,
          at: Date.now(),
        };
        setLocation(Math.round(p.coords.accuracy));
      },
      () => {
        if (!best.current) setLocation("blocked");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [attempt, finished]);

  const send = useCallback(
    async (type: PunchType): Promise<{ error: string; code?: string } | PunchView> => {
      const photo = snap(video.current);
      if (!photo) return { error: "The camera isn’t ready yet. Try again in a moment." };
      const at = best.current;
      if (!at) return { error: "Your location isn’t ready yet. Try again in a moment." };
      const begun = await call<{ options: AuthOptions }>("", {}, "PUT");
      if (!begun.ok) return begun;
      let assertion;
      try {
        assertion = await startAuthentication({ optionsJSON: begun.options });
      } catch (e) {
        return { error: passkeyProblem(e) };
      }
      const r = await call<{ punch: PunchView }>("", {
        type,
        ...(place.field ? { field: true } : { officeId: place.officeId, code: place.code }),
        latitude: at.latitude,
        longitude: at.longitude,
        accuracyM: at.accuracyM,
        assertion,
        photo,
      });
      return r.ok ? r.punch : r;
    },
    [place],
  );

  async function go(type: PunchType) {
    setBusy(type);
    setError(null);
    const r = await send(type);
    if ("id" in r) {
      setDone(r);
    } else {
      setError(r.error);
      if (r.code === "CODE") setExpired(true);
      // Something changed under this page (another tab, a day closed overnight): ask again.
      if (r.code === "CONFLICT") {
        const t = await call<TodayView>("", undefined, "GET");
        if (t.ok) setNext(t.next);
      }
    }
    setBusy(null);
  }

  if (done)
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-12 text-center" role="status">
        <CheckCircle2 className="text-success mx-auto size-12" aria-hidden />
        <h1 className="text-2xl font-semibold">{PUNCH_LABEL[done.type]} recorded</h1>
        <p className="tabular text-2xl">{clock(done.at, timezone)}</p>
        {done.flags.length > 0 && (
          <p className="text-fg-muted text-base">
            It counts. Your manager may take a look at it, because your phone’s location or the time
            was unusual.
          </p>
        )}
        <Link
          href="/attendance"
          className={`${buttonVariants({ variant: "secondary" })} h-11 w-full text-base`}
        >
          See my attendance
        </Link>
      </div>
    );

  const blocked = camera === "blocked" || location === "blocked";
  const ready = camera === "ready" && typeof location === "number";
  return (
    <div className="mx-auto max-w-md space-y-4 px-4 py-5">
      <h1 className="text-xl font-semibold">
        {place.field ? "Field work punch" : "At the office"}
      </h1>
      <div className="bg-bg-muted relative aspect-[4/3] overflow-hidden rounded-lg">
        <video
          ref={video}
          playsInline
          muted
          aria-label="Your front camera"
          className="size-full -scale-x-100 object-cover"
        />
      </div>
      <ul className="grid gap-1.5 text-base" aria-live="polite">
        <li className="flex items-center gap-2">
          <Camera className="text-fg-subtle size-4 shrink-0" aria-hidden />
          {camera === "ready"
            ? "Camera ready. Your photo is taken when you tap."
            : camera === "blocked"
              ? "Allow the camera for this site in your browser."
              : "Starting the camera…"}
        </li>
        <li className="flex items-center gap-2">
          <MapPin className="text-fg-subtle size-4 shrink-0" aria-hidden />
          {location === "starting"
            ? "Finding your location…"
            : location === "blocked"
              ? "Turn on location, and allow it for this site."
              : `Location ready, accurate to ${location} m`}
        </li>
      </ul>
      {error && (
        <p
          role="alert"
          className="border-danger/30 bg-danger-subtle text-danger rounded-md border px-3 py-2 text-base"
        >
          {error}
        </p>
      )}
      {blocked ? (
        <Button
          className="h-12 w-full text-base"
          onClick={() => {
            setCamera("starting");
            setLocation(best.current ? Math.round(best.current.accuracyM) : "starting");
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      ) : expired ? (
        <p className="text-fg-muted text-base">
          Open your phone’s camera and scan the entrance screen again. The code changes every 30
          seconds.
        </p>
      ) : (
        <div className="grid gap-2">
          {next.map((t) => (
            <Button
              key={t}
              variant={next.length > 1 && t === "CLOCK_OUT" ? "secondary" : "primary"}
              className="h-12 w-full text-base"
              disabled={!ready || busy !== null}
              onClick={() => void go(t)}
            >
              {busy === t ? "Checking it’s you…" : PUNCH_LABEL[t]}
            </Button>
          ))}
          {next.length === 0 && (
            <p className="text-fg-muted text-base">
              Today’s attendance is closed. If something is wrong, ask for a correction.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
