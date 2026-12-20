import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { AgendaBooking, CODE_HEADER, DEFAULT_BASE_URL, ERROR_CODES, LANGUAGES } from '../src/index.js';
import { checkAnswer, checkRequest, contract, operations, resolve, root } from './contract.js';

/** The client's method for each operation of the contract. */
const methods = {
  listServices: 'services',
  listTimes: 'times',
  bookAppointment: 'book',
  getAppointment: 'appointment',
  moveAppointment: 'move',
  cancelAppointment: 'cancel',
} as const satisfies Record<string, keyof AgendaBooking>;

// Agenda's repository next to this one: AGENDA_REPO, or the worktree of E24.
const agenda = process.env.AGENDA_REPO ?? new URL('../agenda-wt-e22/', root).pathname;
const upstream = `${agenda.replace(/\/$/, '')}/api/openapi.json`;

test('openapi.json is Agenda own, byte for byte', { skip: !existsSync(upstream) && `no ${upstream}` }, () => {
  const ours = readFileSync(new URL('openapi.json', root));
  assert.ok(ours.equals(readFileSync(upstream)), `openapi.json differs from ${upstream}: npm run sync -- ${agenda}`);
});

test('every operation of the contract has a method of AgendaBooking', () => {
  const ids = operations().map((o) => o.operation.operationId);
  assert.deepEqual(ids.sort(), Object.keys(methods).sort());

  for (const id of ids) {
    const name = methods[id as keyof typeof methods];
    assert.equal(typeof AgendaBooking.prototype[name], 'function', `${id}: no method ${name}`);
  }
});

test('the error codes are those of openapi.json', () => {
  const codes = resolve(contract.components.schemas.Problem)?.properties?.error?.enum as string[];
  assert.deepEqual([...ERROR_CODES].sort(), [...codes].sort());
});

test('the languages, the code header and the address are those of openapi.json', () => {
  for (const { operation } of operations()) {
    const lang = operation.parameters?.find((p) => p.name === 'lang');
    // Any language of the team, such as da; Agenda's own messages in LANGUAGES.
    assert.equal(lang?.schema?.enum, undefined, `${operation.operationId}: lang`);
    assert.equal(lang?.schema?.pattern, '^[a-z]{2,3}$', `${operation.operationId}: lang`);
  }
  assert.deepEqual([...LANGUAGES], ['nl', 'en', 'it']);

  const code = operations()
    .filter((o) => o.path === '/appointments/current')
    .map((o) => o.operation.parameters?.find((p) => p.in === 'header')?.name);
  assert.deepEqual(code, [CODE_HEADER, CODE_HEADER, CODE_HEADER]);

  assert.equal(contract.servers[0]?.url, DEFAULT_BASE_URL);
});

test('the check of the contract finds what does not hold to it', () => {
  const url = new URL('http://x/times?service=s&days=99&lang=Deutsch&extra=1');
  const problems = checkRequest('GET', url, {}, undefined);
  assert.equal(problems.length, 4, problems.join('\n'));

  const move = checkRequest('PUT', new URL('http://x/appointments/current'), { Authorization: 'Bearer k' }, '{}');
  assert.equal(move.length, 3, move.join('\n'));

  const answer = JSON.stringify({ appointment: { id: 'a', status: 'gone' } });
  assert.ok(checkAnswer('GET', '/appointments/current', 200, 'application/json', answer).length > 5);
  assert.equal(checkAnswer('GET', '/services', 418, 'application/json', '{}').length, 1);
});
