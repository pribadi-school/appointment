/**
 * "Sign in with school account" (Synapse). The server sends the browser back
 * with ?sso=1 and a short-lived cookie, which this swaps for a normal session.
 * Hidden in demo mode and until the server has its Synapse settings.
 */
import { useCallback, useEffect, useState } from 'react';
import { School } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { Session } from '../lib/types';
import { Button, Notice } from './ui';

const base = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

type Choice = { id: string; name: string };
type Answer = { data?: { session?: Session; choose?: Choice[]; enabled?: boolean } };

export function SchoolSignIn({ as, onSignIn }: { as: 'teacher' | 'admin'; onSignIn: (s: Session) => void }) {
  const { t } = useI18n();
  const [sso] = useState(() => new URLSearchParams(window.location.search).get('sso'));
  const [enabled, setEnabled] = useState(false);
  const [choose, setChoose] = useState<Choice[]>([]);
  const [failed, setFailed] = useState(sso === 'failed');

  const exchange = useCallback(
    async (teacherId?: string) => {
      try {
        const r = await fetch(`${base}/auth/synapse/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ as, teacherId }) });
        const { data } = (await r.json()) as Answer;
        if (data?.session) {
          window.history.replaceState(null, '', window.location.pathname);
          onSignIn(data.session);
        } else if (data?.choose) setChoose(data.choose);
        else setFailed(true);
      } catch {
        setFailed(true);
      }
    },
    [as, onSignIn],
  );

  useEffect(() => {
    if (!base) return;
    fetch(`${base}/auth/synapse/status`)
      .then((r) => r.json() as Promise<Answer>)
      .then((a) => setEnabled(!!a.data?.enabled))
      .catch(() => {});
    if (sso === '1') void exchange();
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!enabled) return null;
  return (
    <div className="mb-6 space-y-3">
      {sso === 'unlinked' && <Notice tone="error">{t(as === 'admin' ? 'sso_notAdmin' : 'sso_unlinked')}</Notice>}
      {failed && <Notice tone="error">{t('sso_failed')}</Notice>}
      {choose.length > 0 ? (
        <>
          <p className="text-sm font-bold text-foreground">{t('sso_choose')}</p>
          {choose.map((c) => (
            <Button key={c.id} block variant="outline" onClick={() => void exchange(c.id)}>
              {c.name}
            </Button>
          ))}
        </>
      ) : (
        <Button block variant="outline" icon={<School className="size-4" aria-hidden />} onClick={() => window.location.assign(`${base}/auth/synapse?next=${as}`)}>
          {t('sso_button')}
        </Button>
      )}
      <p className="text-center text-xs text-muted-foreground">{t(as === 'admin' ? 'sso_orPassword' : 'sso_orPin')}</p>
    </div>
  );
}
