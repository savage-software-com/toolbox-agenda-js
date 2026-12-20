/**
 * The JavaScript and TypeScript client of Agenda's booking API
 * (https://agenda.savage-software.com/api/v1/booking, openapi.json in this
 * package).
 *
 * In a browser, on one of the team's own sites, use the public key:
 *
 *   const agenda = new AgendaBooking({ key: 'agenda_pk_…', language: 'nl' });
 *   const { services } = await agenda.services();
 *   const times = await agenda.times({ service: services[0].id });
 *   const { appointment, code } = await agenda.book({ service, person, start, name, email });
 *
 * On a server, use the secret key (agenda_sk_…): it does the same, never
 * from a browser.
 */

/** A language of Agenda's own messages. */
export type MessageLanguage = 'nl' | 'en' | 'it';

/**
 * A language to ask for, such as da: the names of services come in it when
 * the team has it (chosen at Account), otherwise in the team's main
 * language; Agenda's own messages in it when it is nl, en or it, otherwise
 * in the team's language.
 */
export type Language = MessageLanguage | (string & {});

/** The languages of Agenda's own messages. */
export const LANGUAGES = ['nl', 'en', 'it'] as const satisfies readonly MessageLanguage[];

/** The team. */
export interface Team {
  name: string;
  phone: string;
  language: MessageLanguage;
  /** Until how many hours before a customer moves or cancels online. */
  change_hours: number;
  /** The team's own booking page at Agenda. */
  booking_page: string;
}

/** A price in euros. */
export interface Price {
  /** Such as "32.00". */
  amount: string;
  currency: 'EUR';
}

/** Someone customers book, under the name they see. */
export interface Person {
  id: string;
  /** The name customers see. */
  label: string;
}

/** A service, with who does it. */
export interface Service {
  id: string;
  /** In the language asked. */
  name: string;
  minutes: number;
  price: Price | null;
  people: Person[];
}

/** The team and its services. */
export interface Services {
  team: Team;
  services: Service[];
}

/** A free time, with someone. */
export interface Time {
  /** RFC 3339. */
  start: string;
  end: string;
  /** YYYY-MM-DD in the team's time. */
  day: string;
  /** Such as "10:30". */
  time: string;
  /** The person's ID. */
  person: string;
  label: string;
}

/** An appointment, as its customer sees it. */
export interface Appointment {
  id: string;
  status: 'booked' | 'cancelled';
  service: string;
  service_name: string;
  person: string;
  label: string;
  start: string;
  end: string;
  day: string;
  time: string;
  /** Until when the customer moves or cancels it online. */
  changeable_until: string;
  /** The appointment's own page at Agenda, to move or cancel it. */
  manage_url?: string;
}

/** An appointment to book: one of the free times, with its person. */
export interface BookingInput {
  service: string;
  /** The person of the free time chosen. */
  person: string;
  /** The start of the free time chosen: RFC 3339, or a Date. */
  start: string | Date;
  name: string;
  email: string;
  phone?: string;
}

/** An appointment just booked, and the code of its link. */
export interface Booked {
  appointment: Appointment;
  /** Give it to the customer: Agenda keeps only its hash. */
  code: string;
}

/** What to ask the free times of. */
export interface TimesQuery {
  service: string;
  /** Someone of the service's people; whoever has time when absent. */
  person?: string;
  /** The first day, YYYY-MM-DD; today when absent or past. */
  from?: string;
  /** How many days, 1 to 70; 14 when absent. */
  days?: number;
  language?: Language;
}

/** The language of one call, over the client's own. */
export interface CallOptions {
  language?: Language;
}

/** What the API answers when a request did not go. */
export interface Problem {
  error: string;
  message: string;
  fields?: Record<string, string>;
  next?: Time[];
}

