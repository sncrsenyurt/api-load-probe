import { describe, expect, it } from "vitest";
import { fillRequest } from "../src/fill-request.js";
import { parseOpenApi } from "../src/openapi-read.js";

const shop = `
openapi: 3.0.3
info:
  title: Shop
  version: "1"
paths:
  /items/{id}:
    parameters:
      - $ref: "#/components/parameters/ItemId"
      - name: q
        in: query
        schema:
          type: string
          default: boots
      - name: sort
        in: query
        schema:
          type: string
          enum: [new, old]
      - name: extra
        in: query
        schema:
          type: string
    get:
      operationId: getItem
    post:
      operationId: createItem
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: integer
            example: 9
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/Item"
  /notes:
    put:
      operationId: putNote
      requestBody:
        content:
          application/json:
            example:
              title: hello
              published: true
            schema:
              type: object
              properties:
                title:
                  type: string
                  example: ignored
components:
  parameters:
    ItemId:
      name: id
      in: path
      required: true
      schema:
        type: integer
        example: 15
  schemas:
    Item:
      allOf:
        - type: object
          required: [sku]
          properties:
            sku:
              type: string
              format: uuid
            qty:
              type: integer
              default: 3
        - type: object
          properties:
            tag:
              type: string
              enum: [sale, fresh]
            note:
              type: string
            when:
              type: string
              format: date-time
            flag:
              type: boolean
            labels:
              type: array
              items:
                type: string
`;

describe("fillRequest", () => {
  const ops = parseOpenApi(shop).operations;

  it("uses examples, then defaults, then the first enum, then a type fallback", () => {
    const getItem = ops.find((op) => op.operationId === "getItem");
    const createItem = ops.find((op) => op.operationId === "createItem");
    expect(getItem).toBeTruthy();
    expect(createItem).toBeTruthy();

    expect(fillRequest(getItem!)).toEqual({
      operationId: "getItem",
      method: "GET",
      path: "/items/15",
      query: [
        ["q", "boots"],
        ["sort", "new"],
      ],
    });

    expect(fillRequest(createItem!)).toEqual({
      operationId: "createItem",
      method: "POST",
      path: "/items/9",
      query: [
        ["q", "boots"],
        ["sort", "new"],
      ],
      json: {
        sku: "00000000-0000-4000-8000-000000000001",
        qty: 3,
        tag: "sale",
        note: "sample",
        when: "2020-01-02T03:04:05.000Z",
        flag: true,
        labels: ["sample"],
      },
    });
  });

  it("prefers a body example over the schema", () => {
    const putNote = ops.find((op) => op.operationId === "putNote");
    expect(fillRequest(putNote!).json).toEqual({ title: "hello", published: true });
  });

  it("fills a bare path param and names the call from the method", () => {
    const sheet = parseOpenApi(`
openapi: 3.0.3
info: { title: Pets, version: "1" }
paths:
  /pets/{id}:
    delete:
      responses:
        "204":
          description: gone
`);
    expect(fillRequest(sheet.operations[0]!)).toEqual({
      operationId: "DELETE /pets/{id}",
      method: "DELETE",
      path: "/pets/sample",
      query: [],
    });
  });

  it("keeps a required query param when the spec gives no hint", () => {
    const sheet = parseOpenApi(`
openapi: 3.0.3
info: { title: Search, version: "1" }
paths:
  /search:
    get:
      operationId: search
      parameters:
        - name: term
          in: query
          required: true
          schema:
            type: string
            format: email
`);
    expect(fillRequest(sheet.operations[0]!).query).toEqual([["term", "ada@example.com"]]);
  });
});
