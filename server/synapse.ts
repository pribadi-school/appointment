/**
 * "Sign in with school account" for staff, through Synapse, the school's sign-in
 * hub (OpenID Connect, authorisation code + PKCE). Synapse only says WHO the
 * person is. Who may see what stays here: a teacher is whoever an email is
 * linked to in `teacher_emails`; an admin is an email in SYNAPSE_ADMIN_EMAILS.
 * The name + PIN and password sign-ins keep working.
 *
 *   GET  /api/auth/synapse[?next=admin]   off to Synapse
 *   GET  /api/auth/synapse/callback       back; leaves a short signed cookie
 *   POST /api/auth/synapse/session        cookie → this app's own session
 *   GET  /api/auth/synapse/status         is the button to be shown?
 */
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type webcrypto } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError, type Backend } from './logic.ts';

export type SynapseConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The site's own address, e.g. https://report.pribadidepok.sch.id */
  appUrl: string;
  adminEmails: string[];
};

const DOMAIN = 'pribadidepok.sch.id';

export function synapseConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SynapseConfig | null {
  const { SYNAPSE_ISSUER: issuer, SYNAPSE_CLIENT_ID: clientId, SYNAPSE_CLIENT_SECRET: clientSecret } = env;
  if (!issuer || !clientId || !clientSecret) return null;
  return {
    issuer: issuer.replace(/\/+$/, ''),
    clientId,
    clientSecret,
    appUrl: (env.APP_URL || 'https://report.pribadidepok.sch.id').replace(/\/+$/, ''),
    adminEmails: (env.SYNAPSE_ADMIN_EMAILS || '').toLowerCase().split(/[\s,;]+/).filter(Boolean),
  };
}

const random = () => randomBytes(32).toString('base64url');
const FLOW = 'ptc_sso_flow';
const WHO = 'ptc_sso_who';

