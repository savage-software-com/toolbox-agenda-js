# @savage-software/toolbox-agenda

The JavaScript and TypeScript client of the booking API of
[Agenda](https://agenda.savage-software.com), the planning tool of the
Savage Software Toolbox: the team's services with who does them, the free
times, booking, and the customer's own appointment, which they move or
cancel through the code of its link. No dependencies: it uses `fetch`.

## Keys

The team makes its keys in Agenda (Afspraken › Op je eigen site):

- `agenda_pk_…`, the **public key**, works only in a browser, on one of the
  sites the team added there. It does what a customer does, and never reads
  anyone else's appointment.
- `agenda_sk_…`, the **secret key**, works only from a server. Never put it
  in a page; the client refuses it in a browser, and Agenda refuses it from
  one (`secret_in_browser`): revoke it and make a new one.

## The client

```js
import { AgendaBooking } from '@savage-software/toolbox-agenda';

const agenda = new AgendaBooking({ key: 'agenda_pk_…', language: 'nl' });

const { team, services } = await agenda.services();
const service = services[0];

const times = await agenda.times({ service: service.id, from: '2027-01-04', days: 7 });
const time = times[0];

const { appointment, code } = await agenda.book({
  service: service.id,
  person: time.person,
  start: time.start,
  name: 'Femke Visser',
  email: 'femke@example.com',
  phone: '06 12345678',
});
```

The customer gets a confirmation by mail, with the link to their own
appointment. Keep `code` for them: Agenda keeps only its hash. With it:

```js
await agenda.appointment(code);
await agenda.move(code, otherTime.start); // the same person, another free time
await agenda.cancel(code);
```

| Method                                             | What                                                      |
| -------------------------------------------------- | --------------------------------------------------------- |
| `services({ language })`                           | The team, and its services with their people              |
| `times({ service, person, from, days, language })` | The free times, by start; a time may come once per person |
| `book(input, { language })`                        | Books a free time: `{ appointment, code }`                |
| `appointment(code, { language })`                  | The customer's own appointment                            |
| `move(code, start, { language })`                  | Moves it, until the team's `change_hours` before          |
| `cancel(code, { language })`                       | Cancels it; the time is free again                        |

`start` is an RFC 3339 time, or a `Date`. Days are `YYYY-MM-DD` in the
team's time (Europe/Amsterdam). The options of the constructor are `key`,
`baseUrl` (`https://agenda.savage-software.com/api/v1/booking` by default),
`language` and `fetch`.

## Languages

Ask for any language of the team, such as `da`: the language of the call,
or else that of the client. The names of services come in it when the team
has it (chosen at Account), otherwise in the team's main language. Agenda's
own messages come in `nl`, `en` or `it`, otherwise in the team's language.
The client sends it as `lang` (and `Accept-Language`).

## Errors

A request Agenda refuses is an `AgendaError`, with `status`, `code`,
`message` (a sentence for the customer, in the language asked), `fields`
and `next`:

```js
import { isAgendaError } from '@savage-software/toolbox-agenda';

try {
  await agenda.book(input);
} catch (err) {
  if (isAgendaError(err, 'taken'))
    showTimes(err.next); // the next free times
  else if (isAgendaError(err, 'invalid'))
    showFields(err.fields); // per field: service, person, start, name, email, phone
  else throw err;
}
```

| Code                | Status | What                                                               |
| ------------------- | ------ | ------------------------------------------------------------------ |
| `bad_key`           | 401    | No key, or one that is wrong or revoked                            |
| `origin`            | 403    | A public key from a site the team did not add                      |
| `secret_in_browser` | 403    | A secret key from a browser                                        |
| `off`               | 403    | The team takes no appointments                                     |
| `ended`             | 403    | The team's access to Agenda has ended                              |
| `too_many`          | 429    | Too many requests; `retryAfter` says how many seconds to wait      |
| `bad_json`          | 400    | Agenda did not understand the request                              |
| `invalid`           | 422    | Not everything is right; see `fields`                              |
| `not_found`         | 404    | No such service, person or appointment                             |
| `taken`             | 409    | The time was just booked; `next` holds the next free times         |
| `too_late`          | 409    | Moving or cancelling online is over; the message says whom to call |
| `cancelled`         | 409    | The appointment is already cancelled                               |
| `failed`            | 500    | Agenda could not do it now; the message holds a request ID         |

An answer that is no error of the API (a proxy in between) is an
`AgendaError` with an empty `code` and its text as `message`.

## The contract

`openapi.json` is the contract of the API, as Agenda has it;
`npm run sync` takes it from Agenda's repository next to this one. The
tests check every request of the client and every answer of the fake
Agenda against it.

`scripts/conformance.mjs` is the scenario toolbox-dev runs with the Go, the
JS and the PHP client against one Agenda:

```bash
npm run build
AGENDA_API=http://localhost:7800/api/v1/booking AGENDA_KEY=agenda_sk_… \
AGENDA_DAY=2027-01-04 AGENDA_EMAIL=someone@example.com node scripts/conformance.mjs
```

## Development

```bash
npm test
npm run lint
```
