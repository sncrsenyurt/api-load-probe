import type { BodyHint, ParamHint, ProbeOp, ValueHint } from "./openapi-read.js";

export type ReadyCall = {
  operationId: string;
  method: string;
  path: string;
  query: [string, string][];
  json?: unknown;
};

export function fillRequest(op: ProbeOp): ReadyCall {
  const pathValues = new Map<string, string>();
  const query: [string, string][] = [];

  for (const param of op.parameters ?? []) {
    if (param.in !== "path" && param.in !== "query") continue;
    const value = valueForParam(param);
    if (value === undefined) continue;
    const text = asText(value);
    if (param.in === "path") pathValues.set(param.name, text);
    else query.push([param.name, text]);
  }

  const path = op.path.replace(/\{([^}]+)\}/g, (_, name: string) =>
    encodeURIComponent(pathValues.get(name) ?? "sample"),
  );

  const call: ReadyCall = {
    operationId: op.operationId ?? `${op.method} ${op.path}`,
    method: op.method,
    path,
    query,
  };
  if (op.body) {
    const json = valueForBody(op.body);
    if (json !== undefined) call.json = json;
  }
  return call;
}

function valueForParam(param: ParamHint): unknown | undefined {
  if (param.example !== undefined) return param.example;
  const schema = param.schema;
  if (schema?.example !== undefined) return schema.example;
  if (schema?.default !== undefined) return schema.default;
  if (schema?.enum?.length) return schema.enum[0];
  if (param.in === "path" || param.required) return schema ? fallback(schema) : "sample";
  return undefined;
}

function valueForBody(body: BodyHint): unknown {
  if (body.example !== undefined) return body.example;
  if (body.schema) return pick(body.schema);
  return {};
}

function pick(hint: ValueHint): unknown {
  if (hint.example !== undefined) return hint.example;
  if (hint.default !== undefined) return hint.default;
  if (hint.enum?.length) return hint.enum[0];
  return fallback(hint);
}

function fallback(hint: ValueHint): unknown {
  if (hint.properties) {
    const obj: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(hint.properties)) obj[key] = pick(child);
    return obj;
  }
  if (hint.type === "array" || hint.items) return [pick(hint.items ?? {})];
  if (hint.type === "integer") return 1;
  if (hint.type === "number") return hint.format === "double" || hint.format === "float" ? 1.5 : 1;
  if (hint.type === "boolean") return true;
  if (hint.type === "string" || hint.type === undefined) return stringFallback(hint.format);
  return "sample";
}

function stringFallback(format?: string): string {
  switch (format) {
    case "date":
      return "2020-01-02";
    case "date-time":
      return "2020-01-02T03:04:05.000Z";
    case "email":
      return "ada@example.com";
    case "uuid":
      return "00000000-0000-4000-8000-000000000001";
    case "uri":
    case "uri-reference":
    case "url":
      return "https://example.com";
    case "byte":
      return "YQ==";
    default:
      return "sample";
  }
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}
