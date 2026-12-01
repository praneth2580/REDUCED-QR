import { useEffect, useRef, useState } from 'react';
import { RqrStats } from '../components/RqrStats';
import { decodeFromImageData, type RqrDecodeResult } from '../encoders/rqr/v1.decoder';

type Point = { x: number; y: number };
type Selection = { start: Point; end: Point };

/** Smallest selection (in displayed pixels) treated as a deliberate crop rather than a click. */
const MIN_SELECTION = 12;

function normalize({ start, end }: Selection) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  };
}

/**
 * Pick the RQR code out of a busy photo: drag a box around it and only that region is
 * decoded. Useful when the photo has several codes or lots of colourful background that
 * confuses automatic detection. Colours are kept as-is — RQR stores data in them.
 */
export default function QRExtractor() {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imageURL, setImageURL] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dragging, setDragging] = useState(false);
  const [croppedURL, setCroppedURL] = useState<string | null>(null);
  const [result, setResult] = useState<RqrDecodeResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (imageURL) URL.revokeObjectURL(imageURL);
    };
  }, [imageURL]);

  const reset = () => {
    setSelection(null);
    setCroppedURL(null);
    setResult(null);
    setError('');
  };

  const loadImage = (file: File | undefined) => {
    if (!file) return;
    reset();
    setImageURL(URL.createObjectURL(file));
  };

  const pointFrom = (e: React.PointerEvent<HTMLImageElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = pointFrom(e);
    setSelection({ start: point, end: point });
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    if (!dragging) return;
    const point = pointFrom(e);
    setSelection((current) => (current ? { ...current, end: point } : current));
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(false);
    if (!selection) return;
    const box = normalize(selection);
    if (box.width < MIN_SELECTION || box.height < MIN_SELECTION) {
      setSelection(null);
      return;
    }
    decodeRegion(box);
  };

  /** `box` is in displayed pixels; null decodes the whole image. */
  const decodeRegion = (box: { x: number; y: number; width: number; height: number } | null) => {
    const img = imgRef.current;
    if (!img) return;

    // The image is scaled to fit the page, so map the selection back to full resolution.
    const scaleX = img.naturalWidth / img.clientWidth;
    const scaleY = img.naturalHeight / img.clientHeight;
    const sx = box ? Math.round(box.x * scaleX) : 0;
    const sy = box ? Math.round(box.y * scaleY) : 0;
    const sw = box ? Math.max(1, Math.round(box.width * scaleX)) : img.naturalWidth;
    const sh = box ? Math.max(1, Math.round(box.height * scaleY)) : img.naturalHeight;

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('Canvas 2D context not supported.');
      return;
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    setCroppedURL(canvas.toDataURL('image/png'));
    setResult(null);
    setError('');
    setBusy(true);

    const imageData = ctx.getImageData(0, 0, sw, sh);
    // Let React paint "Decoding…" before the synchronous decode blocks the main thread.
    setTimeout(() => {
      try {
        setResult(decodeFromImageData(imageData));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not decode the selected region.');
      } finally {
        setBusy(false);
      }
    }, 0);
  };

  const box = selection ? normalize(selection) : null;

  return (
    <div className='min-h-screen bg-gray-100 flex items-center justify-center p-4 text-black'>
      <div className='w-full bg-white rounded-lg shadow-lg p-6'>
        <h1 className='text-3xl font-bold text-center text-gray-800 mb-2'>Extract RQR From A Photo</h1>
        <p className='text-center text-gray-500 mb-6'>
          Drag a box around the code to decode just that part of the photo.
        </p>

        <div className='grid grid-cols-1 md:grid-cols-2 gap-6'>
          <div className='flex flex-col'>
            <h2 className='text-xl font-semibold text-gray-700 mb-2'>Photo</h2>
            {!imageURL && (
              <label className='border border-dashed border-gray-300 rounded-md p-4 text-center cursor-pointer hover:border-blue-400 transition-colors min-h-[200px] flex items-center justify-center'>
                <input
                  type='file'
                  accept='image/*'
                  className='hidden'
                  onChange={(e) => loadImage(e.target.files?.[0])}
                />
                <span className='text-gray-500'>Choose a photo containing an RQR code</span>
              </label>
            )}

            {imageURL && (
              <div className='relative w-fit mx-auto select-none'>
                <img
                  ref={imgRef}
                  src={imageURL}
                  alt='Photo to extract an RQR code from'
                  draggable={false}
                  className='max-w-full max-h-[70vh] border border-gray-300 cursor-crosshair touch-none'
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                />
                {box && (
                  <div
                    className='absolute pointer-events-none border-2 border-dashed border-red-500 bg-red-500/10'
                    style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
                  />
                )}
              </div>
            )}

            <div className='flex flex-wrap gap-2 mt-4'>
              {imageURL && (
                <button
                  onClick={() => {
                    setSelection(null);
                    decodeRegion(null);
                  }}
                  className='bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 transition-colors'
                >
                  Decode whole photo
                </button>
              )}
              <button
                onClick={() => {
                  reset();
                  setImageURL(null);
                }}
                className='bg-gray-500 text-white px-6 py-2 rounded-md hover:bg-gray-600 transition-colors'
              >
                Clear
              </button>
              {busy && <p className='self-center text-gray-500'>Decoding…</p>}
            </div>
          </div>

          <div className='flex flex-col'>
            <h2 className='text-xl font-semibold text-gray-700 mb-2'>Output</h2>
            {croppedURL && (
              <img
                src={croppedURL}
                alt='Selected region'
                className='mx-auto max-h-64 object-contain border border-gray-300 mb-4'
              />
            )}
            {error && <div className='text-red-600 text-center px-4 py-6'>{error}</div>}
            {!error && !result && !busy && (
              <div className='flex items-center justify-center min-h-[200px] text-gray-400 text-center'>
                {imageURL ? 'Drag a box around the code' : 'Upload a photo to start'}
              </div>
            )}
            {result && (
              <div className='flex flex-col space-y-4'>
                <div className='bg-gray-50 p-3 rounded-md border border-gray-200 min-h-[8rem]'>
                  <p className='text-gray-800 break-all whitespace-pre-wrap'>{result.text}</p>
                </div>
                <RqrStats {...result} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
