import { useCallback, useEffect, useRef, useState } from 'react';
import { DevConsole, type DevLogEntry, type DevLogLevel } from '../components/DevConsole';
import { RqrStats } from '../components/RqrStats';
import { rqrRedundancyLabel } from '../encoders/rqr/describe';
import { RqrScanClient } from '../encoders/rqr/scanClient';
import { asWebLink, emptyTracker, trackRead, type LockTracker } from '../encoders/rqr/scanLock';
import { inspectRqrFrame, type RqrDecodeResult } from '../encoders/rqr/v1.decoder';
import { cropViewfinder } from '../encoders/rqr/viewfinder';

/** Pause between frames once the worker answers; decoding itself sets the real pace. */
const FRAME_GAP_MS = 40;
/** Re-check interval while the tab is hidden or the camera has no frame yet. */
const IDLE_MS = 300;
/** Largest frame sent to the decoder; smaller camera frames are used at their own size. */
const MAX_FRAME_SIZE = 1024;
const SCAN_INSETS = [0, 0.05, 0.1, 0.16, 0.22, 0.28];
const MAX_LOGS = 150;
const MISS_LOG_EVERY = 8;

type Phase = 'idle' | 'starting' | 'scanning' | 'locked' | 'error';

// Torch and focus are real camera controls but not yet in TypeScript's DOM typings.
type ExtendedCapabilities = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };
type ExtendedConstraintSet = MediaTrackConstraintSet & { torch?: boolean; focusMode?: string };

function cameraErrorMessage(error: unknown): string {
  if (!window.isSecureContext) {
    return 'Camera needs HTTPS (or localhost).';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'This browser does not support camera access.';
  }
  if (!(error instanceof DOMException) && !(error instanceof Error)) {
    return 'Could not open the camera.';
  }
  const name = 'name' in error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission denied. Allow camera access and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'No usable camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera is already in use by another app.';
  }
  return error instanceof Error ? error.message : 'Could not open the camera.';
}

function formatNow(): string {
  return new Date().toLocaleTimeString();
}

function rgbLog(color: { r: number; g: number; b: number }): string {
  return `${Math.round(color.r)}/${Math.round(color.g)}/${Math.round(color.b)}`;
}

