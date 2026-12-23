/** "Sign in with school account", against a stand-in for Synapse that signs real tokens. */
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSynapse } from '../../server/synapse.ts';
import { startDatabase, type Harness } from './harness';

let db: Harness;
let provider: Server;
let app: Server;
let appUrl: string;
let issuer: string;
const who = { email: '', nonce: '', challenge: '', verified: true };
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const listen = async (s: Server) => {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  db = await startDatabase();
  provider = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const out = (o: object, code = 200) => res.writeHead(code).end(JSON.stringify(o));
    if (req.url === '/oauth/jwks') return out({ keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
    const p = new URLSearchParams(body);
    if (createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') !== who.challenge) return out({}, 400);
    const data = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ iss: issuer, aud: 'ptc', email: who.email, email_verified: who.verified, nonce: who.nonce, exp: Math.floor(Date.now() / 1000) + 300 })}`;
    out({ id_token: `${data}.${sign('RSA-SHA256', Buffer.from(data), key.privateKey).toString('base64url')}` });
  });
  issuer = await listen(provider);
  app = createServer();
  appUrl = await listen(app);
  const synapse = createSynapse({ issuer, clientId: 'ptc', clientSecret: 'secret', appUrl, adminEmails: ['boss@pribadidepok.sch.id'] }, db.backend, () => {});
  app.on('request', (req, res) => void synapse(req, res));
});
afterAll(async () => {
  app.close();
  provider.close();
  await db.stop();
});

/** Walk the redirects the way a browser would; returns where it ends and the cookie. */
async function signIn(email: string, next = '') {
  const go = await fetch(`${appUrl}/api/auth/synapse${next}`, { redirect: 'manual' });
  const to = new URL(go.headers.get('location')!);
  Object.assign(who, { email, nonce: to.searchParams.get('nonce'), challenge: to.searchParams.get('code_challenge') });
  const flow = go.headers.getSetCookie()[0].split(';')[0];
  const back = await fetch(`${appUrl}/api/auth/synapse/callback?code=x&state=${to.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie: flow } });
  const cookie = back.headers.getSetCookie().find((c) => c.startsWith('ptc_sso_who='))?.split(';')[0] ?? '';
  return { to: back.headers.get('location')!.slice(appUrl.length), cookie };
}
const exchange = async (cookie: string, body: object) => {
  const r = await fetch(`${appUrl}/api/auth/synapse/session`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return (await r.json()) as any;
};

describe('school sign-in', () => {
  it('links emails by name, ignoring titles, and signs a teacher into their own schedule', async () => {
    const [rows] = (await db.pool.query('SELECT id, name FROM teachers WHERE name NOT LIKE ? LIMIT 1', ['%&%'])) as any;
    const r = await db.backend.linkTeacherEmails([{ name: rows[0].name.split(',')[0], email: 'Guru@pribadidepok.sch.id' }]);
    expect(r.linked).toBeGreaterThan(0);
    const { to, cookie } = await signIn('guru@pribadidepok.sch.id');
    expect(to).toBe('/teacher?sso=1');
    const { data } = await exchange(cookie, { as: 'teacher' });
    expect(data.session.teacherId).toBe(rows[0].id);
    await expect(db.api.teacherSchedule(data.session.token)).resolves.toEqual([]);
    expect((await exchange(cookie, { as: 'admin' })).error).toBe('NOT_FOUND');
  });

  it('asks which schedule when an email has two', async () => {
    const [rows] = (await db.pool.query('SELECT id FROM teachers LIMIT 2')) as any;
    for (const t of rows) await db.pool.query('INSERT INTO teacher_emails VALUES (?, ?)', ['dua@pribadidepok.sch.id', t.id]);
    const { cookie } = await signIn('dua@pribadidepok.sch.id');
    expect((await exchange(cookie, { as: 'teacher' })).data.choose).toHaveLength(2);
    expect((await exchange(cookie, { as: 'teacher', teacherId: rows[1].id })).data.session.teacherId).toBe(rows[1].id);
  });

  it('sends a listed administrator to the admin page', async () => {
    const { to, cookie } = await signIn('boss@pribadidepok.sch.id');
    expect(to).toBe('/admin?sso=1');
    const { data } = await exchange(cookie, { as: 'admin' });
    await expect(db.api.adminBookings(data.session.token)).resolves.toEqual([]);
    const emails = await db.api.adminTeacherEmails(data.session.token);
    expect(Object.values(emails).join(' ')).toContain('dua@pribadidepok.sch.id');
    await expect(db.api.adminTeacherEmails('not-a-session')).rejects.toThrow();
    await db.api.adminAddAccount(data.session.token, 'Kedua@pribadidepok.sch.id');
    expect(await db.backend.isAdminEmail('kedua@pribadidepok.sch.id')).toBe(true);
    expect(await db.api.adminAccounts(data.session.token)).toContainEqual({ email: 'kedua@pribadidepok.sch.id', fixed: false });
    expect((await signIn('kedua@pribadidepok.sch.id', '?next=admin')).to).toBe('/admin?sso=1');
    await expect(db.api.adminAddAccount(data.session.token, 'x@gmail.com')).rejects.toThrow();
    await expect(db.api.adminAddAccount('not-a-session', 'a@pribadidepok.sch.id')).rejects.toThrow();
    await db.api.adminRemoveAccount(data.session.token, 'kedua@pribadidepok.sch.id');
    expect(await db.backend.isAdminEmail('kedua@pribadidepok.sch.id')).toBe(false);
    const tk = data.session.token;
    const mine = { id: await db.api.adminSaveTeacher(tk, { name: 'Guru Baru', level: 'smp_sma', grades: [], offDays: [], email: 'Baru@pribadidepok.sch.id' }) };
    expect((await db.api.adminTeacherEmails(tk))[mine.id]).toBe('baru@pribadidepok.sch.id');
    const teacher = (await db.api.getTeachers()).find((x) => x.id === mine.id)!;
    await db.api.adminSaveTeacher(tk, teacher);
    expect((await db.api.adminTeacherEmails(tk))[mine.id]).toBe('baru@pribadidepok.sch.id');
    await expect(db.api.adminSaveTeacher(tk, { ...teacher, email: 'x@gmail.com' })).rejects.toThrow();
    await db.api.adminSaveTeacher(tk, { ...teacher, email: '' });
    expect((await db.api.adminTeacherEmails(tk))[mine.id]).toBeUndefined();
    await db.api.adminDeleteTeacher(tk, mine.id);
    expect(JSON.stringify(await db.api.getTeachers())).not.toContain('@pribadidepok');
  });

  it('refuses unknown people, other domains and forged cookies', async () => {
    expect((await signIn('siapa@pribadidepok.sch.id')).to).toBe('/teacher?sso=unlinked');
    expect((await signIn('siapa@pribadidepok.sch.id', '?next=admin')).to).toBe('/admin?sso=unlinked');
    expect((await signIn('boss@gmail.com')).to).toBe('/teacher?sso=failed');
    const forged = `ptc_sso_who=${b64({ email: 'boss@pribadidepok.sch.id', exp: Date.now() + 60_000 })}.nope`;
    expect((await exchange(forged, { as: 'admin' })).error).toBe('SESSION_EXPIRED');
  });
});
