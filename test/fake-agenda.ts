// A fake Agenda: a fetch that answers as the booking API does, from a team
// in memory, and checks every request it gets and every answer it gives
// against openapi.json.

import {
  type Appointment,
  LANGUAGES,
  type Language,
  type MessageLanguage,
  type Problem,
  type Service,
  type Time,
} from '../src/index.js';
import { checkAnswer, checkRequest } from './contract.js';

export const BASE = 'http://agenda.test/api/v1/booking';
export const PUBLIC_KEY = 'agenda_pk_test';
export const SECRET_KEY = 'agenda_sk_test';
export const DAY = '2027-01-04';

/** What a request sent, as the fake got it. */
export interface Sent {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

const messages: Record<string, Record<MessageLanguage, string>> = {
  bad_key: { nl: 'De sleutel klopt niet.', en: 'The key is wrong.', it: 'La chiave non è valida.' },
  bad_json: { nl: 'Dit is geen JSON.', en: 'This is no JSON.', it: 'Questo non è JSON.' },
  invalid: { nl: 'Niet alles klopt; zie per veld.', en: 'Not everything is right.', it: 'Non tutto va bene.' },
  email: { nl: 'Een e-mailadres.', en: 'An email address.', it: 'Un indirizzo email.' },
  not_found: { nl: 'Niet gevonden.', en: 'Not found.', it: 'Non trovato.' },
  taken: { nl: 'Net bezet.', en: 'Just taken.', it: 'Appena preso.' },
  too_late: { nl: 'Te laat.', en: 'Too late.', it: 'Troppo tardi.' },
  cancelled: { nl: 'Al afgezegd.', en: 'Already cancelled.', it: 'Già disdetto.' },
};

const services: Service[] = [
  { id: 'svc_none', name: 'Advies', minutes: 15, price: null, people: [] },
  {
    id: 'svc_cut',
    name: 'Knippen',
    minutes: 30,
    price: { amount: '32.00', currency: 'EUR' },
    people: [
      { id: 'per_anna', label: 'Anna' },
      { id: 'per_bo', label: 'Bo' },
    ],
  },
];

/** The names of svc_cut in the team's languages; Danish too, as a team chooses at Account. */
const names: Record<string, string> = { nl: 'Knippen', en: 'Haircut', it: 'Taglio', da: 'Herreklip' };

/** The name of svc_cut in lang, else in Dutch, the team's main language. */
function nameIn(lang: Language): string {
  return names[lang] ?? names.nl ?? '';
}

/** The free times of the day, before what is booked: per half hour from 09:00, with Anna and Bo. */
function allTimes(): Time[] {
  const times: Time[] = [];
  for (const hhmm of ['09:00', '09:30', '10:00']) {
    for (const person of services[1]?.people ?? []) {
      const start = `${DAY}T${hhmm}:00+01:00`;
      const end = new Date(Date.parse(start) + 30 * 60_000).toISOString().replace('.000Z', 'Z');
      times.push({ start, end, day: DAY, time: hhmm, person: person.id, label: person.label });
    }
  }
  return times;
}

interface Stored {
  appointment: Appointment;
  code: string;
}

export class FakeAgenda {
  /** Every request, as sent. */
  readonly sent: Sent[] = [];
  /** What did not hold to the contract, in requests and answers. */
  readonly problems: string[] = [];
  /** Answers given instead of the next requests' own, as an API in trouble would. */
  readonly forced: Array<{ status: number; problem: Problem; headers?: Record<string, string> }> = [];
  /** Whether moving and cancelling come too late. */
  tooLate = false;

  readonly #booked = new Map<string, Stored>();
  #next = 1;

  readonly fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = { ...((init?.headers ?? {}) as Record<string, string>) };
    const body = init?.body === undefined || init.body === null ? undefined : String(init.body);

    let parsed: unknown;
    try {
      parsed = body === undefined ? undefined : JSON.parse(body);
    } catch {
      parsed = body;
    }

    this.sent.push({ method, url, headers, body: parsed });

    const path = url.pathname.slice(new URL(BASE).pathname.length);
    this.problems.push(...checkRequest(method, new URL(path + url.search, 'http://x'), headers, body));

    const [status, answer, extra] = this.#answer(method, path, url, headers, body);
    const text = JSON.stringify(answer);
    this.problems.push(...checkAnswer(method, path, status, 'application/json', text));

