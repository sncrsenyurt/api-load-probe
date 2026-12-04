import { describe, expect, it } from "vitest";
import type { ProbeOp } from "../src/openapi-read.js";
import { selectOps } from "../src/pick-ops.js";

function op(method: string, path: string, operationId?: string): ProbeOp {
  return { method, path, operationId, parameters: [] };
}

const ops = [
  op("GET", "/pets", "listPets"),
  op("POST", "/pets", "createPet"),
  op("GET", "/pets/{id}", "getPet"),
  op("DELETE", "/pets/{id}"),
];

describe("selectOps", () => {
  it("keeps named operations in spec order", () => {
    const picked = selectOps(ops, ["getPet,listPets"], []);
    expect(picked.map((item) => item.operationId)).toEqual(["listPets", "getPet"]);
  });

  it("matches a method and path, ignoring method case", () => {
    const picked = selectOps(ops, ["get /pets/{id}", "DELETE /pets/{id}"], []);
    expect(picked.map((item) => item.method)).toEqual(["GET", "DELETE"]);
    expect(picked[1]?.operationId).toBeUndefined();
  });

  it("drops skipped operations after only", () => {
    const picked = selectOps(ops, ["listPets,getPet,createPet"], ["createPet"]);
    expect(picked.map((item) => item.operationId)).toEqual(["listPets", "getPet"]);
  });

  it("does not treat a shorter path as the same route", () => {
    expect(() => selectOps(ops, ["GET /pets/{id}/extra"], [])).toThrow(/nothing matches GET \/pets\/\{id\}\/extra/);
    const picked = selectOps(ops, ["GET /pets"], []);
    expect(picked.map((item) => item.operationId)).toEqual(["listPets"]);
  });

  it("errors when a name is missing or the filters cancel out", () => {
    expect(() => selectOps(ops, ["nope"], [])).toThrow(/only: nothing matches nope/);
    expect(() => selectOps(ops, [], ["GET /missing"])).toThrow(/skip: nothing matches GET \/missing/);
    expect(() => selectOps(ops, ["getPet"], ["getPet"])).toThrow(/no operations left/);
    expect(() => selectOps(ops, ["GET pets"], [])).toThrow(/bad filter/);
    expect(() => selectOps(ops, [","], [])).toThrow(/empty filter/);
  });

  it("leaves the list alone when no filter is set", () => {
    expect(selectOps(ops, [], [])).toBe(ops);
  });
});
