// Barcode scanning. Uses the browser's built-in BarcodeDetector where it exists
// (Chrome on Android) and otherwise a bundled WebAssembly decoder (ZXing),
// which is what iPhone/Safari needs.

import { validGtin, upcEtoA } from "./nutrients.js";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];
let detectorPromise;

async function getDetector() {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    if ("BarcodeDetector" in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        if (FORMATS.some((f) => supported.includes(f))) {
          return new window.BarcodeDetector({ formats: FORMATS.filter((f) => supported.includes(f)) });
        }
      } catch {
        /* fall through to the bundled decoder */
      }
    }
    const { BarcodeDetector } = await import("../vendor/barcode.js");
    return new BarcodeDetector({ formats: FORMATS });
  })();
  detectorPromise.catch(() => (detectorPromise = null));
  return detectorPromise;
}

// Accept only codes whose check digit is valid, which filters out misreads.
function pickCode(barcodes) {
  for (const b of barcodes || []) {
    const raw = String(b.rawValue || "").trim();
    if (!/^\d{8,14}$/.test(raw)) continue;
    if (raw.length === 8 && b.format === "upc_e") {
      const a = upcEtoA(raw);
      if (a && validGtin(a)) return raw;
      continue;
    }
    if (validGtin(raw)) return raw;
  }
  return null;
}

export function cameraSupported() {
  return !!navigator.mediaDevices?.getUserMedia;
}

/**
 * Starts the rear camera in `video` and calls onCode(code) once a valid
 * barcode is read. Returns a controller with stop() and torch support.
 */
export async function startScanner(video, onCode) {
  const detector = await getDetector();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  video.muted = true;
  await video.play();

  const track = stream.getVideoTracks()[0];
  let stopped = false;
  let busy = false;
  let timer;

  const tick = async () => {
    if (stopped) return;
    if (!busy && video.readyState >= 2) {
      busy = true;
      try {
        const code = pickCode(await detector.detect(video));
        if (code && !stopped) {
          navigator.vibrate?.(60);
          ctrl.stop();
          onCode(code);
          return;
        }
      } catch {
        /* a frame failed to decode; keep going */
      } finally {
        busy = false;
      }
    }
    timer = setTimeout(tick, 120);
  };
  timer = setTimeout(tick, 250);

  const caps = track.getCapabilities?.() || {};
  let torchOn = false;
  const ctrl = {
    torchAvailable: !!caps.torch,
    async toggleTorch() {
      torchOn = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(() => (torchOn = false));
      return torchOn;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
  return ctrl;
}

// Decode a still photo (fallback when live camera access isn't available).
export async function decodeImageFile(file) {
  const detector = await getDetector();
  const bitmap = await createImageBitmap(file);
  try {
    return pickCode(await detector.detect(bitmap));
  } finally {
    bitmap.close?.();
  }
}
