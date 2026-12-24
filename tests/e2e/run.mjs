#!/usr/bin/env node
/* global URL, console, fetch, process, FormData, Blob */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = new URL('../..', import.meta.url).pathname;
const POSTGRES_USER = 'psa';
const POSTGRES_DB = 'psa';
const POSTGRES_PASSWORD = `psa_e2e_${randomBytes(8).toString('hex')}`;
const AUTH_REGISTRATION_CODE = `e2e-${randomBytes(8).toString('hex')}`;
const AUTH_JWT_SECRET = `psa-e2e-secret-${randomBytes(24).toString('hex')}`;
const AUTH_ADMIN_EMAIL = `admin-${Date.now()}@example.test`;
const AUTH_ADMIN_PASSWORD = `AdminPassword123-${randomBytes(4).toString('hex')}`;
const DEMO_ARCHITECT_EMAIL = `demo-${Date.now()}@example.test`;
const DEMO_ARCHITECT_PASSWORD = `DemoPassword123-${randomBytes(4).toString('hex')}`;
const PROJECT = `psa-e2e-${process.pid}`;

function log(message) {
  console.log(`[e2e] ${message}`);
}

function commandText(command, args) {
  return [command, ...args].join(' ');
}

function run(command, args, options = {}) {
  const env = { ...process.env, ...options.env };
  log(`$ ${commandText(command, args)}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      env,
      stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(
        new Error(
          `${commandText(command, args)} failed with exit code ${code}\n${stdout}${stderr}`,
        ),
      );
    });
  });
}

async function runExpectFailure(command, args, options = {}) {
  try {
    await run(command, args, options);
  } catch {
    return;
  }
  throw new Error(`${commandText(command, args)} was expected to fail`);
}

async function hasCommand(command, args = ['--version']) {
  try {
    await run(command, args, { capture: true });
    return true;
  } catch {
    return false;
  }
}

async function databaseDriver(dbPort) {
  if (await hasCommand('docker', ['compose', 'version'])) {
    return composeDriver('docker', ['compose']);
  }
  if (await hasCommand('podman', ['compose', 'version'])) {
    return composeDriver('podman', ['compose']);
  }
  if (await hasCommand('podman', ['--version'])) {
    return podmanDriver(dbPort);
  }
  throw new Error('Docker Compose, Podman Compose, or Podman is required for pnpm test:e2e');
}

function composeArgs(composeBase, extra) {
  return [...composeBase, '--project-name', PROJECT, '-f', 'deploy/docker-compose.yml', ...extra];
}

function composeDriver(command, composeBase) {
  const env = {
    POSTGRES_USER,
    POSTGRES_PASSWORD,
    POSTGRES_DB,
    AUTH_JWT_SECRET,
    AUTH_COOKIE_SECURE: 'false',
  };
  return {
    name: commandText(command, composeBase),
    async up(dbPort) {
      await run(command, composeArgs(composeBase, ['up', '-d', 'db']), {
        env: { ...env, DB_PORT: String(dbPort) },
      });
    },
    wait(dbPort) {
      return waitFor(
        () =>
          run(
            command,
            composeArgs(composeBase, [
              'exec',
              '-T',
              'db',
              'pg_isready',
              '-U',
              POSTGRES_USER,
              '-d',
              POSTGRES_DB,
            ]),
            {
              capture: true,
              env: { ...env, DB_PORT: String(dbPort) },
            },
          ).then(() => true),
        'database readiness',
      );
    },
    down(dbPort) {
      return run(command, composeArgs(composeBase, ['down', '-v', '--remove-orphans']), {
        env: { ...env, DB_PORT: String(dbPort) },
      });
    },
  };
}

function podmanDriver(dbPort) {
  const name = `${PROJECT}-db`;
  return {
    name: 'podman',
    async up() {
      await run('podman', [
        'run',
        '-d',
        '--name',
        name,
        '-e',
        `POSTGRES_USER=${POSTGRES_USER}`,
        '-e',
        `POSTGRES_PASSWORD=${POSTGRES_PASSWORD}`,
        '-e',
        `POSTGRES_DB=${POSTGRES_DB}`,
        '-p',
        `127.0.0.1:${dbPort}:5432`,
        '-v',
        `${ROOT}/deploy/db/init:/docker-entrypoint-initdb.d:ro`,
        'docker.io/pgvector/pgvector:pg16',
      ]);
    },
    wait() {
      return waitFor(
        () =>
          run('podman', ['exec', name, 'pg_isready', '-U', POSTGRES_USER, '-d', POSTGRES_DB], {
            capture: true,
          }).then(() => true),
        'database readiness',
      );
    },
    down() {
      return run('podman', ['rm', '-f', '-v', name]);
    },
  };
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function waitFor(condition, label, timeoutMs = 60_000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      const result = await condition();
      if (result) {
        return result;
      }
    } catch (error) {
      lastError = error;
    }
    await delay(1000);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

class CookieJar {
  #cookies = new Map();

  addFrom(response) {
    const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
    const headers =
      typeof getSetCookie === 'function'
        ? getSetCookie()
        : splitSetCookieHeader(response.headers.get('set-cookie'));
    for (const header of headers) {
      const pair = header.split(';', 1)[0];
      const index = pair.indexOf('=');
      if (index > 0) {
        this.#cookies.set(pair.slice(0, index), pair.slice(index + 1));
      }
    }
  }

  header() {
    return [...this.#cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  csrf() {
    return this.#cookies.get('psa_csrf');
  }
}

function splitSetCookieHeader(value) {
  if (!value) {
    return [];
  }
  return value.split(/,(?=\s*[^;,=\s]+=[^;,]*)/g);
}

function apiClient(baseUrl, jar = new CookieJar()) {
  return {
    jar,
    async request(method, path, body, expected) {
      const headers = { accept: 'application/json' };
      const cookie = jar.header();
      if (cookie) {
        headers.cookie = cookie;
      }
      if (this.address) {
        headers['x-forwarded-for'] = this.address;
      }
      const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
      if (body !== undefined && !isForm) {
        headers['content-type'] = 'application/json';
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const csrf = jar.csrf();
        if (csrf) {
          headers['x-csrf-token'] = csrf;
        }
      }
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      });
      jar.addFrom(response);
      const contentType = response.headers.get('content-type') ?? '';
      const payload = contentType.includes('application/json')
        ? await response.json()
        : await response.text();
      if (expected !== undefined) {
        assert.equal(
          response.status,
          expected,
          `${method} ${path} expected ${expected}, got ${response.status}: ${JSON.stringify(payload)}`,
        );
      }
      return { response, payload };
    },
    get(path, expected = 200) {
      return this.request('GET', path, undefined, expected);
    },
    post(path, body, expected = 200) {
      return this.request('POST', path, body, expected);
    },
    postFile(path, file, expected = 201) {
      const form = new FormData();
      form.append('file', new Blob([file.content], { type: file.type }), file.name);
      return this.request('POST', path, form, expected);
    },
    patch(path, body, expected = 200) {
      return this.request('PATCH', path, body, expected);
    },
    put(path, body, expected = 200) {
      return this.request('PUT', path, body, expected);
    },
    delete(path, expected = 204) {
      return this.request('DELETE', path, undefined, expected);
    },
  };
}

/** Runs `work` with a database client of its own: for states the API cannot create. */
async function withDatabase(databaseUrl, work) {
  const { PrismaClient } = createRequire(`${ROOT}/apps/api/package.json`)('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    return await work(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function createCase(client, name, partnerNames) {
  const { payload } = await client.post('/partnerships', { name }, 201);
  const partners = [];
  for (const fullName of partnerNames) {
    const partner = await client.post(`/partnerships/${payload.id}/partners`, { fullName }, 201);
    partners.push(partner.payload);
  }
  return { path: `/partnerships/${payload.id}`, partners };
}

/** The protocol of a completed session is the one it was completed with. */
/**
 * A change sent together with the completion is either in the stored protocol
 * or refused; which of the two happens is up to timing, so many rounds are run.
 */
async function checkCompletionRace(client, databaseUrl) {
  const { path, partners } = await createCase(client, 'Гонка с завершением', ['Анна', 'Борис']);
  const session = await client.post(`${path}/sessions`, { kind: 'initial' }, 201);
  const sessionPath = `${path}/sessions/${session.payload.id}`;
  await client.post(`${sessionPath}/start`);
  const [clause] = (await client.get(`${sessionPath}/clauses`)).payload;
  const clausePath = `${sessionPath}/clauses/${clause.id}`;
  const versions = [];
  for (const text of ['<p>Версия А</p>', '<p>Версия Б</p>']) {
    await client.patch(clausePath, { text });
    versions.push({ text, id: (await client.post(`${clausePath}/versions`, {}, 201)).payload.id });
  }

  // Each change differs from the state before it, so a lost one is visible.
  const changes = {
    edit: (round) => {
      const text = `<p>Правка ${round}</p>`;
      return ['PATCH', clausePath, { text }, (section) => section.text === text];
    },
    signoff: (round, before) => {
      const agreed = !before.signoffs[0].agreed;
      return [
        'PUT',
        `${clausePath}/signoffs/${partners[0].id}`,
        { agreed },
        (section) => section.signoffs[0].agreed === agreed,
      ];
    },
    restore: (round, before) => {
      const version = versions.find((item) => item.text !== before.text);
      return [
        'POST',
        `${clausePath}/versions/${version.id}/restore`,
        undefined,
        (section) => section.text === version.text,
      ];
    },
  };
  const section = async () =>
    (await client.get(`${sessionPath}/agreement`)).payload.sections.find(
      (item) => item.number === clause.question.number,
    );
  const lost = [];
  const seen = { accepted: 0, refused: 0 };
  for (const [index, [name, change]] of Object.entries(changes).entries()) {
    client.address = `10.0.0.${index + 1}`; // request limits are counted per address
    for (const changeFirst of [true, false]) {
      for (let round = 0; round < 14; round += 1) {
        const [method, target, body, isIn] = change(`${changeFirst}-${round}`, await section());
        const gap = round % 7;
        const [answer, completion] = await Promise.all([
          delay(changeFirst ? 0 : gap).then(() => client.request(method, target, body)),
          delay(changeFirst ? gap : 0).then(() =>
            client.request('POST', `${sessionPath}/complete`),
          ),
        ]);
        assert.equal(completion.response.status, 200, `${name}: the session completes`);
        if (answer.response.ok) {
          seen.accepted += 1;
        } else {
          assert.equal(answer.response.status, 409, `${name}: ${JSON.stringify(answer.payload)}`);
          assert.equal(answer.payload.error.code, 'session_completed');
          seen.refused += 1;
        }
        if (isIn(await section()) !== answer.response.ok) {
          lost.push(`${name}, ${changeFirst ? 'change' : 'completion'} first, ${gap} ms`);
        }
        await client.post(`${sessionPath}/reopen`);
      }
    }
  }
  client.address = undefined;
  log(`completion race: ${JSON.stringify(seen)}, not matching the protocol: ${lost.length}`);
  assert.deepEqual(lost, [], 'the protocol holds exactly the accepted changes');
  assert.ok(seen.accepted > 0 && seen.refused > 0, 'both outcomes were exercised');

  // The completion begins while a change is being written, waits and includes it.
  const text = '<p>Записано во время завершения</p>';
  const completion = await withDatabase(databaseUrl, (prisma) =>
    prisma.$transaction(async (tx) => {
      const where = { id: session.payload.id };
      await tx.session.update({ where, data: { title: 'Правка' } });
      await tx.clause.update({ where: { id: clause.id }, data: { text } });
      const request = client.request('POST', `${sessionPath}/complete`);
      await delay(500);
      return { request };
    }),
  );
  assert.equal((await completion.request).response.status, 200);
  assert.equal((await section()).text, text);
  await client.delete(path);
}

async function checkCompletedProtocol(client, databaseUrl) {
  const { path, partners } = await createCase(client, 'Снимок протокола', [
    'Анна',
    'Борис',
    'Вера',
  ]);
  const session = await client.post(`${path}/sessions`, { kind: 'initial' }, 201);
  const sessionPath = `${path}/sessions/${session.payload.id}`;
  await client.post(`${sessionPath}/start`);
  const clauses = await client.get(`${sessionPath}/clauses`);
  const clausePath = (number) =>
    `${sessionPath}/clauses/${clauses.payload.find((c) => c.question.number === number).id}`;
  await client.patch(clausePath(1), { text: '<p>Договорились.</p>', status: 'agreed' });
  for (const partner of partners) {
    await client.put(`${clausePath(1)}/signoffs/${partner.id}`, { agreed: true });
  }
  await client.patch(clausePath(5), {
    structuredData: {
      shares: {
        mode: 'manual',
        allocations: [40, 30, 30].map((percent, i) => ({ partnerId: partners[i].id, percent })),
      },
    },
  });
  const protocol = async () => (await client.get(`${sessionPath}/agreement`)).payload;
  const sharesOf = (doc) => doc.sections.find((section) => section.number === 5).shares;

  const inProgress = await protocol();
  const completion = await client.post(`${sessionPath}/complete`);
  assert.equal(completion.payload.status, 'completed');
  assert.ok(!('protocol' in completion.payload), 'the snapshot stays out of the session');
  const completed = await protocol();
  assert.deepEqual(completed, {
    ...inProgress,
    sessionStatus: 'completed',
    assembledAt: completed.assembledAt,
  });
  assert.equal(completed.summary.fullyConfirmed, 1);
  assert.equal(sharesOf(completed).total, 100);

  await client.patch(`${path}/partners/${partners[0].id}`, { fullName: 'Анна Новая' });
  assert.deepEqual(await protocol(), completed, 'renaming a partner');
  await client.post(`${path}/partners/reorder`, { ids: partners.map((p) => p.id).reverse() });
  assert.deepEqual(await protocol(), completed, 'reordering the partners');
  await client.post(`${path}/partners`, { fullName: 'Глеб' }, 201);
  assert.deepEqual(await protocol(), completed, 'adding a partner');
  // What goes with a partner is known before the removal.
  const loss = async (id) => (await client.get(`${path}/partners/${id}/removal-impact`)).payload;
  assert.deepEqual(await loss(partners[2].id), { answers: 0, confirmations: 1, shares: [30] });
  await client.delete(`${path}/partners/${partners[2].id}`);
  assert.deepEqual(await protocol(), completed, 'removing a partner');

  // Back to work: assembled from what the case holds now, and stored anew.
  await client.post(`${sessionPath}/reopen`);
  const reopened = await protocol();
  assert.deepEqual(
    reopened.participants.map((participant) => participant.fullName),
    ['Борис', 'Анна Новая', 'Глеб'],
  );
  assert.equal(sharesOf(reopened).total, 70);
  assert.equal(reopened.summary.fullyConfirmed, 0);
  const twice = await Promise.all(
    [1, 2].map(() => client.request('POST', `${sessionPath}/complete`)),
  );
  assert.deepEqual(twice.map(({ response }) => response.status).sort(), [200, 409]);
  await client.patch(`${path}/partners/${partners[0].id}`, { fullName: 'Анна Третья' });
  const again = await protocol();
  assert.deepEqual(again.participants, reopened.participants);
  assert.deepEqual(again.sections, reopened.sections);

  // Every completion keeps its protocol; the newest is the default.
  const snapshots = (await client.get(`${sessionPath}/agreement/snapshots`)).payload;
  assert.equal(snapshots.length, 2);
  const [newest, first] = snapshots;
  assert.ok(newest.completedAt > first.completedAt);
  const stored = async (id) =>
    (await client.get(`${sessionPath}/agreement?snapshot=${id}`)).payload;
  assert.deepEqual(await stored(newest.id), again);
  assert.deepEqual(await stored(first.id), completed, 'the first protocol is as it was');
  const exported = await client.get(`${sessionPath}/agreement/export/docx?snapshot=${first.id}`);
  assert.equal(exported.response.status, 200);
  await client.get(`${sessionPath}/agreement?snapshot=${partners[0].id}`, 404);
  await client.get(`${sessionPath}/agreement?snapshot=wrong`, 400);
  await client.post(`${sessionPath}/reopen`);
  assert.deepEqual(await stored(newest.id), again, 'readable in a session back at work');
  assert.equal((await protocol()).sessionStatus, 'in_progress');
  await client.post(`${sessionPath}/complete`);

  // Completed before snapshots existed: assembled from the current data, as it was.
  await withDatabase(databaseUrl, (prisma) =>
    prisma.sessionProtocol.delete({ where: { sessionId: session.payload.id } }),
  );
  const withoutSnapshot = await protocol();
  assert.equal(withoutSnapshot.sessionStatus, 'completed');
  assert.equal(withoutSnapshot.participants[1].fullName, 'Анна Третья');
  await client.delete(path);
}

/**
 * A new version of the question texts leaves the questionnaires in progress
 * alone. Must run last: it turns the seeded set into an older version and seeds
 * the current one again, which is what an upgrade looks like to the API.
 */
async function checkQuestionnaireVersion(client, baseUrl, databaseUrl) {
  const anonymous = apiClient(baseUrl);
  const cabinetOf = async (path, partnerId) => {
    const { payload } = await client.get(`${path}/questionnaire`);
    const link = payload.partners.find((partner) => partner.partnerId === partnerId).link;
    return `/public/questionnaire/${link.replace('/q/', '')}`;
  };
  const idsOf = (cabinet) => cabinet.payload.questions.map((question) => question.id);

  const { path, partners } = await createCase(client, 'Старые вопросы', ['Анна', 'Борис']);
  const cabinetPaths = [];
  for (const [index, partner] of partners.entries()) {
    const cabinetPath = await cabinetOf(path, partner.id);
    cabinetPaths.push(cabinetPath);
    const { payload } = await anonymous.get(cabinetPath);
    await anonymous.patch(`${cabinetPath}/answers/${payload.questions[0].id}`, {
      importance: index === 0 ? 'high' : 'low',
      text: `Ответ ${index}`,
    });
  }
  const cabinetBefore = await anonymous.get(cabinetPaths[0]);
  const divergencesBefore = await client.get(`${path}/questionnaire/divergences`);
  assert.equal(divergencesBefore.payload.totals.strong, 1);

  await withDatabase(databaseUrl, async (prisma) => {
    await prisma.question.updateMany({ data: { questionSetVersion: 'e2e-previous' } });
    await prisma.partnership.updateMany({ data: { questionSetVersion: 'e2e-previous' } });
  });
  await run('pnpm', ['--filter', '@psa/api', 'db:seed'], { env: { DATABASE_URL: databaseUrl } });

  assert.deepEqual((await anonymous.get(cabinetPaths[0])).payload, cabinetBefore.payload);
  assert.deepEqual(
    (await client.get(`${path}/questionnaire/divergences`)).payload,
    divergencesBefore.payload,
  );
  const oldIds = idsOf(cabinetBefore);
  await anonymous.patch(`${cabinetPaths[0]}/answers/${oldIds[1]}`, { importance: 'high' });

  await client.post(`${path}/questionnaire/${partners[0].id}/rotate`);
  const rotated = await anonymous.get(await cabinetOf(path, partners[0].id));
  assert.deepEqual(idsOf(rotated), oldIds, 'a new link keeps the version');
  assert.equal(rotated.payload.marked, 2);

  const late = await client.post(`${path}/partners`, { fullName: 'Вера' }, 201);
  const lateCabinet = await anonymous.get(await cabinetOf(path, late.payload.id));
  assert.deepEqual(idsOf(lateCabinet), oldIds, 'one case, one question set');

  const fresh = await createCase(client, 'Новые вопросы', ['Глеб']);
  const freshCabinet = await anonymous.get(await cabinetOf(fresh.path, fresh.partners[0].id));
  assert.equal(freshCabinet.payload.questions.length, 30);
  assert.ok(!idsOf(freshCabinet).some((id) => oldIds.includes(id)));

  // Sessions still take the current set, whatever the questionnaire uses.
  const session = await client.post(`${path}/sessions`, { kind: 'initial' }, 201);
  const clauses = await client.get(`${path}/sessions/${session.payload.id}/clauses`);
  assert.deepEqual(
    clauses.payload.map((clause) => clause.questionId),
    idsOf(freshCabinet),
  );
  await client.delete(path);
  await client.delete(fresh.path);
}

async function runApiAssertions(baseUrl, databaseUrl) {
  const unauth = apiClient(baseUrl);
  await unauth.get('/health');
  await unauth.get('/health/db');
  await unauth.get('/partnerships', 401);

  await unauth.post(
    '/auth/register',
    { email: 'missing-code@example.test', password: 'Password123!', displayName: 'No Code' },
    403,
  );

  const userA = apiClient(baseUrl);
  const emailA = `w4-a-${Date.now()}@example.test`;
  await userA.post(
    '/auth/register',
    {
      email: emailA,
      password: 'Password123!',
      displayName: 'Architect A',
      registrationCode: AUTH_REGISTRATION_CODE,
    },
    201,
  );
  await userA.post('/auth/login', { email: emailA, password: 'Password123!' });
  const me = await userA.get('/auth/me');
  assert.equal(me.payload.email, emailA);

  // A session ended on the server is refused even if its cookie was kept.
  const statusWithCookie = async (cookie) =>
    (await fetch(`${baseUrl}/auth/me`, { headers: { cookie } })).status;
  const beforeChange = userA.jar.header();

  await userA.post(
    '/auth/change-password',
    { currentPassword: 'Password123!', newPassword: 'NewPassword123!' },
    204,
  );
  assert.equal(await statusWithCookie(beforeChange), 401);
  await userA.get('/auth/me');
  const oldPasswordClient = apiClient(baseUrl);
  await oldPasswordClient.post('/auth/login', { email: emailA, password: 'Password123!' }, 401);
  const newPasswordClient = apiClient(baseUrl);
  await newPasswordClient.post('/auth/login', { email: emailA, password: 'NewPassword123!' });
  const beforeLogout = newPasswordClient.jar.header();
  assert.equal(await statusWithCookie(beforeLogout), 200);
  await newPasswordClient.post('/auth/logout', undefined, 204);
  assert.equal(await statusWithCookie(beforeLogout), 401);
  await userA.get('/auth/me'); // logout ends only that one session

  const admin = apiClient(baseUrl);
  await admin.post('/auth/login', { email: AUTH_ADMIN_EMAIL, password: AUTH_ADMIN_PASSWORD });
  const accounts = await admin.get('/accounts');
  const userAAccount = accounts.payload.find((account) => account.email === emailA);
  assert.ok(userAAccount?.id);
  await admin.patch(`/accounts/${userAAccount.id}/password`, { password: 'ResetPassword123!' });
  await userA.get('/auth/me', 401);
  await userA.post('/auth/login', {
    email: emailA,
    password: 'ResetPassword123!',
  });
  log('waiting for auth throttle window before continuing login-heavy e2e checks');
  await delay(61_000);

  const csrfResponse = await fetch(`${baseUrl}/partnerships`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: userA.jar.header() },
    body: JSON.stringify({ name: 'CSRF should fail' }),
  });
  assert.equal(csrfResponse.status, 403);

  const created = await userA.post(
    '/partnerships',
    {
      name: 'W4 smoke partnership',
      notes: 'Created by committed e2e suite',
    },
    201,
  );
  const partnershipId = created.payload.id;

  const tooSmallPartnership = await userA.post(
    '/partnerships',
    { name: 'W4 start guard partnership' },
    201,
  );
  const tooSmallSession = await userA.post(
    `/partnerships/${tooSmallPartnership.payload.id}/sessions`,
    { kind: 'initial', title: 'Too small' },
    201,
  );
  await userA.post(
    `/partnerships/${tooSmallPartnership.payload.id}/sessions/${tooSmallSession.payload.id}/start`,
    undefined,
    409,
  );

  const userB = apiClient(baseUrl);
  const emailB = `w4-b-${Date.now()}@example.test`;
  await userB.post(
    '/auth/register',
    {
      email: emailB,
      password: 'Password123!',
      displayName: 'Architect B',
      registrationCode: AUTH_REGISTRATION_CODE,
    },
    201,
  );
  await userB.post('/auth/login', { email: emailB, password: 'Password123!' });
  await userB.get(`/partnerships/${partnershipId}`, 403);
  // An administrator manages accounts, not other people's cases.
  await admin.get(`/partnerships/${partnershipId}`, 403);
  await admin.get(`/partnerships/${partnershipId}/questionnaire/reactions`, 403);
  assert.deepEqual((await admin.get('/partnerships?status=all')).payload, []);

  const partners = [];
  for (const fullName of [
    'Анна Доля',
    'Борис Вклад',
    'Вера Операции',
    'Глеб Продажи',
    'Дарья Финансы',
  ]) {
    const partner = await userA.post(
      `/partnerships/${partnershipId}/partners`,
      { fullName, role: 'Партнёр' },
      201,
    );
    partners.push(partner.payload);
  }
  await userA.post(`/partnerships/${partnershipId}/partners`, { fullName: 'Шестой партнёр' }, 409);

  const reversedIds = partners.map((partner) => partner.id).reverse();
  const reordered = await userA.post(`/partnerships/${partnershipId}/partners/reorder`, {
    ids: reversedIds,
  });
  assert.deepEqual(
    reordered.payload.map((partner) => partner.id),
    reversedIds,
  );

  const session = await userA.post(
    `/partnerships/${partnershipId}/sessions`,
    { kind: 'initial', title: 'W4 e2e initial session' },
    201,
  );
  const sessionId = session.payload.id;
  const started = await userA.post(`/partnerships/${partnershipId}/sessions/${sessionId}/start`);
  assert.equal(started.payload.status, 'in_progress');

  const clauses = await userA.get(`/partnerships/${partnershipId}/sessions/${sessionId}/clauses`);
  assert.equal(clauses.payload.length, 30);
  const clause1 = clauses.payload[0];
  const clause2 = clauses.payload[1];
  const sharesClause = clauses.payload.find((clause) => clause.question.number === 5);
  const meaningClause = clauses.payload.find((clause) => clause.question.number === 6);
  assert.ok(clause1?.id);
  assert.ok(clause2?.id);
  assert.ok(sharesClause?.id);
  assert.ok(meaningClause?.id);

  await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}`,
    { status: 'agreed' },
    409,
  );
  const updatedClause = await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}`,
    {
      text: '<p><strong>Стороны согласовали общий принцип.</strong></p><script>bad()</script>',
      rationale: 'Зафиксировано на W4 e2e.',
      status: 'agreed',
    },
  );
  assert.equal(updatedClause.payload.status, 'agreed');
  assert.equal(
    updatedClause.payload.text,
    '<p><strong>Стороны согласовали общий принцип.</strong></p>',
  );

  await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause2.id}`,
    { status: 'not_applicable' },
    400,
  );
  const notApplicable = await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause2.id}`,
    { status: 'not_applicable', naReason: 'Не относится к демо-кейсу.' },
  );
  assert.equal(notApplicable.payload.status, 'not_applicable');
  assert.equal(notApplicable.payload.naReason, 'Не относится к демо-кейсу.');
  const leftNotApplicable = await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause2.id}`,
    { status: 'in_progress', text: '<p>Вернули блок в работу.</p>' },
  );
  assert.equal(leftNotApplicable.payload.naReason, null);

  const signoff = await userA.put(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}/signoffs/${partners[0].id}`,
    { agreed: true },
  );
  assert.equal(signoff.payload.agreed, true);
  assert.ok(signoff.payload.signedAt);
  // A confirmation covers one wording: it survives a rationale edit, not a text edit.
  const clause1Path = `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}`;
  const sameText = await userA.patch(clause1Path, { rationale: 'Уточнённое обоснование.' });
  assert.equal(sameText.payload.signoffs[0].agreed, true);
  const reworded = await userA.patch(clause1Path, { text: '<p>Другая формулировка.</p>' });
  assert.equal(reworded.payload.signoffs[0].agreed, false);
  assert.equal(reworded.payload.signoffs[0].signedAt, null);
  assert.equal(reworded.payload.status, 'agreed');
  // Rough notes keep the confirmations and stay out of the protocol.
  await userA.put(`${clause1Path}/signoffs/${partners[0].id}`, { agreed: true });
  const noted = await userA.patch(clause1Path, { notes: 'Черновик: спросить про долю.' });
  assert.equal(noted.payload.notes, 'Черновик: спросить про долю.');
  assert.equal(noted.payload.signoffs[0].agreed, true);
  const withNotes = await userA.get(
    `/partnerships/${partnershipId}/sessions/${sessionId}/agreement`,
  );
  assert.ok(!JSON.stringify(withNotes.payload).includes('спросить про долю'));
  await userA.patch(clause1Path, { text: updatedClause.payload.text });

  const savedVersion = await userA.post(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}/versions`,
    { note: 'W4 explicit snapshot' },
    201,
  );
  const versions = await userA.get(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}/versions`,
  );
  assert.ok(versions.payload.some((version) => version.id === savedVersion.payload.id));

  await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${sharesClause.id}`,
    {
      structuredData: {
        shares: {
          mode: 'manual',
          allocations: [
            { partnerId: partners[0].id, percent: 40 },
            { partnerId: partners[1].id, percent: 30 },
            { partnerId: partners[2].id, percent: 30 },
          ],
        },
      },
    },
  );
  await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${sharesClause.id}`,
    {
      structuredData: {
        shares: {
          mode: 'manual',
          allocations: [{ partnerId: partners[0].id, percent: 120 }],
        },
      },
    },
    400,
  );
  await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${sharesClause.id}`,
    { structuredData: { extra: true } },
    400,
  );
  await userA.patch(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${meaningClause.id}`,
    {
      structuredData: {
        meaning: { voting: true, profit: true, ownership: true, losses: false },
      },
    },
  );

  const sharesPath = `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${sharesClause.id}`;
  const sharesVersion = await userA.post(`${sharesPath}/versions`, {}, 201);
  await userA.patch(sharesPath, {
    structuredData: {
      shares: { mode: 'manual', allocations: [{ partnerId: partners[0].id, percent: 99 }] },
    },
  });
  const sharesRestored = await userA.post(
    `${sharesPath}/versions/${sharesVersion.payload.id}/restore`,
  );
  assert.deepEqual(
    sharesRestored.payload.structuredData.shares.allocations.map((a) => a.percent),
    [40, 30, 30],
  );

  const restored = await userA.post(
    `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause1.id}/versions/${savedVersion.payload.id}/restore`,
  );
  assert.equal(restored.payload.text, '<p><strong>Стороны согласовали общий принцип.</strong></p>');

  const agreement = await userA.get(
    `/partnerships/${partnershipId}/sessions/${sessionId}/agreement`,
  );
  assert.equal(agreement.payload.sections.length, 30);
  assert.equal(agreement.payload.summary.total, 30);
  assert.equal(
    agreement.payload.sections.find((section) => section.number === 5).shares.total,
    100,
  );

  // Two tabs with the same block: the older one is refused, not merged.
  const clause2Path = `/partnerships/${partnershipId}/sessions/${sessionId}/clauses/${clause2.id}`;
  const loaded = await userA.get(`/partnerships/${partnershipId}/sessions/${sessionId}/clauses`);
  const expectedUpdatedAt = loaded.payload[1].updatedAt;
  await userA.patch(clause2Path, { text: '<p>Вкладка 1</p>', expectedUpdatedAt });
  const stale = await userA.patch(
    clause2Path,
    { text: '<p>Вкладка 2</p>', expectedUpdatedAt },
    409,
  );
  assert.equal(stale.payload.error.code, 'clause_changed');
  await userA.patch(clause2Path, { text: '<p>Вкладка 1</p>', expectedUpdatedAt }); // a repeat

  // What is wrong with the request is a 4xx.
  await userA.get('/partnerships/not-a-uuid', 404);
  await userA.patch(clause2Path, { text: `<p>${'щ'.repeat(49_000)}</p>\0` });
  await userA.patch(clause2Path, { text: 'щ'.repeat(600_000) }, 413);
  await userA.patch(
    clause2Path,
    {
      structuredData: {
        shares: { mode: 'manual', allocations: [{ partnerId: sessionId, percent: 1 }] },
      },
    },
    400,
  );

  // The cap of five holds for simultaneous requests too.
  const race = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      userA.request('POST', `/partnerships/${tooSmallPartnership.payload.id}/partners`, {
        fullName: `Гонка ${i}`,
      }),
    ),
  );
  assert.equal(race.filter(({ response }) => response.status === 201).length, 5);
  assert.equal(race.filter(({ response }) => response.status === 409).length, 3);

  // A completed session and an archived case are read-only until reopened.
  await userA.post(`/partnerships/${partnershipId}/sessions/${sessionId}/complete`);
  const locked = await userA.patch(clause2Path, { rationale: 'поздно' }, 409);
  assert.equal(locked.payload.error.code, 'session_completed');
  await userA.get(`/partnerships/${partnershipId}/sessions/${sessionId}/clauses`);
  await userA.post(`/partnerships/${partnershipId}/sessions/${sessionId}/reopen`);
  await userA.patch(clause2Path, { rationale: 'снова можно' });
  await userA.post(`/partnerships/${partnershipId}/archive`);
  await userA.patch(clause2Path, { rationale: 'в архиве' }, 409);
  await userA.patch(`/partnerships/${partnershipId}`, { notes: 'в архиве' }, 409);
  await userB.post(`/partnerships/${partnershipId}/partners`, { fullName: 'Чужой' }, 403);
  await userA.post(`/partnerships/${partnershipId}/restore`);

  const demo = apiClient(baseUrl);
  await demo.post('/auth/login', {
    email: DEMO_ARCHITECT_EMAIL,
    password: DEMO_ARCHITECT_PASSWORD,
  });
  const demoPartnerships = await demo.get('/partnerships');
  assert.equal(demoPartnerships.payload.length, 1);
  const demoPartnership = demoPartnerships.payload[0];
  assert.match(demoPartnership.name, /Кофейня/);
  const demoSessions = await demo.get(`/partnerships/${demoPartnership.id}/sessions`);
  assert.equal(demoSessions.payload.length, 1);
  const demoClauses = await demo.get(
    `/partnerships/${demoPartnership.id}/sessions/${demoSessions.payload[0].id}/clauses`,
  );
  assert.equal(demoClauses.payload.length, 30);
  assert.equal(demoClauses.payload.filter((clause) => clause.status === 'agreed').length, 24);

  // D9: compatibility-test result imports (ПЕСП).
  const junkUpload = await userA.postFile(
    `/partnerships/${partnershipId}/test-imports`,
    { name: 'отчёт.pdf', type: 'application/pdf', content: '%PDF-1.4 not really a report' },
    201,
  );
  assert.equal(junkUpload.payload.status, 'received');
  assert.equal(junkUpload.payload.fileName, 'отчёт.pdf');
  assert.equal(junkUpload.payload.payload, null);
  const pespUpload = await userA.postFile(
    `/partnerships/${partnershipId}/test-imports`,
    {
      name: 'pesp.json',
      type: 'application/json',
      content: JSON.stringify({
        format: 'psa-pesp-v0',
        partners: ['А', 'Б'],
        score: 72,
        level: 'B',
        constructs: [
          { code: 'risk_attitude', name: 'Отношение к рискам', zone: 'red', values: [30, 85] },
        ],
      }),
    },
    201,
  );
  assert.equal(pespUpload.payload.status, 'parsed');
  assert.equal(pespUpload.payload.payload.score, 72);
  assert.equal(pespUpload.payload.payload.source, 'file');
  const importsList = await userA.get(`/partnerships/${partnershipId}/test-imports`);
  assert.equal(importsList.payload.length, 2);
  assert.ok(!('data' in importsList.payload[0]), 'raw file bytes must not be returned');
  await userB.get(`/partnerships/${partnershipId}/test-imports`, 403);
  const zoned = await userA.patch(
    `/partnerships/${partnershipId}/test-imports/${junkUpload.payload.id}/zones`,
    { constructs: [{ code: 'stress_inner', name: 'Стресс внутри', zone: 'yellow' }] },
  );
  assert.equal(zoned.payload.payload.source, 'manual');
  assert.equal(zoned.payload.payload.constructs.length, 1);
  await userA.post(`/partnerships/${partnershipId}/test-imports`, undefined, 400);
  await userA.delete(`/partnerships/${partnershipId}/test-imports/${junkUpload.payload.id}`);
  const importsAfterDelete = await userA.get(`/partnerships/${partnershipId}/test-imports`);
  assert.equal(importsAfterDelete.payload.length, 1);

  // D10: partner cabinets — secret-link questionnaire (ADR 0004).
  const readiness = await userA.get(`/partnerships/${partnershipId}/questionnaire`);
  assert.equal(readiness.payload.partners.length, partners.length);
  assert.equal(readiness.payload.incomplete, true);
  const firstPartner = readiness.payload.partners[0];
  assert.match(firstPartner.link, /^\/q\/[A-Za-z0-9_-]{43}$/);
  assert.equal(firstPartner.status, 'sent');
  await userB.get(`/partnerships/${partnershipId}/questionnaire`, 403);

  const cabinetToken = firstPartner.link.replace('/q/', '');
  const anonymous = apiClient(baseUrl);
  const cabinet = await anonymous.get(`/public/questionnaire/${cabinetToken}`);
  assert.equal(cabinet.payload.partnerName, firstPartner.fullName);
  assert.equal(cabinet.payload.questions.length, 30);
  assert.equal(cabinet.payload.status, 'opened');
  await anonymous.get('/public/questionnaire/not-a-real-token', 404);

  const firstQuestionId = cabinet.payload.questions[0].id;
  const marked = await anonymous.patch(
    `/public/questionnaire/${cabinetToken}/answers/${firstQuestionId}`,
    { importance: 'high', text: '  Мой вариант  ' },
  );
  assert.equal(marked.payload.marked, 1);
  assert.equal(marked.payload.answered, 1);
  assert.equal(marked.payload.questions[0].text, 'Мой вариант');
  await anonymous.patch(
    `/public/questionnaire/${cabinetToken}/answers/${randomUUID()}`,
    { importance: 'high' },
    404,
  );
  const submitted = await anonymous.post(`/public/questionnaire/${cabinetToken}/submit`, undefined);
  assert.equal(submitted.payload.status, 'submitted');

  const reactions = await userA.get(`/partnerships/${partnershipId}/questionnaire/reactions`);
  assert.equal(reactions.payload.length, 1);
  assert.equal(reactions.payload[0].importance, 'high');
  assert.equal(reactions.payload[0].questionNumber, 1);
  assert.equal(reactions.payload[0].partnerName, firstPartner.fullName);
  await userB.get(`/partnerships/${partnershipId}/questionnaire/reactions`, 403);

  // D11: divergence summary (FR-11.4) over the answers just submitted.
  const divergences = await userA.get(`/partnerships/${partnershipId}/questionnaire/divergences`);
  assert.equal(divergences.payload.partners.length, partners.length);
  assert.equal(divergences.payload.questions.length, 30);
  const firstBlock = divergences.payload.questions.find((question) => question.number === 1);
  // Only one partner has answered so far — no divergence may be claimed.
  assert.equal(firstBlock.level, 'insufficient');
  assert.equal(firstBlock.respondents, 1);
  assert.equal(firstBlock.marks.length, partners.length);
  assert.equal(divergences.payload.totals.respondingPartners, 1);
  await userB.get(`/partnerships/${partnershipId}/questionnaire/divergences`, 403);

  // A second partner marking the same block «не важно» makes it a strong one.
  const secondPartner = readiness.payload.partners[1];
  const secondToken = secondPartner.link.replace('/q/', '');
  const secondCabinet = await anonymous.get(`/public/questionnaire/${secondToken}`);
  await anonymous.patch(
    `/public/questionnaire/${secondToken}/answers/${secondCabinet.payload.questions[0].id}`,
    { importance: 'low', text: 'Другая позиция' },
  );
  const afterSecond = await userA.get(`/partnerships/${partnershipId}/questionnaire/divergences`);
  const strongBlock = afterSecond.payload.questions.find((question) => question.number === 1);
  assert.equal(strongBlock.level, 'strong');
  assert.equal(strongBlock.spread, 2);
  assert.equal(strongBlock.hasTexts, true);
  assert.equal(afterSecond.payload.totals.strong, 1);

  const rotated = await userA.post(
    `/partnerships/${partnershipId}/questionnaire/${firstPartner.partnerId}/rotate`,
    undefined,
  );
  assert.notEqual(rotated.payload.link, firstPartner.link);
  await anonymous.get(`/public/questionnaire/${cabinetToken}`, 404);
  const rotatedCabinet = await anonymous.get(
    `/public/questionnaire/${rotated.payload.link.replace('/q/', '')}`,
  );
  // Rotating the link keeps the answers already given.
  assert.equal(rotatedCabinet.payload.marked, 1);

  await userA.delete(`/partnerships/${partnershipId}`);
  await userA.delete(`/partnerships/${tooSmallPartnership.payload.id}`);
  await userA.get(`/partnerships/${partnershipId}`, 404);

  await checkCompletionRace(userA, databaseUrl);
  await checkCompletedProtocol(userA, databaseUrl);
  await checkQuestionnaireVersion(userA, baseUrl, databaseUrl);
}

async function main() {
  const dbPort = await freePort();
  const apiPort = await freePort();
  const db = await databaseDriver(dbPort);
  const databaseUrl = `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:${dbPort}/${POSTGRES_DB}`;
  let apiProcess;

  try {
    log(`using database driver: ${db.name}`);
    await db.up(dbPort);
    await db.wait(dbPort);

    await run('pnpm', ['--filter', '@psa/api', 'db:deploy'], {
      env: { DATABASE_URL: databaseUrl },
    });
    await run('pnpm', ['--filter', '@psa/api', 'db:seed'], {
      env: { DATABASE_URL: databaseUrl },
    });
    await runExpectFailure('pnpm', ['--filter', '@psa/api', 'db:seed:demo'], {
      env: { DATABASE_URL: databaseUrl, DEMO_ARCHITECT_PASSWORD: '' },
    });
    for (let i = 0; i < 2; i += 1) {
      await run('pnpm', ['--filter', '@psa/api', 'db:seed:demo'], {
        env: {
          DATABASE_URL: databaseUrl,
          DEMO_ARCHITECT_EMAIL,
          DEMO_ARCHITECT_PASSWORD,
        },
      });
    }
    if (process.env.PSA_E2E_SKIP_API_BUILD !== '1') {
      await run('pnpm', ['--filter', '@psa/api', 'build'], {
        env: { DATABASE_URL: databaseUrl, AUTH_JWT_SECRET },
      });
    }

    log(`starting API on 127.0.0.1:${apiPort}`);
    // Not through pnpm: a signal would stop pnpm and leave the API running.
    apiProcess = spawn(process.execPath, ['dist/main.js'], {
      cwd: `${ROOT}/apps/api`,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(apiPort),
        DATABASE_URL: databaseUrl,
        AUTH_JWT_SECRET,
        AUTH_COOKIE_SECURE: 'false',
        AUTH_REGISTRATION_CODE,
        AUTH_ADMIN_EMAIL,
        AUTH_ADMIN_PASSWORD,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProcess.stdout.on('data', (chunk) => process.stdout.write(chunk));
    apiProcess.stderr.on('data', (chunk) => process.stderr.write(chunk));
    apiProcess.on('exit', (code) => {
      if (code !== null && code !== 0) {
        console.error(`[e2e] API exited with code ${code}`);
      }
    });

    const baseUrl = `http://127.0.0.1:${apiPort}`;
    await waitFor(async () => {
      const response = await fetch(`${baseUrl}/health`);
      return response.status === 200;
    }, 'API health');
    await runApiAssertions(baseUrl, databaseUrl);
    log('all assertions passed');
  } finally {
    if (apiProcess && !apiProcess.killed) {
      apiProcess.kill('SIGTERM');
      await delay(500);
      if (!apiProcess.killed) {
        apiProcess.kill('SIGKILL');
      }
    }
    await db.down(dbPort).catch((error) => {
      console.error(`[e2e] cleanup failed: ${error.message}`);
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
