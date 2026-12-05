import { beforeAll, describe, expect, test } from "bun:test";
import express from "express";
import request from "supertest";
import {
  initializeDatabase,
  createUser,
  createSet,
  createEntry,
  upsertWorkflowNodes,
  upsertWorkflowEdges,
  getWorkflowNodes,
  getLatestWorkflowRun,
  getNodeResults,
  type Set,
} from "@repo/db";
import { fireWorkflow, topologicalSort } from "../src/services/workflowEngine.ts";
import workflowRoute from "../src/routes/api/workflow.ts";

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  (res as any).locals.user = { id: 1 };
  next();
});
app.use("/api/set", workflowRoute);

let counter = 0;

beforeAll(async () => {
  process.env.FORMA_DB_PATH = ":memory:";
  process.env.AI_ENCRYPTION_KEY =
    process.env.AI_ENCRYPTION_KEY ?? "test-encryption-key-0123456789abcd";
  await initializeDatabase();
  await createUser("workflowuser", "workflow@example.com", "hash");
});

async function makeSet(): Promise<Set> {
  counter += 1;
  const set = await createSet({
    userId: 1,
    name: `wfset-${counter}`,
    description: null,
    fields: [],
    templates: ["badge.html"],
  });
  if (!set) throw new Error("failed to create set");
  return set;
}

function node(nodeId: string, type: string) {
  return { nodeId, type, positionX: 0, positionY: 0, config: "{}" };
}

function edge(edgeId: string, sourceNodeId: string, targetNodeId: string) {
  return { edgeId, sourceNodeId, targetNodeId };
}

describe("topologicalSort", () => {
  test("orders a linear graph into layers", () => {
    const layers = topologicalSort(
      [node("r", "record"), node("t", "template"), node("d", "destination")].map(
        (n) => ({ ...n, config: {}, positionX: 0, positionY: 0 }),
      ),
      [
        { sourceNodeId: "r", targetNodeId: "t" },
        { sourceNodeId: "t", targetNodeId: "d" },
      ],
    );
    expect(layers.map((l) => l.map((n) => n.nodeId))).toEqual([
      ["r"],
      ["t"],
      ["d"],
    ]);
  });

  test("groups independent branches into the same layer", () => {
    const layers = topologicalSort(
      ["r", "t1", "t2", "d"].map((id) => ({
        nodeId: id,
        type: id === "r" ? "record" : id === "d" ? "destination" : "template",
        config: {},
        positionX: 0,
        positionY: 0,
      })),
      [
        { sourceNodeId: "r", targetNodeId: "t1" },
        { sourceNodeId: "r", targetNodeId: "t2" },
        { sourceNodeId: "t1", targetNodeId: "d" },
        { sourceNodeId: "t2", targetNodeId: "d" },
      ],
    );
    expect(layers.map((l) => l.map((n) => n.nodeId).sort())).toEqual([
      ["r"],
      ["t1", "t2"],
      ["d"],
    ]);
  });

  test("omits cyclic nodes from the returned layers", () => {
    const layers = topologicalSort(
      [
        { nodeId: "a", type: "template", config: {}, positionX: 0, positionY: 0 },
        { nodeId: "b", type: "destination", config: {}, positionX: 0, positionY: 0 },
      ],
      [
        { sourceNodeId: "a", targetNodeId: "b" },
        { sourceNodeId: "b", targetNodeId: "a" },
      ],
    );
    expect(layers.flat().length).toBe(0);
  });
});

