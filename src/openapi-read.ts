import { readFile } from "node:fs/promises";
import { parse as parseYaml } from "yaml";
import { request, type APIRequestContext } from "playwright-core";

const HTTP_METHODS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);

export type ValueHint = {
  type?: string;
  format?: string;
  example?: unknown;
  default?: unknown;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, ValueHint>;
  items?: ValueHint;
};

export type ParamHint = {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required: boolean;
  example?: unknown;
  schema?: ValueHint;
};

export type BodyHint = {
  required: boolean;
  example?: unknown;
  schema?: ValueHint;
};

export type ProbeOp = {
  method: string;
  path: string;
  operationId?: string;
  parameters: ParamHint[];
  body?: BodyHint;
};

export type SpecSheet = {
  title: string;
  version: string;
  servers: string[];
  operations: ProbeOp[];
};

export type OpPick = {
  operationIds?: string[];
  methods?: string[];
  paths?: string[];
};

export async function loadSpec(location: string, pick?: OpPick): Promise<SpecSheet> {
  const text = await readSource(location.trim());
  return parseOpenApi(text, pick);
}

export function parseOpenApi(text: string, pick?: OpPick): SpecSheet {
  const root = parseBody(text);
  const doc = asObject(deref(root, root, []), "spec is not an object");

  if (typeof doc.openapi !== "string" || !/^3\.\d+/.test(doc.openapi)) {
    if ("swagger" in doc) throw new Error("need OpenAPI 3, this looks like Swagger 2");
    throw new Error("need an OpenAPI 3 document");
  }

  if (!isObj(doc.info)) throw new Error("spec is missing info");
  const title = asText(doc.info.title);
  const version = asText(doc.info.version);
  if (!title || !version) throw new Error("spec info needs a title and a version");

  const operations = listOps(doc, root);
  if (operations.length === 0) throw new Error("spec has no operations");

  const picked = applyPick(operations, pick);
  if (picked.length === 0) throw new Error("no operations match");

  return {
    title,
    version,
    servers: readServers(doc, root),
    operations: picked,
  };
}

async function readSource(location: string): Promise<string> {
  if (!location) throw new Error("missing spec path or url");
  if (/^https?:\/\//i.test(location)) return readUrl(location);
  if (/^[a-z][a-z0-9+.-]*:/i.test(location)) {
    throw new Error("spec location needs a file path or an http(s) url");
  }
  try {
    return await readFile(location, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error(`spec not found: ${location}`);
    throw new Error(`could not read spec: ${location}`);
  }
}

async function readUrl(url: string): Promise<string> {
  let ctx: APIRequestContext | undefined;
  try {
    ctx = await request.newContext({ timeout: 15_000 });
    const res = await ctx.get(url);
    if (!res.ok()) throw new Error(`status ${res.status()}`);
    return await res.text();
  } catch (err) {
    const status = err instanceof Error ? /^status (\d+)$/.exec(err.message) : null;
    throw new Error(status ? `could not fetch spec (${status[1]})` : "could not fetch spec");
  } finally {
    await ctx?.dispose().catch(() => undefined);
  }
}

function parseBody(text: string): unknown {
  const body = text.replace(/^\uFEFF/, "").trim();
  if (!body) throw new Error("spec is empty");
  if (body.startsWith("{") || body.startsWith("[")) {
    try {
      return JSON.parse(body);
    } catch {
      throw new Error("spec json did not parse");
    }
  }
  try {
    return parseYaml(body, { maxAliasCount: 50 });
  } catch {
    throw new Error("spec yaml did not parse");
  }
}

function listOps(doc: Record<string, unknown>, root: unknown): ProbeOp[] {
  if (doc.paths === undefined) return [];
  const paths = asObject(deref(root, doc.paths, []), "paths is not an object");
  const ops: ProbeOp[] = [];

  for (const path of Object.keys(paths)) {
    const item = asObject(deref(root, paths[path], []), `path ${path} is not an object`);
    for (const key of Object.keys(item)) {
      if (!HTTP_METHODS.has(key)) continue;
      const op = asObject(deref(root, item[key], []), `${key.toUpperCase()} ${path} is not an operation`);
      const body = readBody(op.requestBody, root);
      ops.push({
        method: key.toUpperCase(),
        path,
        operationId: readOperationId(op.operationId, key, path),
        parameters: mergeParams(readParams(item, root), readParams(op, root)),
        ...(body ? { body } : {}),
      });
    }
  }

  return ops;
}

function readOperationId(value: unknown, method: string, path: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`operationId on ${method.toUpperCase()} ${path} is not a string`);
  }
  return value;
}