async function fileToImageData(file: File, maxSide = 1024): Promise<ImageData> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load still image.'));
      img.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const width = Math.max(21, Math.round(image.width * scale));
    const height = Math.max(21, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context not supported');
    ctx.drawImage(image, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export default function QrLiveScanner() {
  const videoRef = useRef<HTMLVideoElement>(null);
  /** The visible square. Frames are cropped to it, so codes outside the guides still scan. */
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const clientRef = useRef<RqrScanClient | null>(null);
  const timerRef = useRef<number | null>(null);
  /**
   * Bumped by every start/stop. Async work (getUserMedia, play, decodes) checks it when it
   * resumes and quietly gives up if a newer start/stop happened meanwhile. This is what
   * makes double starts (React StrictMode, fast taps) safe.
   */
  const sessionRef = useRef(0);
  const trackerRef = useRef<LockTracker>(emptyTracker);
  const decodeMsRef = useRef<number | null>(null);
  const deviceIdRef = useRef<string | null>(null);

  const logIdRef = useRef(0);
  const logsRef = useRef<DevLogEntry[]>([]);
  const lastMissRef = useRef('');
  const missCountRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');
  const [status, setStatus] = useState('Start the camera to scan');
  const [error, setError] = useState('');
  const [result, setResult] = useState<RqrDecodeResult | null>(null);
  const [logs, setLogs] = useState<DevLogEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [stillPreview, setStillPreview] = useState('');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [copied, setCopied] = useState(false);

  const pushLog = useCallback((level: DevLogLevel, message: string) => {
    logIdRef.current += 1;
    const entry: DevLogEntry = { id: logIdRef.current, time: formatNow(), level, message };
    const next = [...logsRef.current, entry].slice(-MAX_LOGS);
    logsRef.current = next;
    setLogs(next);
  }, []);

  const logMiss = useCallback(
    (reason: string) => {
      if (reason === lastMissRef.current) {
        missCountRef.current += 1;
        if (missCountRef.current % MISS_LOG_EVERY === 0) {
          pushLog('warn', `${reason} (×${missCountRef.current})`);
        }
        return;
      }
      lastMissRef.current = reason;
      missCountRef.current = 1;
      pushLog('warn', reason);
    },
    [pushLog]
  );

  const resetScanState = () => {
    trackerRef.current = emptyTracker;
    lastMissRef.current = '';
    missCountRef.current = 0;
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const releaseStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    setTorchAvailable(false);
    setTorchOn(false);
  };

  const getClient = useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = new RqrScanClient((reason) =>
        pushLog('warn', `Decode worker unavailable (${reason}); decoding on the main thread`)
      );
      pushLog('info', clientRef.current.usesWorker ? 'Decoding in a background worker' : 'Decoding on the main thread');
    }
    return clientRef.current;
  }, [pushLog]);

  const accept = useCallback(
    (decoded: RqrDecodeResult, source: string) => {
      setResult(decoded);
      setError('');
      setPhase('locked');
      setStatus('Code found');
      setCopied(false);
      navigator.vibrate?.(60);
      pushLog(
        'ok',
        `${source}: v${decoded.version} ${decoded.gridSize}×${decoded.gridSize} ${rqrRedundancyLabel(decoded)}${decoded.corrected ? `, repaired ${decoded.corrected} bytes` : ''}`
      );
    },
    [pushLog]
  );

  const scanFrame = useCallback(
    async (session: number) => {
      const schedule = (delay: number) => {
        if (session !== sessionRef.current) return;
        timerRef.current = window.setTimeout(() => void scanFrame(session), delay);
      };
      if (session !== sessionRef.current) return;

      const video = videoRef.current;
      const frame = frameRef.current;
      const canvas = canvasRef.current;
      if (document.hidden || !video || !frame || !canvas || video.readyState < 2) {
        schedule(IDLE_MS);
        return;
      }

      let image: ImageData;
      try {
        image = cropViewfinder(video, frame, canvas, MAX_FRAME_SIZE).image;
      } catch (cropError) {
        logMiss(cropError instanceof Error ? cropError.message : 'Could not read camera frame');
        schedule(IDLE_MS);
        return;
      }

      const outcome = await getClient().decode(image, SCAN_INSETS);
      if (session !== sessionRef.current) return;

      decodeMsRef.current =
        decodeMsRef.current === null ? outcome.ms : decodeMsRef.current * 0.8 + outcome.ms * 0.2;

      if (!outcome.ok) {
        logMiss(outcome.error);
        trackerRef.current = emptyTracker;
        setStatus(`Scanning… (${Math.round(decodeMsRef.current)} ms per frame)`);
        schedule(FRAME_GAP_MS);
        return;
      }

      lastMissRef.current = '';
      missCountRef.current = 0;
      const read = trackRead(trackerRef.current, outcome.result);
      trackerRef.current = read.tracker;
      if (read.locked) {
        // Freeze the frame that produced the result; the stream stays open for "Scan again".
        sessionRef.current += 1;
        clearTimer();
        video.pause();
        accept(outcome.result, `Locked in ${Math.round(outcome.ms)} ms`);
        return;
      }
      pushLog('info', `Candidate read ${read.tracker.matches}/${read.needed}`);
      setStatus(`Confirming ${read.tracker.matches}/${read.needed}`);
      schedule(FRAME_GAP_MS);
    },
    [accept, getClient, logMiss, pushLog]
  );

  const refreshCameras = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setCameras(devices.filter((device) => device.kind === 'videoinput'));
    } catch {
      setCameras([]);
    }
  }, []);

  const startCamera = useCallback(async () => {
    const session = ++sessionRef.current;
    clearTimer();
    releaseStream();
    resetScanState();
    decodeMsRef.current = null;
    setError('');
    setResult(null);
    setStillPreview('');
    setPhase('starting');
    setStatus('Opening camera…');
    pushLog('info', 'Requesting camera…');

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('getUserMedia unavailable');
      // Full HD where available: more pixels per cell is the biggest win for dense codes.
      const video: MediaTrackConstraints = { width: { ideal: 1920 }, height: { ideal: 1080 } };
      if (deviceIdRef.current) video.deviceId = { exact: deviceIdRef.current };
      else video.facingMode = { ideal: 'environment' };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });

      if (session !== sessionRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const element = videoRef.current;
      if (!element) throw new Error('Video element missing');
      element.srcObject = stream;
      element.muted = true;
      try {
        await element.play();
      } catch (playError) {
        // A newer start/stop interrupted this play(); that one now owns the camera.
        if (isAbortError(playError) && session !== sessionRef.current) return;
        throw playError;
      }
      if (session !== sessionRef.current) return;

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings();
      deviceIdRef.current = settings?.deviceId ?? deviceIdRef.current;
      const capabilities = (track?.getCapabilities?.() ?? {}) as ExtendedCapabilities;
      if (capabilities.focusMode?.includes('continuous')) {
        const focus: ExtendedConstraintSet = { focusMode: 'continuous' };
        track.applyConstraints({ advanced: [focus] }).catch(() => undefined);
      }
      setTorchAvailable(Boolean(capabilities.torch));
      void refreshCameras();

      pushLog(
        'ok',
        `Camera started ${settings?.width ?? element.videoWidth}×${settings?.height ?? element.videoHeight} (${track?.label || 'default'})`
      );
      setPhase('scanning');
      setStatus('Point the camera at an RQR code');
      void scanFrame(session);
    } catch (err) {
      if (session !== sessionRef.current) return;
      releaseStream();
      const message = cameraErrorMessage(err);
      setPhase('error');
      setError(message);
      setStatus('Camera unavailable');
      pushLog('error', message);
    }
  }, [pushLog, refreshCameras, scanFrame]);

  const stopCamera = useCallback(() => {
    sessionRef.current += 1;
    clearTimer();
    const hadStream = Boolean(streamRef.current);
    releaseStream();
    resetScanState();
    if (hadStream) pushLog('info', 'Camera stopped');
  }, [pushLog]);

  const handleScanAgain = () => {
    const video = videoRef.current;
    setResult(null);
    setError('');
    setStillPreview('');
    setCopied(false);
    resetScanState();
    pushLog('info', 'Scan again');
    if (video && streamRef.current?.active) {
      const session = ++sessionRef.current;
      setPhase('scanning');
      setStatus('Point the camera at an RQR code');
      video
        .play()
        .then(() => void scanFrame(session))
        .catch(() => void startCamera());
      return;
    }
    void startCamera();
  };

  const handleStop = () => {
    stopCamera();
    setPhase('idle');
    setStatus('Start the camera to scan');
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const index = cameras.findIndex((camera) => camera.deviceId === deviceIdRef.current);
    const next = cameras[(index + 1) % cameras.length];
    deviceIdRef.current = next.deviceId;
    pushLog('info', `Switching to ${next.label || 'next camera'}`);
    void startCamera();
  };

  const handleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const torch: ExtendedConstraintSet = { torch: !torchOn };
    try {
      await track.applyConstraints({ advanced: [torch] });
      setTorchOn(!torchOn);
    } catch (torchError) {
      pushLog('warn', `Torch unavailable: ${torchError instanceof Error ? torchError.message : torchError}`);
      setTorchAvailable(false);
    }
  };

  const handleCopy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
    } catch {
      pushLog('warn', 'Clipboard access was blocked');
    }
  };

  const processStill = useCallback(
    async (image: ImageData, label: string, previewUrl: string) => {
      setStillPreview(previewUrl);
      setResult(null);
      setError('');
      setPhase('starting');
      setStatus('Decoding still…');
      pushLog('info', `${label} ${image.width}×${image.height}`);

      // Diagnostics for the dev console: why a still did or did not decode.
      const inspect = inspectRqrFrame(image);
      const { tl, tr, bl, br } = inspect.imageCorners;
      pushLog('info', `Corners TL ${rgbLog(tl)} TR ${rgbLog(tr)} BL ${rgbLog(bl)} BR ${rgbLog(br)}`);
      const best = [...inspect.sizes].sort((a, b) => a.score - b.score)[0];
      if (best) pushLog('info', `Best grid guess ${best.gridSize}×${best.gridSize} (score ${best.score.toFixed(0)})`);

      const session = ++sessionRef.current;
      const outcome = await getClient().decode(image, SCAN_INSETS);
      if (session !== sessionRef.current) return;
      if (outcome.ok) {
        accept(outcome.result, `Decoded still in ${Math.round(outcome.ms)} ms`);
      } else {
        setPhase('error');
        setError(outcome.error);
        setStatus('Still not decoded');
        pushLog('error', outcome.error);
      }
    },
    [accept, getClient, pushLog]
  );

  const handleLoadStill = async (file: File | undefined) => {
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    stopCamera();
    try {
      const image = await fileToImageData(file);
      await processStill(image, `Still photo ${file.name}`, URL.createObjectURL(file));
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Could not load still';
      setPhase('error');
      setError(message);
      pushLog('error', message);
    }
  };

  const handleCaptureStill = () => {
    const video = videoRef.current;
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!video || !frame || !canvas || video.readyState < 2) {
      pushLog('warn', 'No camera frame to capture');
      return;
    }
    try {
      const { image } = cropViewfinder(video, frame, canvas, MAX_FRAME_SIZE);
      const previewUrl = canvas.toDataURL('image/png');
      stopCamera();
      void processStill(image, 'Captured viewfinder still', previewUrl);
    } catch (captureError) {
      pushLog('error', captureError instanceof Error ? captureError.message : 'Capture failed');
    }
  };

  useEffect(() => {
    void startCamera();
    return () => {
      stopCamera();
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, [startCamera, stopCamera]);

  useEffect(() => {
    return () => {
      if (stillPreview.startsWith('blob:')) URL.revokeObjectURL(stillPreview);
    };
  }, [stillPreview]);

  const scanning = phase === 'scanning';
  const cameraOpen = scanning || (phase === 'locked' && !stillPreview);
  const link = result ? asWebLink(result.text) : null;
  const cornerColour = phase === 'locked' ? 'border-emerald-400' : 'border-white';

  return (
    <div className='min-h-screen bg-gray-100 flex items-center justify-center p-4 text-black'>
      <div className='w-full bg-white rounded-lg shadow-lg p-6'>
        <h1 className='text-3xl font-bold text-center text-gray-800 mb-6'>Live RQR Scan</h1>

        <div className='grid grid-cols-1 md:grid-cols-2 gap-6'>
          <div className='flex flex-col'>
            <h2 className='text-xl font-semibold text-gray-700 mb-2'>Viewfinder</h2>
            <div ref={frameRef} className='relative bg-black rounded-md overflow-hidden aspect-square w-full'>
              <video
                ref={videoRef}
                className='absolute inset-0 h-full w-full object-cover'
                playsInline
                muted
                autoPlay
              />
              {stillPreview && (
                <img
                  src={stillPreview}
                  alt='Still being decoded'
                  className='absolute inset-0 h-full w-full object-contain bg-black'
                />
              )}
              {!stillPreview && (
                <div className='absolute inset-0 pointer-events-none'>
                  <div
                    className='absolute left-1/2 top-1/2 w-[72%] aspect-square -translate-x-1/2 -translate-y-1/2 rounded-sm'
                    style={{ boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.55)' }}
                  >
                    <span className={`absolute left-0 top-0 h-8 w-8 border-l-4 border-t-4 ${cornerColour}`} />
                    <span className={`absolute right-0 top-0 h-8 w-8 border-r-4 border-t-4 ${cornerColour}`} />
                    <span className={`absolute bottom-0 left-0 h-8 w-8 border-b-4 border-l-4 ${cornerColour}`} />
                    <span className={`absolute bottom-0 right-0 h-8 w-8 border-b-4 border-r-4 ${cornerColour}`} />
                  </div>
                </div>
              )}
              {scanning && (cameras.length > 1 || torchAvailable) && (
                <div className='absolute right-2 top-2 flex gap-2'>
                  {cameras.length > 1 && (
                    <button
                      onClick={handleSwitchCamera}
                      className='rounded-md bg-black/60 px-3 py-1 text-sm text-white hover:bg-black/80'
                    >
                      Switch camera
                    </button>
                  )}
                  {torchAvailable && (
                    <button
                      onClick={() => void handleTorch()}
                      aria-pressed={torchOn}
                      className='rounded-md bg-black/60 px-3 py-1 text-sm text-white hover:bg-black/80'
                    >
                      {torchOn ? 'Torch off' : 'Torch on'}
                    </button>
                  )}
                </div>
              )}
            </div>
            <p className='mt-3 text-center text-gray-600' aria-live='polite'>
              {status}
            </p>
            <div className='flex mt-4 flex-wrap gap-2'>
              {(phase === 'idle' || phase === 'error') && (
                <button
                  onClick={() => void startCamera()}
                  className='bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 transition-colors'
                >
                  Start camera
                </button>
              )}
              {phase === 'locked' && (
                <button
                  onClick={handleScanAgain}
                  className='bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 transition-colors'
                >
                  Scan again
                </button>
              )}
              {scanning && (
                <button
                  onClick={handleCaptureStill}
                  className='bg-emerald-600 text-white px-6 py-2 rounded-md hover:bg-emerald-700 transition-colors'
                >
                  Capture still
                </button>
              )}
              {cameraOpen && (
                <button
                  onClick={handleStop}
                  className='bg-gray-500 text-white px-6 py-2 rounded-md hover:bg-gray-600 transition-colors'
                >
                  Stop
                </button>
              )}
              <button
                onClick={() => fileInputRef.current?.click()}
                className='bg-indigo-600 text-white px-6 py-2 rounded-md hover:bg-indigo-700 transition-colors'
              >
                Load photo
              </button>
              <input
                ref={fileInputRef}
                type='file'
                accept='image/*'
                className='hidden'
                onChange={(event) => void handleLoadStill(event.target.files?.[0])}
              />
              <button
                onClick={() => setConsoleOpen((open) => !open)}
                className='bg-gray-800 text-white px-6 py-2 rounded-md hover:bg-gray-900 transition-colors'
              >
                {consoleOpen ? 'Hide debug log' : 'Debug log'}
              </button>
            </div>
          </div>

          <div className='flex flex-col'>
            <h2 className='text-xl font-semibold text-gray-700 mb-2'>Output</h2>
            {error && (
              <div className='flex items-center justify-center min-h-[200px] text-red-600 text-center px-4'>
                {error}
              </div>
            )}
            {!error && !result && (
              <div className='flex items-center justify-center min-h-[200px] text-gray-400 text-center px-4'>
                Point the camera at a Reduced-QR code. Tilted or partly lit codes are fine; it does not need to
                fill the square.
              </div>
            )}
            {result && (
              <div className='flex flex-col space-y-4'>
                <div className='bg-gray-50 p-3 rounded-md border border-gray-200 min-h-[8rem]'>
                  <p className='text-gray-800 break-all whitespace-pre-wrap' data-testid='scan-result'>
                    {result.text}
                  </p>
                </div>
                <div className='flex flex-wrap gap-2'>
                  <button
                    onClick={() => void handleCopy()}
                    className='bg-gray-700 text-white px-4 py-2 rounded-md hover:bg-gray-800 transition-colors'
                  >
                    {copied ? 'Copied' : 'Copy text'}
                  </button>
                  {link && (
                    <a
                      href={link}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='bg-blue-600 text-white px-4 py-2 rounded-md hover:bg-blue-700 transition-colors'
                    >
                      Open link
                    </a>
                  )}
                </div>
                <RqrStats {...result} />
              </div>
            )}
          </div>
        </div>

        <DevConsole
          open={consoleOpen}
          logs={logs}
          onClose={() => setConsoleOpen(false)}
          onClear={() => {
            logsRef.current = [];
            setLogs([]);
          }}
        />
        <canvas ref={canvasRef} className='hidden' />
      </div>
    </div>
  );
}