    return new Response(text, {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
    });
  }) as typeof fetch;

  #answer(
    method: string,
    path: string,
    url: URL,
    headers: Record<string, string>,
    body: string | undefined,
  ): [number, unknown, Record<string, string>?] {
    const lang = this.#language(url, headers);
    const problem = (status: number, error: string, more: Partial<Problem> = {}): [number, Problem] => [
      status,
      { error, message: messages[error]?.[message(lang)] ?? error, ...more },
    ];

    const forced = this.forced.shift();
    if (forced) return [forced.status, forced.problem, forced.headers ?? {}];

    const key = headers.Authorization?.replace(/^Bearer /, '');
    if (key !== PUBLIC_KEY && key !== SECRET_KEY) return problem(401, 'bad_key');

    let input: Record<string, unknown> = {};
    if (body !== undefined) {
      try {
        input = JSON.parse(body) as Record<string, unknown>;
      } catch {
        return problem(400, 'bad_json');
      }
    }

    const route = `${method} ${path}`;
    if (route === 'GET /services') {
      return [
        200,
        {
          team: {
            name: 'Kapsalon Knip',
            phone: '020 1234567',
            language: 'nl',
            change_hours: 24,
            booking_page: 'https://agenda.test/b/knip',
          },
          services: services.map((s) => (s.id === 'svc_cut' ? { ...s, name: nameIn(lang) } : s)),
        },
      ];
    }

    if (route === 'GET /times') {
      const service = url.searchParams.get('service');
      if (service !== 'svc_cut') return problem(404, 'not_found');
      return [200, { times: this.#free(url.searchParams.get('person') ?? '') }];
    }

    if (route === 'POST /appointments') {
      if (typeof input.email !== 'string' || !input.email.includes('@')) {
        return problem(422, 'invalid', { fields: { email: messages.email?.[message(lang)] ?? '' } });
      }
      if (input.service !== 'svc_cut') return problem(404, 'not_found');

      const time = this.#free(String(input.person)).find(
        (t) => Date.parse(t.start) === Date.parse(String(input.start)),
      );
      if (!time) return problem(409, 'taken', { next: this.#free(String(input.person)).slice(0, 3) });

      const code = `code_${this.#next}`;
      const appointment: Appointment = {
        id: `apt_${this.#next++}`,
        status: 'booked',
        service: 'svc_cut',
        service_name: nameIn(lang),
        person: time.person,
        label: time.label,
        start: time.start,
        end: time.end,
        day: time.day,
        time: time.time,
        changeable_until: new Date(Date.parse(time.start) - 24 * 3600_000).toISOString(),
        manage_url: `https://agenda.test/b/knip/a/${code}`,
      };
      this.#booked.set(code, { appointment, code });
      return [201, { appointment, code }];
    }

    if (path === '/appointments/current') {
      const own = this.#booked.get(headers['Agenda-Booking'] ?? '');
      if (!own) return problem(404, 'not_found');

      if (method === 'GET') return [200, { appointment: own.appointment }];

      if (own.appointment.status === 'cancelled') return problem(409, 'cancelled');
      if (this.tooLate) return problem(409, 'too_late');

      if (method === 'DELETE') {
        own.appointment = { ...own.appointment, status: 'cancelled' };
        return [200, { appointment: own.appointment }];
      }

      if (method === 'PUT') {
        const free = this.#free(own.appointment.person);
        const time = free.find((t) => Date.parse(t.start) === Date.parse(String(input.start)));
        if (!time) return problem(409, 'taken', { next: free.slice(0, 3) });
        own.appointment = { ...own.appointment, start: time.start, end: time.end, time: time.time };
        return [200, { appointment: own.appointment }];
      }
    }

    return problem(404, 'not_found');
  }

  /** The language asked: lang, else the first tag of Accept-Language (da of da-DK), else Dutch. */
  #language(url: URL, headers: Record<string, string>): Language {
    const lang = url.searchParams.get('lang');
    if (lang && /^[a-z]{2,3}$/.test(lang)) return lang;
    const asked = headers['Accept-Language']?.split(',')[0]?.split(';')[0]?.trim().toLowerCase();
    return asked?.split('-')[0] || 'nl';
  }

  #free(person: string): Time[] {
    const busy = [...this.#booked.values()]
      .filter((b) => b.appointment.status === 'booked')
      .map((b) => `${b.appointment.person} ${Date.parse(b.appointment.start)}`);
    return allTimes().filter(
      (t) => (person === '' || t.person === person) && !busy.includes(`${t.person} ${Date.parse(t.start)}`),
    );
  }
}

/** The language of Agenda's own messages for lang: nl, en or it, else Dutch. */
function message(lang: Language): MessageLanguage {
  return LANGUAGES.find((l) => l === lang) ?? 'nl';
}