function readServers(doc: Record<string, unknown>, root: unknown): string[] {
  if (doc.servers === undefined) return [];
  if (!Array.isArray(doc.servers)) throw new Error("servers is not a list");
  return doc.servers.map((entry) => {
    const server = asObject(deref(root, entry, []), "server is not an object");
    if (typeof server.url !== "string" || !server.url.trim()) throw new Error("server is missing a url");
    return server.url;
  });
}

function applyPick(ops: ProbeOp[], pick?: OpPick): ProbeOp[] {
  const ids = tidy(pick?.operationIds);
  const methods = tidy(pick?.methods).map((method) => method.toUpperCase());
  const paths = tidy(pick?.paths);

  if (ids.length) {
    const have = new Set(ops.flatMap((op) => (op.operationId ? [op.operationId] : [])));
    for (const id of ids) {
      if (!have.has(id)) throw new Error(`operation not in spec: ${id}`);
    }
  }

  if (paths.length) {
    const have = new Set(ops.map((op) => op.path));
    for (const path of paths) {
      if (!have.has(path)) throw new Error(`path not in spec: ${path}`);
    }
  }

  return ops.filter((op) => {
    if (ids.length && (!op.operationId || !ids.includes(op.operationId))) return false;
    if (methods.length && !methods.includes(op.method)) return false;
    if (paths.length && !paths.includes(op.path)) return false;
    return true;
  });
}

function readParams(node: Record<string, unknown>, root: unknown): ParamHint[] {
  if (!Array.isArray(node.parameters)) return [];
  const out: ParamHint[] = [];
  for (const entry of node.parameters) {
    let param: unknown;
    try {
      param = deref(root, entry, []);
    } catch {
      continue;
    }
    if (!isObj(param) || typeof param.name !== "string") continue;
    const where = param.in;
    if (where !== "path" && where !== "query" && where !== "header" && where !== "cookie") continue;
    const fromMap = exampleValues(param.examples, root);
    const hint: ParamHint = {
      name: param.name,
      in: where,
      required: where === "path" ? true : param.required === true,
    };
    if ("example" in param) hint.example = param.example;
    else if (fromMap.length) hint.example = fromMap[0];
    const schema = hintFromSchema(root, param.schema, new Set());
    if (schema) hint.schema = schema;
    out.push(hint);
  }
  return out;
}

function mergeParams(pathLevel: ParamHint[], opLevel: ParamHint[]): ParamHint[] {
  const merged = [...pathLevel];
  for (const param of opLevel) {
    const at = merged.findIndex((item) => item.name === param.name && item.in === param.in);
    if (at === -1) merged.push(param);
    else merged[at] = param;
  }
  return merged;
}

function readBody(raw: unknown, root: unknown): BodyHint | undefined {
  if (raw === undefined) return undefined;
  let body: unknown;
  try {
    body = deref(root, raw, []);
  } catch {
    return undefined;
  }
  if (!isObj(body) || !isObj(body.content)) return undefined;
  const media = pickJsonMedia(body.content, root);
  if (!media) return undefined;
  const hint: BodyHint = { required: body.required === true };
  if (media.example !== undefined) hint.example = media.example;
  if (media.schema) hint.schema = media.schema;
  return hint;
}

function pickJsonMedia(
  content: Record<string, unknown>,
  root: unknown,
): { example?: unknown; schema?: ValueHint } | undefined {
  const keys = Object.keys(content);
  const key = keys.find((item) => isJsonType(item)) ?? keys.find((item) => item.toLowerCase().includes("json"));
  if (!key) return undefined;
  let media: unknown;
  try {
    media = deref(root, content[key], []);
  } catch {
    return undefined;
  }
  if (!isObj(media)) return undefined;
  const fromMap = exampleValues(media.examples, root);
  const picked: { example?: unknown; schema?: ValueHint } = {};
  if ("example" in media) picked.example = media.example;
  else if (fromMap.length) picked.example = fromMap[0];
  const schema = hintFromSchema(root, media.schema, new Set());
  if (schema) picked.schema = schema;
  return picked;
}

function isJsonType(raw: string): boolean {
  const type = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return type === "application/json" || type.endsWith("+json");
}

function exampleValues(raw: unknown, root: unknown): unknown[] {
  if (raw === undefined) return [];
  let node: unknown;
  try {
    node = deref(root, raw, []);
  } catch {
    return [];
  }
  if (!isObj(node)) return [];
  const values: unknown[] = [];
  for (const entry of Object.values(node)) {
    try {
      const example = deref(root, entry, []);
      if (isObj(example) && "value" in example) values.push(example.value);
    } catch {
      continue;
    }
  }
  return values;
}