/** The codes of the API's errors (AgendaError.code). */
export const ERROR_CODES = [
  /** No key, or one that is wrong or revoked. */
  'bad_key',
  /** A public key used from a site not on the team's list. */
  'origin',
  /** A secret key sent from a browser. Revoke it. */
  'secret_in_browser',
  /** The team takes no appointments. */
  'off',
  /** The team's access to Agenda has ended. */
  'ended',
  /** Too many requests; see AgendaError.retryAfter. */
  'too_many',
  /** Agenda did not understand the request. */
  'bad_json',
  /** AgendaError.fields says per field what is wrong. */
  'invalid',
  /** No such service, person or appointment (code). */
  'not_found',
  /** The time was just booked; AgendaError.next holds the next free times. */
  'taken',
  /** Moving or cancelling online is no longer possible; call the team. */
  'too_late',
  /** The appointment is already cancelled. */
  'cancelled',
  /** Agenda could not do it now; the message holds a request ID. */
  'failed',
] as const;

/** A code of the API's errors. */
export type ErrorCode = (typeof ERROR_CODES)[number];

/** What AgendaError gets to know of a refused request. */
export interface AgendaErrorInit {
  status: number;
  code: string;
  message: string;
  fields?: Record<string, string> | undefined;
  next?: Time[] | undefined;
  retryAfter?: number | undefined;
}

/**
 * A request the API refused or could not do. `message` is a sentence for
 * the person, in the language asked; `code` is what to act on.
 */
export class AgendaError extends Error {
  override readonly name = 'AgendaError';
  /** The HTTP status. */
  readonly status: number;
  /**
   * What to act on, one of ERROR_CODES; empty when the answer was no error
   * of the API (a proxy in between, for instance), with its text as message.
   */
  readonly code: ErrorCode | '' | (string & Record<never, never>);
  /** Per field (service, person, start, name, email, phone) what is wrong, for `invalid`. */
  readonly fields: Readonly<Record<string, string>>;
  /** The next free times, for `taken`; empty otherwise. */
  readonly next: readonly Time[];
  /** How many seconds to wait, for `too_many` (Retry-After). */
  readonly retryAfter: number | undefined;

  constructor(init: AgendaErrorInit) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.fields = init.fields ?? {};
    this.next = init.next ?? [];
    this.retryAfter = init.retryAfter;
  }

  /** The error as the API sent it. */
  toProblem(): Problem {
    const problem: Problem = { error: this.code, message: this.message };
    if (Object.keys(this.fields).length > 0) {
      problem.fields = { ...this.fields };
    }
    if (this.next.length > 0) {
      problem.next = [...this.next];
    }
    return problem;
  }
}

/** Whether err is an error of the API, with code when one is given. */
export function isAgendaError(err: unknown, code?: ErrorCode): err is AgendaError {
  return err instanceof AgendaError && (code === undefined || err.code === code);
}

/** How the client talks to Agenda. */
export interface AgendaOptions {
  /** A key of the team: agenda_pk_… in a browser on the team's sites, agenda_sk_… on a server. */
  key: string;
  /** Agenda's booking API; https://agenda.savage-software.com/api/v1/booking when absent. */
  baseUrl?: string;
  /** The language of the names and messages, such as da (see Language); otherwise the team's. */
  language?: Language;
  /** The fetch to use; the global one when absent. */
  fetch?: typeof fetch;
}

/** The default address of the API. */
export const DEFAULT_BASE_URL = 'https://agenda.savage-software.com/api/v1/booking';

/** The header with the code of the customer's own appointment. */
export const CODE_HEADER = 'Agenda-Booking';

/** The client of Agenda's booking API. */
export class AgendaBooking {
  readonly #key: string;
  readonly #base: string;
  readonly #language: Language | undefined;
  readonly #fetch: typeof fetch;

