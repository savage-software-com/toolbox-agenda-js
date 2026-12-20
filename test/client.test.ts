import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import {
  AgendaBooking,
  AgendaError,
  DEFAULT_BASE_URL,
  type ErrorCode,
  isAgendaError,
  type Language,
} from '../src/index.js';
import { BASE, DAY, FakeAgenda, PUBLIC_KEY, SECRET_KEY } from './fake-agenda.js';

let fake: FakeAgenda;

function client(options: { key?: string; language?: Language } = {}) {
  fake = new FakeAgenda();
  const agenda = new AgendaBooking({
    key: options.key ?? PUBLIC_KEY,
    baseUrl: `${BASE}/`,
    fetch: fake.fetch,
    ...(options.language ? { language: options.language } : {}),
  });
  return agenda;
}

// Every request the tests send, and every answer they get, holds to openapi.json.
afterEach(() => {
  assert.deepEqual(fake?.problems ?? [], []);
});

/** Whether err is an AgendaError with status and code. */
function refusal(status: number, code: ErrorCode) {
  return (err: unknown) => {
    assert.ok(err instanceof AgendaError, `not an AgendaError: ${String(err)}`);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    assert.ok(err.message.length > 0);
    return true;
  };
}

test('services: the team and its services, with the key and in the language asked', async () => {
  const agenda = client({ language: 'en' });

  const { team, services } = await agenda.services();
  assert.equal(team.change_hours, 24);
  assert.equal(services[1]?.name, 'Haircut');
  assert.deepEqual(services[1]?.price, { amount: '32.00', currency: 'EUR' });
  assert.equal(services[0]?.price, null);

  const sent = fake.sent[0];
  assert.equal(sent?.method, 'GET');
  assert.equal(sent?.url.origin + sent?.url.pathname, `${BASE}/services`);
  assert.equal(sent?.headers.Authorization, `Bearer ${PUBLIC_KEY}`);
  assert.equal(sent?.url.searchParams.get('lang'), 'en');
  assert.equal(sent?.headers['Accept-Language'], 'en');
  assert.equal(sent?.headers['Agenda-Booking'], undefined);
});

test('the language of a call goes over the client own; without one, none is sent', async () => {
  const agenda = client({ language: 'en' });
  assert.equal((await agenda.services({ language: 'it' })).services[1]?.name, 'Taglio');
  assert.equal(fake.sent[0]?.url.searchParams.get('lang'), 'it');
  assert.equal(fake.sent[0]?.headers['Accept-Language'], 'it');

  // A team with Danish customers: any language of the team, such as da.
  assert.equal((await agenda.services({ language: 'da' })).services[1]?.name, 'Herreklip');
  assert.equal(fake.sent[1]?.url.searchParams.get('lang'), 'da');
  assert.equal(fake.sent[1]?.headers['Accept-Language'], 'da');

  const plain = client();
  assert.equal((await plain.services()).services[1]?.name, 'Knippen');
  assert.equal(fake.sent[0]?.url.search, '');
  assert.equal(fake.sent[0]?.headers['Accept-Language'], undefined);
});

test('times: the query of service, person, from, days and lang', async () => {
  const agenda = client();

  const all = await agenda.times({ service: 'svc_cut' });
  assert.equal(all.length, 6);
  assert.equal(fake.sent[0]?.url.search, '?service=svc_cut');

  const anna = await agenda.times({ service: 'svc_cut', person: 'per_anna', from: DAY, days: 1, language: 'it' });
  assert.ok(anna.every((t) => t.person === 'per_anna'));
  assert.deepEqual(Object.fromEntries(fake.sent[1]?.url.searchParams ?? []), {
    service: 'svc_cut',
    person: 'per_anna',
    from: DAY,
    days: '1',
    lang: 'it',
  });
});

test('book: the appointment and its code; appointment, move and cancel send the code', async () => {
  const agenda = client({ key: SECRET_KEY });
  const [first, second] = await agenda.times({ service: 'svc_cut', person: 'per_bo' });
  assert.ok(first && second);

  const booked = await agenda.book({
    service: 'svc_cut',
    person: first.person,
    start: new Date(first.start),
    name: 'Femke',
    email: 'femke@example.com',
    phone: '06 12345678',
  });
  assert.equal(booked.appointment.status, 'booked');
  assert.equal(booked.appointment.time, first.time);
  assert.ok(booked.code);

  const post = fake.sent[1];
  assert.equal(post?.method, 'POST');
  assert.equal(post?.headers['Content-Type'], 'application/json');
  assert.deepEqual(post?.body, {
    service: 'svc_cut',
    person: 'per_bo',
    start: new Date(first.start).toISOString(),
    name: 'Femke',
    email: 'femke@example.com',
    phone: '06 12345678',
  });

  const current = await agenda.appointment(booked.code);
  assert.equal(current.id, booked.appointment.id);
  assert.equal(fake.sent[2]?.headers['Agenda-Booking'], booked.code);

  const moved = await agenda.move(booked.code, second.start, { language: 'en' });
  assert.equal(moved.time, second.time);
  assert.equal(fake.sent[3]?.method, 'PUT');
  assert.equal(fake.sent[3]?.headers['Agenda-Booking'], booked.code);
  assert.deepEqual(fake.sent[3]?.body, { start: second.start });
  assert.equal(fake.sent[3]?.url.searchParams.get('lang'), 'en');

  const cancelled = await agenda.cancel(booked.code);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(fake.sent[4]?.method, 'DELETE');
  assert.equal(fake.sent[4]?.headers['Agenda-Booking'], booked.code);
  assert.equal(fake.sent[4]?.body, undefined);
});