describe("workflow route validation", () => {
  test("accepts a valid graph and returns it on GET", async () => {
    const set = await makeSet();
    const res = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({
        nodes: [node("record", "record"), node("d1", "destination")],
        edges: [edge("e1", "record", "d1")],
      });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const nodes = await getWorkflowNodes(set.id);
    expect(nodes.map((n) => n.nodeId).sort()).toEqual(["d1", "record"]);

    const get = await request(app).get(`/api/set/${set.id}/workflow`);
    expect(get.status).toBe(200);
    expect(get.body.edges).toHaveLength(1);
  });

  test("rejects template -> template chaining", async () => {
    const set = await makeSet();
    const res = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({
        nodes: [node("t1", "template"), node("t2", "template")],
        edges: [edge("e1", "t1", "t2")],
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("cannot connect template");
  });

  test("rejects a destination node as source (terminal)", async () => {
    const set = await makeSet();
    const res = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({
        nodes: [node("d1", "destination"), node("t1", "template")],
        edges: [edge("e1", "d1", "t1")],
      });
    expect(res.status).toBe(400);
  });

  test("rejects more outputs than the record node allows", async () => {
    const set = await makeSet();
    const res = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({
        nodes: [
          node("record", "record"),
          node("d1", "destination"),
          node("d2", "destination"),
          node("d3", "destination"),
        ],
        edges: [
          edge("e1", "record", "d1"),
          edge("e2", "record", "d2"),
          edge("e3", "record", "d3"),
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("too many outputs");
  });

  test("rejects more inputs than the template node allows", async () => {
    const set = await makeSet();
    const res = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({
        nodes: [
          node("r1", "record"),
          node("r2", "record"),
          node("r3", "record"),
          node("t1", "template"),
        ],
        edges: [
          edge("e1", "r1", "t1"),
          edge("e2", "r2", "t1"),
          edge("e3", "r3", "t1"),
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("too many inputs");
  });

  test("rejects unknown node types and dangling edges", async () => {
    const set = await makeSet();
    const badType = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({ nodes: [node("x", "bogus")], edges: [] });
    expect(badType.status).toBe(400);

    const dangling = await request(app)
      .put(`/api/set/${set.id}/workflow`)
      .send({
        nodes: [node("record", "record")],
        edges: [edge("e1", "record", "ghost")],
      });
    expect(dangling.status).toBe(400);
  });

  test("rejects requests without a user", async () => {
    const noAuth = express();
    noAuth.use(express.json());
    noAuth.use("/api/set", workflowRoute);
    const set = await makeSet();
    const res = await request(noAuth)
      .get(`/api/set/${set.id}/workflow`);
    expect(res.status).toBe(401);
  });
});

describe("fireWorkflow", () => {
  test("falls back to an empty success when no workflow exists", async () => {
    const set = await makeSet();
    const entry = await createEntry({ setId: set.id, data: { name: "Ada" } });
    const result = await fireWorkflow({
      userId: 1,
      set,
      entry: entry!,
      event: "add",
    });
    expect(result.runId).toBe(0);
    expect(result.status).toBe("success");
    expect(result.nodeResults).toHaveLength(0);
  });

  test("runs record and destination nodes and stores the latest run", async () => {
    const set = await makeSet();
    await upsertWorkflowNodes(
      set.id,
      [node("record", "record"), node("d1", "destination")].map((n) => ({ ...n, setId: set.id })),
    );
    await upsertWorkflowEdges(
      set.id,
      [edge("e1", "record", "d1")].map((e) => ({ ...e, setId: set.id })),
    );
    const entry = await createEntry({ setId: set.id, data: { name: "Ada" } });

    const result = await fireWorkflow({ userId: 1, set, entry: entry!, event: "add" });
    expect(result.status).toBe("success");
    const byType = Object.fromEntries(result.nodeResults.map((r) => [r.type, r]));
    expect(byType.record?.status).toBe("success");
    expect(byType.destination?.status).toBe("success");

    const run = await getLatestWorkflowRun(set.id);
    expect(run).not.toBeNull();
    expect(run!.status).toBe("success");
    const results = await getNodeResults(run!.id);
    expect(results).toHaveLength(2);
  });

  test("fails the run and reports nodes when the graph has a cycle", async () => {
    const set = await makeSet();
    await upsertWorkflowNodes(
      set.id,
      [node("a", "template"), node("b", "destination")].map((n) => ({ ...n, setId: set.id })),
    );
    await upsertWorkflowEdges(
      set.id,
      [edge("e1", "a", "b"), edge("e2", "b", "a")].map((e) => ({ ...e, setId: set.id })),
    );
    const entry = await createEntry({ setId: set.id, data: { name: "Ada" } });

    const result = await fireWorkflow({ userId: 1, set, entry: entry!, event: "add" });
    expect(result.status).toBe("failed");
    expect(result.nodeResults).toHaveLength(2);
    for (const r of result.nodeResults) {
      expect(r.status).toBe("failed");
      expect(r.error).toContain("cycle");
    }

    const run = await getLatestWorkflowRun(set.id);
    expect(run!.status).toBe("failed");
  });

  test("marks unknown node types as skipped without failing the run", async () => {
    const set = await makeSet();
    await upsertWorkflowNodes(
      set.id,
      [node("record", "record"), node("x", "bogus")].map((n) => ({ ...n, setId: set.id })),
    );
    await upsertWorkflowEdges(set.id, []);
    const entry = await createEntry({ setId: set.id, data: { name: "Ada" } });

    const result = await fireWorkflow({ userId: 1, set, entry: entry!, event: "add" });
    expect(result.status).toBe("success");
    const bogus = result.nodeResults.find((r) => r.nodeId === "x");
    expect(bogus?.status).toBe("skipped");
  });
});
