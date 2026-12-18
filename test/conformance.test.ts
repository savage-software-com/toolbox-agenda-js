// scripts/conformance.mjs, the scenario toolbox-dev runs with every client,
// run here against the fake Agenda over HTTP.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { root } from './contract.js';
import { DAY, FakeAgenda, SECRET_KEY } from './fake-agenda.js';

/** Runs the scenario against fake: its exit code, stdout and stderr. */
async function conformance(fake: FakeAgenda, env: Record<string, string> = {}) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);

    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      // As a fetch in Node sends them: the client's own spelling.
      const spelled = ['Authorization', 'Accept-Language', 'Agenda-Booking', 'Content-Type'].find(
        (h) => h.toLowerCase() === name,
      );
      if (typeof value === 'string') headers[spelled ?? name] = value;
    }

    const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : undefined;
    const init: RequestInit = { method: req.method ?? 'GET', headers };
    if (body !== undefined) init.body = body;

    const answer = await fake.fetch(`http://agenda.test${req.url}`, init);
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(await answer.text());
  });

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;

  try {
    const child = spawn(process.execPath, [fileURLToPath(new URL('scripts/conformance.mjs', root))], {
      env: {
        ...process.env,
        AGENDA_API: `http://127.0.0.1:${port}/api/v1/booking`,
        AGENDA_KEY: SECRET_KEY,
        AGENDA_DAY: DAY,
        AGENDA_EMAIL: 'conformance@example.com',
        ...env,
      },
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });

    const code = await new Promise<number | null>((done) => child.on('close', done));
    return { code, stdout, stderr };
  } finally {
    server.close();
  }
}

test('the conformance scenario prints its one line of JSON', async () => {
  const fake = new FakeAgenda();
  const { code, stdout, stderr } = await conformance(fake);

  assert.equal(code, 0, stderr);
  assert.equal(stdout.trim().split('\n').length, 1);
  assert.deepEqual(JSON.parse(stdout), {
    client: 'js',
    service: 'Taglio',
    booked: '09:00',
    taken: true,
    next: 2,
    current: '09:00',
    moved: '09:30',
    invalid: 'Non tutto va bene.',
    status: 'cancelled',
  });
  assert.deepEqual(fake.problems, []);
});

test('the conformance scenario fails with exit 1 and nothing on stdout', async () => {
  const fake = new FakeAgenda();
  const { code, stdout, stderr } = await conformance(fake, { AGENDA_KEY: 'agenda_sk_wrong' });

  assert.equal(code, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /conformance js/);
});
