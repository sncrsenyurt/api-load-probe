import type { ProbeOp } from "./openapi-read.js";

const ROUTE = /^(get|post|put|patch|delete|head|options|trace)\s+(\/\S*)$/i;

type Token = { kind: "id"; id: string } | { kind: "route"; method: string; path: string };

export function selectOps(ops: ProbeOp[], only: string[], skip: string[]): ProbeOp[] {
  const wanted = parseList(only, "only");
  const dropped = parseList(skip, "skip");
  let picked = ops;

  if (wanted.length) {
    for (const token of wanted) {
      if (!ops.some((op) => matches(op, token))) throw new Error(`only: nothing matches ${show(token)}`);
    }
    picked = ops.filter((op) => wanted.some((token) => matches(op, token)));
  }

  if (dropped.length) {
    for (const token of dropped) {
      if (!ops.some((op) => matches(op, token))) throw new Error(`skip: nothing matches ${show(token)}`);
    }
    picked = picked.filter((op) => !dropped.some((token) => matches(op, token)));
  }

  if ((wanted.length || dropped.length) && picked.length === 0) throw new Error("no operations left");
  return picked;
}

function parseList(raw: string[], flag: string): Token[] {
  const tokens: Token[] = [];
  for (const chunk of raw) {
    const parts = chunk
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (!parts.length) throw new Error(`${flag}: empty filter`);
    for (const part of parts) tokens.push(parseToken(part, flag));
  }
  return tokens;
}

function parseToken(part: string, flag: string): Token {
  const route = ROUTE.exec(part);
  if (route?.[1] && route[2]) return { kind: "route", method: route[1].toUpperCase(), path: route[2] };
  if (/\s/.test(part)) throw new Error(`${flag}: bad filter ${part}`);
  return { kind: "id", id: part };
}

function matches(op: ProbeOp, token: Token): boolean {
  if (token.kind === "id") return op.operationId === token.id;
  return op.method.toUpperCase() === token.method && op.path === token.path;
}

function show(token: Token): string {
  return token.kind === "id" ? token.id : `${token.method} ${token.path}`;
}
