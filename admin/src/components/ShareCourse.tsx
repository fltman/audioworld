import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * The client deep-link base. In production the client is served at `/` on the same
 * host as the admin (`/admin`), so the current origin is correct; `VITE_CLIENT_URL`
 * overrides it for local dev where the client runs on a different port.
 */
export function clientBase(): string {
  const env = import.meta.env.VITE_CLIENT_URL as string | undefined;
  return (env || window.location.origin).replace(/\/$/, '');
}

const slugify = (s: string): string =>
  s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'course';

interface Props {
  courseId: string;
  courseName: string;
  /** The course's short name (for the QR file name). */
  courseSlug?: string;
  /** The course's address (`/<username>/<slug>`); the link falls back to `?course=<id>` without one. */
  coursePath?: string | null;
  /** Unpublished walks only open for their author (and admins), signed in on the same site. */
  published: boolean;
  onClose: () => void;
}

/** A shareable deep-link + scannable QR code for one course. */
export default function ShareCourse({ courseId, courseName, courseSlug, coursePath, published, onClose }: Props) {
  const link = coursePath ? `${clientBase()}${coursePath}` : `${clientBase()}/?course=${courseId}`;
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setQr(null);
    setError(null);
    QRCode.toDataURL(link, { width: 320, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => live && setQr(url))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [link]);

  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="share">
      <div className="field-row">
        <input
          className="input"
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className="btn btn-ghost small" onClick={() => void copy()}>
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      {!published && (
        <p className="hint">
          Not published yet: the link only opens for you while you're signed in here. Publish the walk before
          you share it.
        </p>
      )}
      {error && <div className="error">{error}</div>}
      {qr && (
        <div className="share__qr">
          <img src={qr} alt={`QR code for ${courseName}`} width={200} height={200} />
          <a className="btn btn-ghost small" href={qr} download={`audioworld-${courseSlug ?? slugify(courseName)}.png`}>
            Download QR
          </a>
        </div>
      )}
      <button type="button" className="btn btn-ghost small" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
