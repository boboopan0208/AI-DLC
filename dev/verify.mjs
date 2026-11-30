import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { authorize, json as call, login, openBrowser, signIn, state, tenantId } from "./verify-client.mjs";

const checkpoint = new URL("verified-project.json", state);
const phase = process.argv[2];

async function verifyOwnerIsolation(adminHeaders, tenantId, projectId) {
  const username = `dlc${randomBytes(5).toString("hex")}`;
  const password = `Qa9${randomBytes(6).toString("hex")}`;
  const user = await call("/system/user/create", {
    headers: adminHeaders, data: { username, password, nickname: "项目权限验收" },
  });
  assert.equal(user.code, 0, `Could not create temporary test account: ${user.code}`);
  try {
    const headers = await authorize(username, password, tenantId);
    const reply = await call("/dlc/projects", { headers });
    assert.equal(reply.code, 0);
    assert.ok(!reply.data.some(project => project.id === projectId), "Another account can see the owner's project.");
  } finally {
    const removed = await call(`/system/user/delete?id=${encodeURIComponent(user.data)}`, {
      headers: adminHeaders, method: "DELETE",
    });
    assert.equal(removed.code, 0, "Could not clean up the temporary test account.");
  }
}

async function verifyBrowser(projectName, create) {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await signIn(page, "/dlc/projects");
    await page.getByRole("heading", { name: "项目概览", exact: true }).waitFor();

    if (create) {
      await page.getByRole("button", { name: "新建项目", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "新建项目" });
      await dialog.getByRole("textbox", { name: "项目名称" }).fill(projectName);
      await dialog.getByRole("textbox", { name: "项目说明" }).fill("采购申请、审批和结果查询。");
      await dialog.getByRole("button", { name: "创建项目", exact: true }).click();
    }

    await page.getByRole("button", { name: projectName, exact: true }).waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: projectName, exact: true }).waitFor();
  } finally {
    await browser.close();
  }
}

async function main() {
  assert.ok(["create", "after-restart"].includes(phase), "Use create or after-restart.");
  const tenant = await tenantId();
  const headers = await authorize(login.username, login.password, tenant);

  const getProjects = async () => {
    const list = await call("/dlc/projects", { headers });
    assert.equal(list.code, 0);
    assert.ok(Array.isArray(list.data));
    return list.data;
  };

  if (phase === "create") {
    const anonymous = await call("/dlc/projects", { headers: { "tenant-id": tenant } });
    assert.equal(anonymous.code, 401);
    const blank = await call("/dlc/projects", { headers, data: { name: "  " } });
    assert.notEqual(blank.code, 0);
    const existing = (await getProjects()).find(project => project.name === "采购审批系统");
    const projectName = existing ? `采购审批系统 · 验收 ${Date.now()}` : "采购审批系统";
    await verifyBrowser(projectName, true);
    const project = (await getProjects()).find(item => item.name === projectName);
    assert.ok(project?.id, "Project created in browser must be visible through the API.");
    await verifyOwnerIsolation(headers, tenant, project.id);
    await writeFile(checkpoint, JSON.stringify({ id: project.id, name: project.name }));
    console.log("PASS: real login, anonymous and other-account access blocked, validation, browser creates and reloads a database project");
  } else {
    const previous = JSON.parse(await readFile(checkpoint, "utf8"));
    const project = (await getProjects()).find(item => item.id === previous.id);
    assert.equal(project?.name, previous.name, "The same project ID must survive the restart.");
    await verifyBrowser(previous.name, false);
    console.log("PASS: the same project ID is readable in the API and browser after restart");
  }
}

try {
  await main();
} catch (error) {
  console.error(String(error.stack || error).replaceAll(login.password, "[redacted]"));
  process.exitCode = 1;
}