  constructor(options: AgendaOptions) {
    if (!options?.key) {
      throw new TypeError('toolbox-agenda: give a key of the team (agenda_pk_…, agenda_sk_…)');
    }

    if (
      options.key.startsWith('agenda_sk_') &&
      typeof (globalThis as { document?: unknown }).document !== 'undefined'
    ) {
      throw new TypeError('toolbox-agenda: a secret key belongs on a server, never in a browser');
    }

    this.#key = options.key;
    this.#base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.#language = options.language;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** The team, and its services with who does them. */
  services(options: CallOptions = {}): Promise<Services> {
    return this.#call<Services>('GET', '/services', lang(options));
  }

  /** The free times of a service, by start; one time may come once per person. */
  async times(query: TimesQuery): Promise<Time[]> {
    const params: Record<string, string> = { service: query.service };
    if (query.person) params.person = query.person;
    if (query.from) params.from = query.from;
    if (query.days !== undefined) params.days = String(query.days);

    return (await this.#call<{ times: Time[] }>('GET', '/times', { query: params, language: query.language })).times;
  }

  /**
   * Books a free time. The customer gets a confirmation by mail; the answer
   * holds the code of the appointment's link. A time someone just booked is
   * an AgendaError `taken`, with the next free times in `next`.
   */
  book(input: BookingInput, options: CallOptions = {}): Promise<Booked> {
    const body: Record<string, string> = {
      service: input.service,
      person: input.person,
      start: timeOf(input.start),
      name: input.name,
      email: input.email,
    };
    if (input.phone !== undefined) body.phone = input.phone;

    return this.#call<Booked>('POST', '/appointments', { body, ...lang(options) });
  }

  /** The customer's own appointment, by its code. */
  async appointment(code: string, options: CallOptions = {}): Promise<Appointment> {
    return (await this.#call<{ appointment: Appointment }>('GET', '/appointments/current', { code, ...lang(options) }))
      .appointment;
  }

  /** Moves the customer's own appointment to another free time with the same person. */
  async move(code: string, start: string | Date, options: CallOptions = {}): Promise<Appointment> {
    const body = { start: timeOf(start) };
    return (
      await this.#call<{ appointment: Appointment }>('PUT', '/appointments/current', { code, body, ...lang(options) })
    ).appointment;
  }

  /** Cancels the customer's own appointment; the time is free again. */
  async cancel(code: string, options: CallOptions = {}): Promise<Appointment> {
    return (
      await this.#call<{ appointment: Appointment }>('DELETE', '/appointments/current', { code, ...lang(options) })
    ).appointment;
  }

  async #call<T>(
    method: string,
    path: string,
    req: { query?: Record<string, string>; body?: unknown; code?: string; language?: Language | undefined },
  ): Promise<T> {
    const query = new URLSearchParams(req.query ?? {});
    const language = req.language ?? this.#language;
    if (language) query.set('lang', language);

    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${this.#key}` };
    if (language) headers['Accept-Language'] = language;
    if (req.code !== undefined) headers[CODE_HEADER] = req.code;
    if (req.body !== undefined) headers['Content-Type'] = 'application/json';

    const init: RequestInit = { method, headers, credentials: 'omit' };
    if (req.body !== undefined) init.body = JSON.stringify(req.body);

    const search = query.toString();
    const res = await this.#fetch(this.#base + path + (search ? `?${search}` : ''), init);

    const text = await res.text();
    let data: unknown;

    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }

    if (!res.ok) {
      const problem = (typeof data === 'object' && data !== null ? data : {}) as Partial<Problem>;
      const retry = Number(res.headers.get('Retry-After'));

      throw new AgendaError({
        status: res.status,
        code: typeof problem.error === 'string' ? problem.error : '',
        message: typeof problem.message === 'string' ? problem.message : text || res.statusText,
        fields: problem.fields,
        next: problem.next,
        retryAfter: Number.isFinite(retry) && retry > 0 ? retry : undefined,
      });
    }

    if (data === undefined) {
      throw new AgendaError({ status: res.status, code: '', message: text || 'toolbox-agenda: an empty answer' });
    }

    return data as T;
  }
}

function lang(options: CallOptions): { language?: Language } {
  return options.language ? { language: options.language } : {};
}

function timeOf(start: string | Date): string {
  return start instanceof Date ? start.toISOString() : start;
}
