export type ElicitationValue = string | number | boolean | string[];
type Field = {
  name: string;
  label: string;
  description?: string;
  type: 'string' | 'boolean' | 'integer' | 'number' | 'array';
  required: boolean;
  options?: { value: string; label: string }[];
  format?: 'email' | 'uri' | 'date' | 'date-time';
  min?: number;
  max?: number;
  initial?: ElicitationValue;
};
export type McpElicitation = { server: string; message: string } &
  ({ mode: 'form'; fields: Field[] } | { mode: 'url'; url: string; host: string });
export type McpElicitationInput =
  | { action: 'accept'; content: Record<string, ElicitationValue> }
  | { action: 'decline' | 'cancel' }
  | { action: 'claim' | 'opened' | 'failed'; ticket: string };

const invalid = () => { throw Error('interaction_elicitation_unavailable'); };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) invalid();
}
function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string') || new Set(value).size !== value.length) return invalid();
  return value;
}
function limit(value: unknown, count: boolean) {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || count && (!Number.isSafeInteger(value) || value < 0)) return invalid();
  return value;
}
function options(value: Record<string, unknown>) {
  if (value.oneOf === undefined) {
    const choices = strings(value.enum);
    // Legacy enumNames is positional and may reuse display labels.
    const names = value.enumNames;
    if (!choices.length || names !== undefined && (!Array.isArray(names) || names.length !== choices.length || names.some(name => typeof name !== 'string'))) return invalid();
    return choices.map((choice, index) => ({value: choice, label: Array.isArray(names) ? names[index] as string : choice}));
  }
  if (value.enum !== undefined || value.enumNames !== undefined || !Array.isArray(value.oneOf) || !value.oneOf.length) return invalid();
  const result = value.oneOf.map(entry => {
    const option = object(entry);
    keys(option, ['const', 'title']);
    if (typeof option.const !== 'string' || typeof option.title !== 'string') return invalid();
    return {value: option.const, label: option.title};
  });
  strings(result.map(option => option.value));
  return result;
}

function date(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}
function formatted(value: string, format: Field['format']) {
  if (format === 'email') return /^[^\s@]+@[^\s@]+$/.test(value);
  if (format === 'uri') {
    try { return !/\s/.test(value) && Boolean(new URL(value)); }
    catch { return false; }
  }
  if (format === 'date') return date(value);
  if (format === 'date-time')
    return date(value.slice(0, 10)) && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.test(value) && Number.isFinite(Date.parse(value));
  return true;
}
function allows(field: Field, value: unknown): value is ElicitationValue {
  const within = (count: number) => (field.min === undefined || count >= field.min) && (field.max === undefined || count <= field.max);
  const choice = (entry: unknown) => field.options?.some(option => option.value === entry) === true;
  switch (field.type) {
    case 'boolean': return typeof value === 'boolean';
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value) && within(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value) && within(value);
    case 'array': return Array.isArray(value) && within(value.length) && new Set(value).size === value.length && value.every(choice);
    case 'string': return typeof value === 'string' && (field.options ? choice(value) : within([...value].length) && formatted(value, field.format));
  }
}

function readField(name: string, raw: unknown, required: boolean): Field {
  const p = object(raw), common = ['type', 'title', 'description', 'default'];
  if (p.title !== undefined && typeof p.title !== 'string' || p.description !== undefined && typeof p.description !== 'string') return invalid();
  const base = {name, label: p.title || name, description: p.description, required};
  let field: Field;
  switch (p.type) {
    case 'boolean':
      keys(p, common);
      field = {...base, type: p.type};
      break;
    case 'integer':
    case 'number':
      keys(p, [...common, 'minimum', 'maximum']);
      field = {...base, type: p.type, min: limit(p.minimum, false), max: limit(p.maximum, false)};
      break;
    case 'array': {
      keys(p, [...common, 'minItems', 'maxItems', 'items']);
      const items = object(p.items);
      keys(items, ['type', 'enum', 'anyOf']);
      if (items.anyOf === undefined ? items.type !== 'string' : items.type !== undefined) return invalid();
      field = {...base, type: p.type, min: limit(p.minItems, true), max: limit(p.maxItems, true),
        options: options({enum: items.enum, oneOf: items.anyOf})};
      break;
    }
    case 'string':
      if (p.enum !== undefined || p.oneOf !== undefined) {
        keys(p, [...common, 'enum', 'enumNames', 'oneOf']);
        field = {...base, type: p.type, options: options(p)};
      } else {
        keys(p, [...common, 'minLength', 'maxLength', 'format']);
        if (p.format !== undefined && p.format !== 'email' && p.format !== 'uri' && p.format !== 'date' && p.format !== 'date-time') return invalid();
        field = {...base, type: p.type, min: limit(p.minLength, true), max: limit(p.maxLength, true), format: p.format};
      }
      break;
    default: return invalid();
  }
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) return invalid();
  if (p.default !== undefined) {
    if (!allows(field, p.default)) return invalid();
    field.initial = p.default;
  }
  return field;
}

export function standardElicitation(p: Record<string, unknown>): McpElicitation {
  if (typeof p.serverName !== 'string' || typeof p.message !== 'string') return invalid();
  const base = {server: p.serverName, message: p.message};
  if (p.mode === 'url') {
    if (typeof p.url !== 'string' || p.url.length > 8192 || /[\s\\\x00-\x1f\x7f]/.test(p.url) ||
        !/^https?:\/\//i.test(p.url) || typeof p.elicitationId !== 'string' || !p.elicitationId.trim()) return invalid();
    const url = URL.parse(p.url);
    if (!url?.hostname || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return invalid();
    return {...base, mode: p.mode, url: p.url, host: url.host};
  }
  if (p.mode !== 'form') return invalid();
  const schema = object(p.requestedSchema), properties = object(schema.properties);
  keys(schema, ['$schema', 'type', 'properties', 'required']);
  if (schema.type !== 'object' || schema.$schema !== undefined && typeof schema.$schema !== 'string') return invalid();
  const required = schema.required === undefined ? [] : strings(schema.required);
  if (required.some(name => !Object.hasOwn(properties, name))) return invalid();
  return {...base, mode: p.mode, fields: Object.entries(properties).map(([name, field]) => readField(name, field, required.includes(name)))};
}

export function elicitationContent(form: Extract<McpElicitation, { mode: 'form' }>, content: unknown) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) throw Error('interaction_answer_scope');
  const values = Object.entries(content);
  if (values.some(([name, value]) => {
    const field = form.fields.find(field => field.name === name);
    return !field || !allows(field, value);
  }) || form.fields.some(field => field.required && !Object.hasOwn(content, field.name))) throw Error('interaction_answer_scope');
  return Object.fromEntries(values) as Record<string, ElicitationValue>;
}
