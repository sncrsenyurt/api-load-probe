import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSpec, parseOpenApi, type ProbeOp } from "../src/openapi-read.js";

function opName(op: ProbeOp) {
  return { method: op.method, path: op.path, operationId: op.operationId };
}

const pets = `
openapi: 3.0.3
info:
  title: Pets
  version: "1.2.0"
servers:
  - url: https://pets.example/v1
  - $ref: "#/components/servers/local"
paths:
  /pets:
    get:
      operationId: listPets
      responses:
        "200":
          description: ok
    post:
      $ref: "#/components/operations/createPet"
  /pets/{id}:
    $ref: "#/components/pathItems/PetById"
  /weird:
    $ref: "#/components/pathItems/a~1b"
components:
  servers:
    local:
      url: http://127.0.0.1:8080
  operations:
    createPet:
      operationId: createPet
      responses:
        "201":
          description: created
  pathItems:
    PetById:
      get:
        operationId: getPet
        responses:
          "200":
            description: ok
      delete:
        responses:
          "204":
            description: gone
    a/b:
      get:
        operationId: weirdOne
        responses:
          "200":
            description: ok
`;

describe("parseOpenApi", () => {
  it("follows local refs and lists method, path, and operationId", () => {
    const sheet = parseOpenApi(pets);
    expect(sheet.title).toBe("Pets");
    expect(sheet.version).toBe("1.2.0");
    expect(sheet.servers).toEqual(["https://pets.example/v1", "http://127.0.0.1:8080"]);
    expect(sheet.operations.map(opName)).toEqual([
      { method: "GET", path: "/pets", operationId: "listPets" },
      { method: "POST", path: "/pets", operationId: "createPet" },
      { method: "GET", path: "/pets/{id}", operationId: "getPet" },
      { method: "DELETE", path: "/pets/{id}", operationId: undefined },
      { method: "GET", path: "/weird", operationId: "weirdOne" },
    ]);
  });

  it("parses json, including a leading bom", () => {
    const sheet = parseOpenApi(`\uFEFF{
      "openapi": "3.1.0",
      "info": { "title": "Ping", "version": "0.0.1" },
      "paths": { "/ping": { "get": { "operationId": "ping", "responses": { "200": { "description": "ok" } } } } }
    }`);
    expect(sheet.version).toBe("0.0.1");
    expect(sheet.operations.map(opName)).toEqual([{ method: "GET", path: "/ping", operationId: "ping" }]);
  });

  it("narrows by operationId, method, and path", () => {
    const byId = parseOpenApi(pets, { operationIds: ["getPet", "weirdOne"] });
    expect(byId.operations.map((op) => op.operationId)).toEqual(["getPet", "weirdOne"]);

    const byMethodAndPath = parseOpenApi(pets, { methods: ["Get"], paths: ["/pets"] });
    expect(byMethodAndPath.operations.map((op) => op.operationId)).toEqual(["listPets"]);
  });

  it("rejects a missing operation, swagger 2, external refs, and cycles", () => {
    expect(() => parseOpenApi(pets, { operationIds: ["nope"] })).toThrow(/operation not in spec: nope/);
    expect(() => parseOpenApi(pets, { paths: ["/missing"] })).toThrow(/path not in spec/);
    expect(() => parseOpenApi(pets, { methods: ["put"] })).toThrow(/no operations match/);

    expect(() =>
      parseOpenApi(`swagger: "2.0"\ninfo:\n  title: Old\n  version: "1"\npaths: {}\n`),
    ).toThrow(/Swagger 2/);

    expect(() =>
      parseOpenApi(`
openapi: 3.0.0
info: { title: Out, version: "0" }
paths:
  /a:
    $ref: "./other.yaml#/paths/~1a"
`),
    ).toThrow(/only local \$ref/);

    expect(() =>
      parseOpenApi(`
openapi: 3.0.0
info: { title: Loop, version: "0" }
paths:
  /a:
    $ref: "#/components/pathItems/A"
components:
  pathItems:
    A:
      $ref: "#/components/pathItems/B"
    B:
      $ref: "#/components/pathItems/A"
`),
    ).toThrow(/circular \$ref/);
  });

  it("rejects an empty spec and a spec with no operations", () => {
    expect(() => parseOpenApi("")).toThrow(/empty/);
    expect(() =>
      parseOpenApi(`openapi: 3.0.3\ninfo:\n  title: Empty\n  version: "1"\npaths: {}\n`),
    ).toThrow(/no operations/);
    expect(() => parseOpenApi("{")).toThrow(/json did not parse/);
    expect(() => parseOpenApi("openapi: [")).toThrow(/yaml did not parse/);
  });
});

describe("loadSpec", () => {
  it("reads a yaml file from disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "probe-"));
    const path = join(dir, "openapi.yaml");
    await writeFile(path, pets);
    const sheet = await loadSpec(path, { operationIds: ["listPets"] });
    expect(sheet.operations.map(opName)).toEqual([{ method: "GET", path: "/pets", operationId: "listPets" }]);
  });

  it("reads json from a local url", async () => {
    const body = JSON.stringify({
      openapi: "3.0.3",
      info: { title: "Remote", version: "2" },
      paths: { "/health": { get: { operationId: "health", responses: { "200": { description: "ok" } } } } },
    });
    const server = createServer((_req, res) => {
      res.statusCode = 200;
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    try {
      const sheet = await loadSpec(`http://127.0.0.1:${address.port}/openapi.json`);
      expect(sheet.title).toBe("Remote");
      expect(sheet.operations.map(opName)[0]).toEqual({ method: "GET", path: "/health", operationId: "health" });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("reports a bad status without the url", async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 404;
      res.end("missing");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const url = `http://user:s3cret-token@127.0.0.1:${address.port}/openapi.yaml?token=s3cret-token`;
    let caught: unknown;
    try {
      await loadSpec(url);
    } catch (err) {
      caught = err;
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe("could not fetch spec (404)");
    expect(String(caught)).not.toContain("s3cret-token");
  });

  it("does not echo credentials when the host is down", async () => {
    let caught: unknown;
    try {
      await loadSpec("http://user:s3cret-token@127.0.0.1:1/openapi.yaml");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/^could not fetch spec/);
    expect(String(caught)).not.toContain("s3cret-token");
    expect(String(caught)).not.toContain("user:");
  });

  it("says when the file is missing", async () => {
    await expect(loadSpec("/tmp/api-load-probe-missing-spec.yaml")).rejects.toThrow(/spec not found/);
  });
});