test('taken: a time just booked, with the next free times', async () => {
  const agenda = client();
  const [time] = await agenda.times({ service: 'svc_cut' });
  assert.ok(time);
  const input = { service: 'svc_cut', person: time.person, start: time.start, name: 'A', email: 'a@example.com' };
  const { code } = await agenda.book(input);

  await assert.rejects(agenda.book(input), (err: unknown) => {
    refusal(409, 'taken')(err);
    const e = err as AgendaError;
    assert.ok(e.next.length > 0);
    assert.ok(e.next.every((t) => t.start !== time.start || t.person !== time.person));
    assert.deepEqual(e.toProblem().next, [...e.next]);
    return true;
  });

  await assert.rejects(agenda.move(code, time.start.replace('09:00', '08:00')), refusal(409, 'taken'));
});

test('invalid: per field what is wrong, in the language asked', async () => {
  const agenda = client();
  const input = { service: 'svc_cut', person: 'per_anna', start: `${DAY}T09:00:00+01:00`, name: 'A', email: 'nope' };

  await assert.rejects(agenda.book(input, { language: 'it' }), (err: unknown) => {
    refusal(422, 'invalid')(err);
    const e = err as AgendaError;
    assert.equal(e.message, 'Non tutto va bene.');
    assert.deepEqual(e.fields, { email: 'Un indirizzo email.' });
    assert.deepEqual(e.toProblem(), { error: 'invalid', message: e.message, fields: { email: 'Un indirizzo email.' } });
    return true;
  });
});

test('too_late and cancelled, for moving and cancelling', async () => {
  const agenda = client();
  const [time, other] = await agenda.times({ service: 'svc_cut', person: 'per_anna' });
  assert.ok(time && other);
  const { code } = await agenda.book({
    service: 'svc_cut',
    person: time.person,
    start: time.start,
    name: 'A',
    email: 'a@b.nl',
  });

  fake.tooLate = true;
  await assert.rejects(agenda.move(code, other.start), refusal(409, 'too_late'));
  await assert.rejects(agenda.cancel(code), refusal(409, 'too_late'));

  fake.tooLate = false;
  await agenda.cancel(code);
  await assert.rejects(agenda.cancel(code), refusal(409, 'cancelled'));
  await assert.rejects(agenda.move(code, other.start), refusal(409, 'cancelled'));
});

test('not_found: an unknown service or code', async () => {
  const agenda = client();
  await assert.rejects(agenda.times({ service: 'svc_gone' }), refusal(404, 'not_found'));
  await assert.rejects(agenda.appointment('code_gone'), refusal(404, 'not_found'));
  await assert.rejects(agenda.move('code_gone', `${DAY}T09:00:00+01:00`), refusal(404, 'not_found'));
  await assert.rejects(agenda.cancel('code_gone'), refusal(404, 'not_found'));
});

test('bad_key: a wrong key is 401', async () => {
  const agenda = client({ key: 'agenda_pk_wrong' });
  await assert.rejects(agenda.services(), refusal(401, 'bad_key'));
});

// The refusals a fake cannot bring about from Node: from a browser, a
// team that stopped, Agenda in trouble.
for (const [status, code] of [
  [403, 'origin'],
  [403, 'secret_in_browser'],
  [403, 'off'],
  [403, 'ended'],
  [400, 'bad_json'],
  [500, 'failed'],
] as const) {
  test(`${code}: ${status}`, async () => {
    const agenda = client();
    fake.forced.push({ status, problem: { error: code, message: `${code}.` } });
    const call = status === 400 ? agenda.move('c', `${DAY}T09:00:00+01:00`) : agenda.services();
    await assert.rejects(call, refusal(status, code));
    assert.ok(isAgendaError(await call.catch((e: unknown) => e), code));
  });
}

test('too_many: says when to try again', async () => {
  const agenda = client();
  fake.forced.push({
    status: 429,
    problem: { error: 'too_many', message: 'Later.' },
    headers: { 'Retry-After': '60' },
  });
  await assert.rejects(agenda.services(), (err: unknown) => {
    refusal(429, 'too_many')(err);
    assert.equal((err as AgendaError).retryAfter, 60);
    return true;
  });
});

test('an answer that is no problem of the API is an AgendaError without code', async () => {
  const agenda = new AgendaBooking({
    key: PUBLIC_KEY,
    fetch: (async () => new Response('Bad Gateway', { status: 502 })) as typeof fetch,
  });
  await assert.rejects(agenda.services(), (err: unknown) => {
    assert.ok(err instanceof AgendaError);
    assert.equal(err.status, 502);
    assert.equal(err.code, '');
    assert.equal(err.message, 'Bad Gateway');
    assert.equal(isAgendaError(err), true);
    assert.equal(isAgendaError(err, 'failed'), false);
    return true;
  });
});

test('the default address, and a client needs a key', async () => {
  let url = '';
  const agenda = new AgendaBooking({
    key: PUBLIC_KEY,
    fetch: (async (input: string) => {
      url = input;
      return new Response(JSON.stringify({ times: [] }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  await agenda.times({ service: 's 1' });
  assert.equal(url, `${DEFAULT_BASE_URL}/times?service=s+1`);

  assert.throws(() => new AgendaBooking({ key: '' }), TypeError);
});

test('a secret key in a browser is refused before it leaves', () => {
  const global = globalThis as { document?: unknown };
  global.document = {};
  try {
    assert.throws(() => new AgendaBooking({ key: SECRET_KEY }), /never in a browser/);
    assert.doesNotThrow(() => new AgendaBooking({ key: PUBLIC_KEY }));
  } finally {
    delete global.document;
  }
});
