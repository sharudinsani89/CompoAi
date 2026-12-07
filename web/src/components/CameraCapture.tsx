import { useEffect, useRef, useState } from "react";

// Chrome on Android can take full-resolution stills from the camera; other browsers use a video frame.
type ImageCaptureLike = { takePhoto(): Promise<Blob> };
declare const ImageCapture: { new (track: MediaStreamTrack): ImageCaptureLike } | undefined;

export const cameraSupported = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/**
 * Full-screen camera that keeps taking pages until the teacher taps Done.
 * Each photo is handed to onPhoto straight away, so nothing is lost if the camera is closed.
 * Calls onUnavailable if the camera can't be opened (no permission, no camera, insecure page).
 */
export function CameraCapture({
  label,
  onPhoto,
  onClose,
  onUnavailable,
}: {
  label: string;
  onPhoto: (file: File) => void;
  onClose: () => void;
  onUnavailable: (reason: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(0);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [flash, setFlash] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 4096 } },
      })
      .then(async (s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => {});
        }
        setReady(true);
      })
      .catch((e: Error) => {
        if (!cancelled) onUnavailable(e.name === "NotAllowedError" ? "Camera permission was not given." : "The camera couldn't be opened.");
      });
    // Lock page scrolling behind the camera.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      document.body.style.overflow = overflow;
    };
  }, []);

  const thumbsRef = useRef<string[]>([]);
  thumbsRef.current = thumbs;
  useEffect(() => () => thumbsRef.current.forEach((t) => URL.revokeObjectURL(t)), []);

  async function snap() {
    const v = video.current;
    const track = stream.current?.getVideoTracks()[0];
    if (!v || !track || busy) return;
    setBusy(true);
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    navigator.vibrate?.(30);
    try {
      let blob: Blob | null = null;
      if (typeof ImageCapture !== "undefined") {
        blob = await new ImageCapture(track).takePhoto().catch(() => null);
      }
      if (!blob) {
        const canvas = document.createElement("canvas");
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        canvas.getContext("2d")!.drawImage(v, 0, 0);
        blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92));
      }
      if (blob) {
        const n = count + 1;
        onPhoto(new File([blob], `${label}-${n}.jpg`, { type: blob.type || "image/jpeg" }));
        setCount(n);
        setThumbs((t) => {
          t.slice(0, -3).forEach((old) => URL.revokeObjectURL(old)); // only the last 4 are shown
          return [...t.slice(-3), URL.createObjectURL(blob)];
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={`Camera: ${label}`}>
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-sm text-white/80">
          {count === 0 ? `Photograph each ${label} page` : `${count} page${count === 1 ? "" : "s"} taken`}
        </span>
        <button onClick={onClose} className="min-h-11 rounded-full bg-white px-5 font-semibold text-black">
          {count ? "Done" : "Cancel"}
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <video ref={video} playsInline muted autoPlay className="h-full w-full object-contain" />
        {!ready && <p className="absolute inset-0 flex items-center justify-center text-white/70">Opening camera…</p>}
        {flash && <div className="absolute inset-0 bg-white/70" />}
      </div>
      <div className="flex items-center justify-between px-6 py-5">
        <div className="flex w-24 gap-1">
          {thumbs.map((t, i) => (
            <img key={t} src={t} alt={`Page ${count - thumbs.length + i + 1}`} className="h-12 w-9 rounded object-cover ring-1 ring-white/40" />
          ))}
        </div>
        <button
          onClick={snap}
          disabled={!ready || busy}
          aria-label="Take photo"
          className="h-20 w-20 rounded-full border-4 border-white bg-white/90 active:scale-95 disabled:opacity-50"
        />
        <div className="w-24 text-right text-sm text-white/70">{count ? `${count}` : ""}</div>
      </div>
    </div>
  );
}
