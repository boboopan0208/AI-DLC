const assert = require("node:assert/strict");
const test = require("node:test");
const state = require("./state.js");
const { makeDocument } = require("./export.js");

test("seed has a linked requirement, prototype and published plan", () => {
  const { projects: [project] } = state.makeSeed();
  const [source] = state.sources(project);
  assert.equal(source.id, "REQ-001");
  assert.deepEqual(project.prototypes[0].source, source);
  assert.deepEqual(project.plan.source, source);
  assert.equal(project.plan.published, true);
  assert.deepEqual(state.progress(project.plan), { done: 2, total: 6, percent: 33 });
  assert.equal(state.nextMilestone(project.plan).name, "开发联调");
});

test("revision preserves published snapshots and original downstream source", () => {
  const { projects: [project] } = state.makeSeed();
  const requirement = project.requirements.find(item => item.id === "REQ-001");
  const [source] = state.sources(project);
  const before = requirement.versions[0].fields.goal;
  state.startRevision(requirement);
  requirement.draft.goal = "新的业务目标";
  const current = state.publishRequirement(requirement);
  assert.equal(current.number, 2);
  assert.equal(requirement.versions[1].fields.goal, before);
  assert.equal(project.prototypes[0].source.number, 1);
  assert.equal(state.isStale(project, source), true);
  assert.deepEqual(state.getSource(project, "REQ-001:1"), source);
  assert.throws(() => state.publishRequirement(requirement), /草稿/);
});

test("new projects have independent requirements and can persist locally", () => {
  const snapshot = state.makeSeed();
  const project = state.createProject({ name: "新项目", visibility: "个人项目" });
  snapshot.projects.push(project);
  snapshot.activeProject = project.id;
  const requirement = state.createRequirement(project, {
    title: "新需求", brief: "业务简述", complexity: "简版",
  });
  assert.equal(requirement.id, "REQ-001");
  assert.equal(snapshot.projects[0].requirements.length, 2);
  assert.deepEqual(state.sources(project), []);
  state.publishRequirement(requirement);
  const plan = state.startPlan(project, state.sources(project)[0], "2026-12-24");
  assert.equal(plan.milestones[0].date, "");
  assert.equal(plan.published, false);
  const storage = {
    setItem(_key, value) { this.value = value; },
    getItem() { return this.value; },
  };
  assert.equal(state.saveState(storage, snapshot), true);
  assert.deepEqual(state.loadState(storage), snapshot);
  assert.equal(state.loadState({ getItem: () => "bad-json" }).projects.length, 1);
});

test("Word export stores valid OOXML parts and escapes document content", async () => {
  const { projects: [project] } = state.makeSeed();
  const requirement = project.requirements.find(item => item.versions.length);
  requirement.title = "采购 <审批> & 执行";
  const blob = makeDocument(project, requirement, requirement.versions[0], state.sections);
  const zip = Buffer.from(await blob.arrayBuffer());
  const parts = {};
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const nameSize = zip.readUInt16LE(offset + 26);
    const dataSize = zip.readUInt32LE(offset + 18);
    const name = zip.toString("utf8", offset + 30, offset + 30 + nameSize);
    const contentOffset = offset + 30 + nameSize;
    parts[name] = zip.toString("utf8", contentOffset, contentOffset + dataSize);
    offset = contentOffset + dataSize;
  }
  assert.equal(zip.readUInt32LE(offset), 0x02014b50);
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.deepEqual(Object.keys(parts), ["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  assert.match(parts["word/document.xml"], /采购 &lt;审批&gt; &amp; 执行/);
  assert.match(parts["word/document.xml"], /REQ-001 · v1\.0/);
});
