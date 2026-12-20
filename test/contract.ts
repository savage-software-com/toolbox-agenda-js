// The contract, openapi.json, is Agenda's own: the types and methods of the
// client must follow it, every request the client sends is checked against
// it, and so is every answer the tests get from the fake Agenda.

import { readFileSync } from 'node:fs';

export interface Schema {
  $ref?: string;
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  oneOf?: Schema[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
}

interface Content {
  schema?: Schema;
}

interface ApiResponse {
  $ref?: string;
  content?: Record<string, Content>;
}

export interface Parameter {
  name: string;
  in: 'query' | 'header' | 'path';
  required?: boolean;
  schema?: Schema;
}

export interface Operation {
  operationId: string;
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content: Record<string, Content> };
  responses: Record<string, ApiResponse>;
}

export interface OpenAPI {
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, Operation>>;
  components: {
    schemas: Record<string, Schema>;
    responses: Record<string, ApiResponse>;
  };
}

/** The repository's root, where openapi.json is: the tests run from build/test. */
export const root = new URL('../../', import.meta.url);

export const contract: OpenAPI = JSON.parse(readFileSync(new URL('openapi.json', root), 'utf8')) as OpenAPI;

/** Every operation of the contract, with its method and path. */
export function operations(): Array<{ method: string; path: string; operation: Operation }> {
  const list = [];
  for (const [path, ops] of Object.entries(contract.paths)) {
    for (const [method, operation] of Object.entries(ops)) {
      list.push({ method: method.toUpperCase(), path, operation });
    }
  }
  return list;
}

/** The schema a $ref points to, or s itself. */
export function resolve(s: Schema | undefined): Schema | undefined {
  let schema = s;
  while (schema?.$ref) {
    schema = contract.components.schemas[schema.$ref.replace('#/components/schemas/', '')];
  }
  return schema;
}

function operation(method: string, path: string): Operation | undefined {
  return contract.paths[path]?.[method.toLowerCase()];
}

/** The problems of a request of the client, by the contract; none when it holds to it. */
export function checkRequest(
  method: string,
  url: URL,
  headers: Record<string, string>,
  body: string | undefined,
): string[] {
  const where = `contract: ${method} ${url.pathname}`;
  const op = operation(method, url.pathname);
  if (!op) {
    return [`${where}: not in openapi.json`];
  }

  const problems: string[] = [];
  if (!/^Bearer \S+$/.test(headers.Authorization ?? '')) {
    problems.push(`${where}: no Authorization: Bearer key`);
  }

  const known = new Set<string>();
  for (const p of op.parameters ?? []) {
    let value: string | null | undefined;
    if (p.in === 'query') {
      known.add(p.name);
      value = url.searchParams.get(p.name);
    } else if (p.in === 'header') {
      value = Object.entries(headers).find(([name]) => name.toLowerCase() === p.name.toLowerCase())?.[1];
    }

    if (value === null || value === undefined) {
      if (p.required) problems.push(`${where}: ${p.in} ${p.name} is required`);
      continue;
    }

    const schema = p.schema ?? {};
    const parsed = schema.type === 'integer' ? Number(value) : value;
    problems.push(...validate(schema, parsed, `${where}: ${p.in} ${p.name}`));
  }

  for (const name of url.searchParams.keys()) {
    if (!known.has(name)) problems.push(`${where}: query ${name} is not in the contract`);
  }

  const schema = op.requestBody?.content['application/json']?.schema;
  if (body === undefined) {
    if (op.requestBody?.required) problems.push(`${where}: a body is required`);
  } else if (!schema) {
    problems.push(`${where}: the contract has no body`);
  } else {
    if (!(headers['Content-Type'] ?? '').startsWith('application/json')) {
      problems.push(`${where}: Content-Type is not application/json`);
    }
    problems.push(...validate(schema, JSON.parse(body), `${where}: body`));
  }

  return problems;
}

