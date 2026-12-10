import { useState } from 'react';
import type { User } from '@audioworld/shared';
import { api } from '../api';

/** Shown to authors who haven't confirmed their email yet (they can build, not publish). */
export default function VerifyBanner({ user, notice, onDismissNotice, onUser }: {
  user: User;
  notice: string | null;
  onDismissNotice: () => void;
  /** Called with a fresh user when it turns out the address was confirmed (e.g. in another tab). */
  onUser?: (u: User) => void;
}) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  if (notice) {
    return (
      <div className="banner banner--info">
        <span>{notice}</span>
        <button type="button" className="icon-btn" onClick={onDismissNotice}>
          Dismiss
        </button>
      </div>
    );
  }
  if (user.emailVerified !== false || user.role === 'admin') return null;
  const resend = async () => {
    setState('sending');
    try {
      const r = await api.resendVerification();
      if (r.verified) {
        // Confirmed meanwhile (another tab): refresh, and the bar goes away.
        onUser?.(await api.me());
        return;
      }
      setState(r.sent ? 'sent' : 'failed');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="banner banner--info">
      <span>
        Confirm your email ({user.email}) to publish walks — we sent you a link.
        {state === 'sent' && ' A new link is on its way.'}
        {state === 'failed' && ' Could not send right now — try again later.'}
      </span>
      {state !== 'sent' && (
        <button type="button" className="icon-btn" disabled={state === 'sending'} onClick={() => void resend()}>
          {state === 'sending' ? 'Sending…' : 'Send it again'}
        </button>
      )}
    </div>
  );
}