function hintFromSchema(root: unknown, schema: unknown, seen: Set<string>): ValueHint | undefined {
  if (schema === undefined) return undefined;
  const ref = isObj(schema) && typeof schema.$ref === "string" ? schema.$ref : undefined;
  if (ref) {
    if (seen.has(ref)) return undefined;
    seen.add(ref);
  }
  let node: unknown;
  try {
    node = deref(root, schema, []);
  } catch {
    if (ref) seen.delete(ref);
    return undefined;
  }
  if (!isObj(node)) {
    if (ref) seen.delete(ref);
    return undefined;
  }

  let hint: ValueHint | undefined;
  if (Array.isArray(node.allOf) && node.allOf.length) {
    hint = node.allOf.reduce<ValueHint>((acc, part) => mergeHints(acc, hintFromSchema(root, part, seen) ?? {}), {});
  } else if (Array.isArray(node.oneOf) && node.oneOf.length) {
    hint = hintFromSchema(root, node.oneOf[0], seen);
  } else if (Array.isArray(node.anyOf) && node.anyOf.length) {
    hint = hintFromSchema(root, node.anyOf[0], seen);
  } else {
    hint = hintFromNode(root, node, seen);
  }

  if (ref) seen.delete(ref);
  return hint && Object.keys(hint).length ? hint : undefined;
}

function hintFromNode(root: unknown, node: Record<string, unknown>, seen: Set<string>): ValueHint {
  const hint: ValueHint = {};
  const type = schemaType(node.type);
  if (type) hint.type = type;
  if (typeof node.format === "string") hint.format = node.format;
  if ("example" in node) hint.example = node.example;
  else if (Array.isArray(node.examples) && node.examples.length) hint.example = node.examples[0];
  if ("default" in node) hint.default = node.default;
  if (Array.isArray(node.enum) && node.enum.length) hint.enum = node.enum.filter((item) => item !== undefined);
  if (Array.isArray(node.required)) {
    const required = node.required.filter((item): item is string => typeof item === "string");
    if (required.length) hint.required = required;
  }
  if (isObj(node.properties)) {
    const properties: Record<string, ValueHint> = {};
    for (const [key, value] of Object.entries(node.properties)) {
      const child = hintFromSchema(root, value, seen);
      if (child) properties[key] = child;
    }
    if (Object.keys(properties).length) hint.properties = properties;
  }
  if (node.items !== undefined) {
    const items = hintFromSchema(root, node.items, seen);
    if (items) hint.items = items;
  }
  return hint;
}

function mergeHints(a: ValueHint, b: ValueHint): ValueHint {
  const out: ValueHint = {};
  const type = b.type ?? a.type;
  if (type) out.type = type;
  const format = b.format ?? a.format;
  if (format) out.format = format;
  if (b.example !== undefined) out.example = b.example;
  else if (a.example !== undefined) out.example = a.example;
  if (b.default !== undefined) out.default = b.default;
  else if (a.default !== undefined) out.default = a.default;
  const enums = b.enum ?? a.enum;
  if (enums) out.enum = enums;
  const required = [...(a.required ?? []), ...(b.required ?? [])];
  if (required.length) out.required = required;
  if (a.properties || b.properties) out.properties = { ...a.properties, ...b.properties };
  const items = b.items ?? a.items;
  if (items) out.items = items;
  return out;
}

function schemaType(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return undefined;
  const picked = value.find((item) => item !== "null");
  return typeof picked === "string" ? picked : undefined;
}

function tidy(list: string[] | undefined): string[] {
  if (!list) return [];
  return list.map((item) => item.trim()).filter(Boolean);
}

function deref(root: unknown, node: unknown, trail: string[]): unknown {
  if (!isObj(node) || typeof node.$ref !== "string") return node;
  const ref = node.$ref;
  if (trail.includes(ref)) throw new Error(`circular $ref: ${ref}`);
  const resolved = deref(root, lookup(root, ref), [...trail, ref]);
  const siblings = { ...node };
  delete siblings.$ref;
  if (Object.keys(siblings).length === 0) return resolved;
  if (!isObj(resolved)) throw new Error(`$ref did not resolve to an object: ${ref}`);
  return { ...resolved, ...siblings };
}

function lookup(root: unknown, ref: string): unknown {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) throw new Error("only local $ref is supported");
  let cur: unknown = root;
  for (const part of ref.slice(2).split("/").map(unescapePointer)) {
    if (!isObj(cur) || !(part in cur)) throw new Error(`$ref not found: ${ref}`);
    cur = cur[part];
  }
  return cur;
}

function unescapePointer(part: string): string {
  // RFC 6901: ~1 before ~0
  return part.replace(/~1/g, "/").replace(/~0/g, "~");
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function asObject(value: unknown, message: string): Record<string, unknown> {
  if (!isObj(value)) throw new Error(message);
  return value;
}

function isObj(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