/** The problems of an answer of the API, by the contract; none when it holds to it. */
export function checkAnswer(
  method: string,
  path: string,
  status: number,
  contentType: string | null,
  body: string,
): string[] {
  const op = operation(method, path);
  if (!op) {
    return [`contract: ${method} ${path} is not in openapi.json`];
  }

  const where = `contract: ${method} ${path} → ${status}`;
  let answer = op.responses[String(status)];
  if (!answer) {
    return [`${where}: status not in the contract (${body})`];
  }
  if (answer.$ref) {
    answer = contract.components.responses[answer.$ref.replace('#/components/responses/', '')];
  }

  const kind = (contentType ?? '').split(';')[0]?.trim() ?? '';
  const content = answer?.content?.[kind];
  if (!content) {
    return [`${where}: media type ${JSON.stringify(kind)} not in the contract`];
  }

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (err) {
    return [`${where}: not JSON: ${String(err)}`];
  }
  return validate(content.schema, value, '$').map((p) => `${where}: ${p}`);
}

/** The problems of value by schema. */
export function validate(s: Schema | undefined, value: unknown, where: string): string[] {
  const schema = resolve(s);
  if (!schema) {
    return [`${where}: no schema`];
  }

  const typeProblem = validType(schema, value, where);
  if (typeProblem) {
    return [typeProblem];
  }

  if (schema.oneOf) {
    const fits = schema.oneOf.filter((option) => validate(option, value, where).length === 0).length;
    if (fits !== 1) {
      return [`${where}: ${JSON.stringify(value)} fits ${fits} of the contract's oneOf, not 1`];
    }
  }

  if (schema.enum && !schema.enum.includes(value)) {
    return [`${where}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`];
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return [`${where}: ${value} < ${schema.minimum}`];
    if (schema.maximum !== undefined && value > schema.maximum) return [`${where}: ${value} > ${schema.maximum}`];
    return [];
  }
  if (typeof value === 'string') {
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      return [`${where}: ${JSON.stringify(value)} does not match ${schema.pattern}`];
    }
    return validFormat(schema.format, value, where);
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => validate(schema.items, item, `${where}[${i}]`));
  }
  if (typeof value === 'object' && value !== null) {
    return validObject(schema, value as Record<string, unknown>, where);
  }
  return [];
}

function jsonType(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number';
  }
  return typeof value === 'object' ? 'object' : typeof value;
}

function validType(schema: Schema, value: unknown, where: string): string | undefined {
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length === 0) {
    return undefined;
  }
  const got = jsonType(value);
  if (types.includes(got) || (got === 'integer' && types.includes('number'))) {
    return undefined;
  }
  return `${where}: ${got}, the contract says ${types.join(' or ')}`;
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validFormat(format: string | undefined, value: string, where: string): string[] {
  switch (format) {
    case 'date-time':
      if (!RFC3339.test(value) || Number.isNaN(Date.parse(value))) {
        return [`${where}: ${JSON.stringify(value)} is no RFC 3339 time`];
      }
      return [];
    case 'date':
      if (!DATE.test(value) || Number.isNaN(Date.parse(value))) {
        return [`${where}: ${JSON.stringify(value)} is no YYYY-MM-DD day`];
      }
      return [];
    case 'uri':
      try {
        const url = new URL(value);
        if (url.protocol === '' || url.host === '') {
          throw new Error('not absolute');
        }
      } catch {
        return [`${where}: ${JSON.stringify(value)} is no absolute URL`];
      }
      return [];
    default:
      return [];
  }
}

function validObject(schema: Schema, value: Record<string, unknown>, where: string): string[] {
  const problems: string[] = [];
  for (const name of schema.required ?? []) {
    if (!(name in value)) {
      problems.push(`${where}: ${JSON.stringify(name)} is required`);
    }
  }

  const closed = schema.additionalProperties === false;
  const extra = typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined;

  for (const [name, field] of Object.entries(value)) {
    const property = schema.properties?.[name];
    if (property) {
      problems.push(...validate(property, field, `${where}.${name}`));
    } else if (closed) {
      problems.push(`${where}: ${JSON.stringify(name)} is not in the contract`);
    } else if (extra) {
      problems.push(...validate(extra, field, `${where}.${name}`));
    }
  }
  return problems;
}
