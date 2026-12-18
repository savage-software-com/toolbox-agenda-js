// The conformance scenario of Agenda's booking API clients: toolbox-dev runs
// the same steps with the Go, the JS and the PHP client against one Agenda,
// and compares what they print. Run it after `npm run build`:
//
//   AGENDA_API=http://localhost:7800/api/v1/booking AGENDA_KEY=agenda_sk_… \
//   AGENDA_DAY=2027-01-04 AGENDA_EMAIL=someone@example.com node scripts/conformance.mjs
//
// It prints one JSON object on stdout; on anything unexpected it says what
// on stderr and exits 1.
import { AgendaBooking, isAgendaError } from '../dist/index.js';

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The error of a call that must fail, with code; anything else is a failure of the scenario. */
async function refused(step, code, call) {
  try {
    await call();
  } catch (err) {
    if (isAgendaError(err, code)) return err;
    throw new Error(`${step}: wanted ${code}, got ${err?.code ?? ''} ${err?.message ?? err}`);
  }
  throw new Error(`${step}: wanted ${code}, it went through`);
}

async function main() {
  const agenda = new AgendaBooking({ key: env('AGENDA_KEY'), baseUrl: env('AGENDA_API') });
  const day = env('AGENDA_DAY');
  const email = env('AGENDA_EMAIL');

  // (a) The services in Italian; the first one with people.
  const { services } = await agenda.services({ language: 'it' });
  const service = services.find((s) => s.people.length > 0);
  if (!service) throw new Error('services: none has people');

  // (b) The free times of the day: at least two.
  const times = await agenda.times({ service: service.id, from: day, days: 1 });
  if (times.length < 2) throw new Error(`times: ${times.length} on ${day}, need at least 2`);
  const time = times[0];

  // (c) Book the first.
  const input = { service: service.id, person: time.person, start: time.start, name: 'Conformance js', email };
  const { appointment: booked, code } = await agenda.book(input);

  // (d) The same again: taken, with the next free times.
  const taken = await refused('book again', 'taken', () => agenda.book(input));
  if (taken.next.length === 0) throw new Error('book again: taken without next');

  // (e) The customer's own appointment.
  const current = await agenda.appointment(code);

  // (f) Move it to another free time with the same person.
  const later = await agenda.times({ service: service.id, from: day, days: 1 });
  const to = later.find((t) => Date.parse(t.start) !== Date.parse(booked.start) && t.person === booked.person);
  if (!to) throw new Error(`move: no other free time with ${booked.person}`);
  const moved = await agenda.move(code, to.start);

  // (g) A wrong mail address, in Italian: invalid.
  const invalid = await refused('book with a wrong address', 'invalid', () =>
    agenda.book({ ...input, email: 'nope' }, { language: 'it' }),
  );

  // (h) Cancel it.
  const cancelled = await agenda.cancel(code);

  process.stdout.write(
    `${JSON.stringify({
      client: 'js',
      service: service.name,
      booked: booked.time,
      taken: true,
      next: taken.next.length,
      current: current.time,
      moved: moved.time,
      invalid: invalid.message,
      status: cancelled.status,
    })}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`conformance js: ${err?.stack ?? err}\n`);
  process.exit(1);
});
