import { describe, expect, it } from "vitest";
import { HelpRequested, UsageError, parseArgs } from "../src/probe-argv.js";

describe("parseArgs", () => {
  it("reads a spec path and the load flags", () => {
    const args = parseArgs([
      "./pet.yaml",
      "--base-url",
      "http://127.0.0.1:3000",
      "--duration",
      "30s",
      "--concurrency",
      "20",
      "--out",
      "report.json",
    ]);

    expect(args.spec).toBe("./pet.yaml");
    expect(args.baseUrl).toBe("http://127.0.0.1:3000");
    expect(args.duration).toBe("30s");
    expect(args.concurrency).toBe(20);
    expect(args.rate).toBeUndefined();
    expect(args.out).toBe("report.json");
  });

  it("accepts a ramp and equals-style flags", () => {
    const args = parseArgs([
      "https://example.test/openapi.yaml",
      "--ramp=10:30s,50:60s",
      "--threshold=p95<300ms,errors<1%",
    ]);

    expect(args.spec).toBe("https://example.test/openapi.yaml");
    expect(args.ramp).toBe("10:30s,50:60s");
    expect(args.thresholds).toEqual(["p95<300ms,errors<1%"]);
  });

  it("keeps repeatable headers, ops, methods, and paths in order", () => {
    const args = parseArgs([
      "spec.yaml",
      "--header",
      "Accept: application/json",
      "--header",
      "X-Trace: abc",
      "--op",
      "listPets",
      "--op",
      "getPet",
      "--method",
      "get",
      "--path",
      "/pets",
      "--threshold",
      "p95<300ms",
      "--threshold",
      "errors<1%",
    ]);

    expect(args.headers).toEqual([
      { name: "Accept", value: "application/json" },
      { name: "X-Trace", value: "abc" },
    ]);
    expect(args.ops).toEqual(["listPets", "getPet"]);
    expect(args.methods).toEqual(["get"]);
    expect(args.paths).toEqual(["/pets"]);
    expect(args.thresholds).toEqual(["p95<300ms", "errors<1%"]);
  });

  it("lets a header value keep extra colons", () => {
    const args = parseArgs(["spec.yaml", "--header", "Authorization: Bearer a:b"]);
    expect(args.headers).toEqual([{ name: "Authorization", value: "Bearer a:b" }]);
  });

  it("still finds the spec when flags come first", () => {
    const args = parseArgs(["--rate", "5", "--duration", "10s", "--", "spec.yaml"]);
    expect(args.spec).toBe("spec.yaml");
    expect(args.rate).toBe(5);
    expect(args.duration).toBe("10s");
  });

  it("treats --help as help", () => {
    expect(() => parseArgs(["--help"])).toThrow(HelpRequested);
    expect(() => parseArgs(["spec.yaml", "-h"])).toThrow(HelpRequested);
  });

  it("rejects a missing spec, extra positionals, and unknown flags", () => {
    expect(() => parseArgs([])).toThrow(UsageError);
    expect(() => parseArgs(["a.yaml", "b.yaml"])).toThrow(/one spec/);
    expect(() => parseArgs(["spec.yaml", "--foo"])).toThrow(/unknown flag/);
    expect(() => parseArgs(["spec.yaml", "--rate"])).toThrow(/needs a value/);
  });

  it("reads a json output path", () => {
    expect(parseArgs(["spec.yaml", "--json", "out/run.json", "--html", "out/report.html"]).html).toBe(
      "out/report.html",
    );
    expect(parseArgs(["spec.yaml", "--json", "out/run.json"]).json).toBe("out/run.json");
    expect(() => parseArgs(["spec.yaml", "--json"])).toThrow(/needs a value/);
  });

  it("keeps only and skip values", () => {
    const args = parseArgs([
      "spec.yaml",
      "--only",
      "getPet,listPets",
      "--only",
      "GET /pets/{id}",
      "--skip",
      "createPet",
    ]);
    expect(args.only).toEqual(["getPet,listPets", "GET /pets/{id}"]);
    expect(args.skip).toEqual(["createPet"]);
  });

  it("treats --dry-run as a switch", () => {
    expect(parseArgs(["spec.yaml", "--dry-run", "--ramp", "1:1s"]).dryRun).toBe(true);
    expect(parseArgs(["spec.yaml", "--rate", "1"]).dryRun).toBe(false);
    expect(() => parseArgs(["spec.yaml", "--dry-run=yes"])).toThrow(/does not take a value/);
  });

  it("rejects a bad count, a second --out, and a header with no name", () => {
    expect(() => parseArgs(["spec.yaml", "--rate", "0"])).toThrow(/positive integer/);
    expect(() => parseArgs(["spec.yaml", "--concurrency", "nope"])).toThrow(/positive integer/);
    expect(() => parseArgs(["spec.yaml", "--out", "a.json", "--out", "b.json"])).toThrow(/more than once/);
    expect(() => parseArgs(["spec.yaml", "--header", "nosplit"])).toThrow(/split by/);
    expect(() => parseArgs(["spec.yaml", "--base-url", "ftp://files.example"])).toThrow(/http or https/);
  });
});