export function createSynapse(cfg: SynapseConfig | null, backend: Backend, log: (msg: string, e?: unknown) => void = console.error) {
  const sign = (text: string) => createHmac('sha256', cfg!.clientSecret).update(text).digest('base64url');
  const seal = (name: string, value: object, seconds: number) => {
    const body = Buffer.from(JSON.stringify({ ...value, exp: Date.now() + seconds * 1000 })).toString('base64url');
    const secure = cfg!.appUrl.startsWith('https:') ? '; Secure' : '';
    return `${name}=${body}.${sign(name + body)}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`;
  };
  const clear = (name: string) => `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
  const open = <T>(req: IncomingMessage, name: string): T | null => {
    const raw = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(name + '='))?.slice(name.length + 1);
    const [body, mac] = (raw ?? '').split('.');
    if (!body || !mac) return null;
    const want = Buffer.from(sign(name + body));
    if (mac.length !== want.length || !timingSafeEqual(Buffer.from(mac), want)) return null;
    const v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp: number };
    return v.exp > Date.now() ? v : null;
  };

  const redirectUri = () => `${cfg!.appUrl}/api/auth/synapse/callback`;

  async function call(url: string, options: RequestInit = {}) {
    const r = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`Synapse answered ${r.status} for ${new URL(url).pathname}`);
    return r.json() as Promise<any>;
  }

  /** Trades the one-time code for the signed identity and returns the verified school email. */
  async function schoolEmail(code: string, flow: { nonce: string; verifier: string }) {
    const { issuer, clientId, clientSecret } = cfg!;
    const tokens = await call(`${issuer}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), client_id: clientId, client_secret: clientSecret, code_verifier: flow.verifier }),
    });
    const [head, body, signature] = String(tokens.id_token || '').split('.');
    const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const { alg, kid } = decode(head);
    const jwk = ((await call(`${issuer}/oauth/jwks`)).keys as (webcrypto.JsonWebKey & { kid: string })[]).find((k) => k.kid === kid);
    if (alg !== 'RS256' || !jwk || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature || '', 'base64url')))
      throw new Error('Bad token signature');
    const c = decode(body);
    const email = String(c.email || '').toLowerCase();
    if (c.iss !== issuer || c.aud !== clientId || !(c.exp > Date.now() / 1000) || c.nonce !== flow.nonce) throw new Error('Token is not meant for this sign-in');
    if (c.email_verified !== true || !email.endsWith(`@${DOMAIN}`)) throw new Error('Not a verified school email');
    return email;
  }

  const redirect = (res: ServerResponse, to: string, cookies: string[] = []) => {
    res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
    res.end();
  };
  const json = (res: ServerResponse, status: number, body: unknown, cookies: string[] = []) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Set-Cookie': cookies });
    res.end(JSON.stringify(body));
  };

  async function session(req: IncomingMessage, res: ServerResponse) {
    // JSON only, so a plain form on another site can't call this.
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'INVALID_INPUT' });
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 1000) return json(res, 400, { error: 'INVALID_INPUT' });
    }
    const a = JSON.parse(text || '{}') as { as?: string; teacherId?: unknown };
    const who = open<{ email: string }>(req, WHO);
    if (!who) return json(res, 401, { error: 'SESSION_EXPIRED' });
    if (a.as === 'admin') {
      if (!(await backend.isAdminEmail(who.email)) && !cfg!.adminEmails.includes(who.email)) return json(res, 400, { error: 'NOT_FOUND' });
      return json(res, 200, { data: { session: await backend.ssoAdmin() } }, [clear(WHO)]);
    }
    const teachers = await backend.teachersByEmail(who.email);
    const teacher = teachers.length === 1 ? teachers[0] : teachers.find((t) => t.id === a.teacherId);
    if (teacher) return json(res, 200, { data: { session: await backend.ssoTeacher(who.email, teacher.id) } }, [clear(WHO)]);
    if (!teachers.length) return json(res, 400, { error: 'NOT_FOUND' });
    return json(res, 200, { data: { choose: teachers } });
  }

  /** Answers the request and returns true if it is one of the sign-in routes. */
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://x');
    const route = /^(?:\/api)?\/auth\/synapse(\/callback|\/session|\/status)?\/?$/.exec(url.pathname);
    if (!route) return false;
    const step = route[1] ?? '';
    try {
      if (step === '/status') json(res, 200, { data: { enabled: !!cfg } });
      else if (!cfg) json(res, 404, { error: 'NOT_FOUND' });
      else if (step === '/session' && req.method === 'POST') await session(req, res);
      else if (step === '' && req.method === 'GET') {
        const flow = { state: random(), nonce: random(), verifier: random(), next: url.searchParams.get('next') };
        const to = new URL(`${cfg.issuer}/oauth/authorize`);
        to.search = new URLSearchParams({
          response_type: 'code', client_id: cfg.clientId, redirect_uri: redirectUri(), scope: 'openid email profile',
          state: flow.state, nonce: flow.nonce,
          code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'), code_challenge_method: 'S256',
        }).toString();
        redirect(res, to.href, [seal(FLOW, flow, 600)]);
      } else if (step === '/callback' && req.method === 'GET') {
        const flow = open<{ state: string; nonce: string; verifier: string; next: string | null }>(req, FLOW);
        const page = flow?.next === 'admin' ? 'admin' : 'teacher';
        const code = url.searchParams.get('code');
        try {
          if (!flow || !code || url.searchParams.get('state') !== flow.state) throw new Error('Sign-in was not started here or took too long');
          const email = await schoolEmail(code, flow);
          const isAdmin = cfg.adminEmails.includes(email) || (await backend.isAdminEmail(email));
          const isTeacher = (await backend.teachersByEmail(email)).length > 0;
          // Someone who runs the event but doesn't teach belongs on the admin page.
          const to = flow.next === 'admin' || (!isTeacher && isAdmin) ? 'admin' : 'teacher';
          const ok = to === 'admin' ? isAdmin : isTeacher;
          redirect(res, `${cfg.appUrl}/${to}?sso=${ok ? '1' : 'unlinked'}`, [clear(FLOW), ...(ok ? [seal(WHO, { email }, 300)] : [])]);
        } catch (e) {
          log('School sign-in failed:', e);
          redirect(res, `${cfg.appUrl}/${page}?sso=failed`, [clear(FLOW)]);
        }
      } else json(res, 405, { error: 'INVALID_INPUT' });
    } catch (e) {
      if (!(e instanceof ApiError)) log(`${req.method} ${url.pathname} failed:`, e);
      json(res, 500, { error: 'UNKNOWN' });
    }
    return true;
  };
}
