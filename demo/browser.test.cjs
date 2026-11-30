const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");

const { chromium } = require(process.env.DLC_PLAYWRIGHT_MODULE || "playwright");
const url = pathToFileURL(path.join(__dirname, "index.html")).href;
const screenshotDirectory = process.env.DLC_SCREENSHOT_DIR;

test("desktop and mobile demo workflows complete in Chromium", { timeout: 60000 }, async () => {
  const originalDirectory = process.cwd();
  let browser;
  try {
    process.chdir(os.tmpdir());
    browser = await chromium.launch({ executablePath: process.env.DLC_CHROMIUM_EXECUTABLE });
  } finally {
    process.chdir(originalDirectory);
  }
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const button = label => page.getByRole("button", { name: label, exact: true });
    const modal = () => page.getByRole("dialog");
    const nav = label => page.getByRole("navigation").getByRole("link", { name: label, exact: true });
    const heading = label => page.getByRole("heading", { name: label, exact: true }).first().waitFor();
    const submit = label => modal().getByRole("button", { name: label, exact: true }).click();

    await page.goto(url);
    await heading("项目概览");
    await heading("采购审批系统");
    if (screenshotDirectory) await page.screenshot({ path: path.join(screenshotDirectory, "ai-dlc-overview.png"), fullPage: true });

    await page.getByRole("link", { name: /采购申请与审批流程/ }).click();
    await heading("采购申请与审批流程");
    const downloadPromise = page.waitForEvent("download");
    await button("导出 Word").click();
    assert.match((await downloadPromise).suggestedFilename(), /-v1\.0\.docx$/);

    await page.getByRole("button", { name: /^切换项目/ }).click();
    await submit("新建项目");
    await modal().getByLabel("项目名称").fill("供应商准入试点");
    await modal().getByLabel("目标交付日").fill("2026-12-21");
    await submit("创建项目");
    await heading("供应商准入试点");
    await button("项目成员").click();
    await submit("邀请成员");
    await modal().getByLabel("成员姓名").fill("王宁");
    await submit("添加成员");
    await modal().getByText("王宁", { exact: true }).waitFor();
    await page.keyboard.press("Escape");

    await button("新建需求").click();
    await modal().getByLabel("需求名称").fill("供应商准入需求");
    await modal().getByLabel("需求简述").fill("供应商提交准入资料，采购管理员审批。");
    await modal().locator('input[type="file"]').setInputFiles({
      name: "试点纪要.txt", mimeType: "text/plain", buffer: Buffer.from("模拟文件"),
    });
    await submit("生成需求草稿");
    await heading("供应商准入需求");
    await page.getByText("试点纪要.txt", { exact: true }).waitFor();
    await button("编辑草稿").click();
    await modal().getByLabel("业务目标").fill("集中审查供应商资质。");
    await submit("保存草稿");
    await page.getByText("集中审查供应商资质。", { exact: true }).waitFor();
    await button("AI 改写").first().click();
    await submit("应用改写");
    await button("确认定版").click();
    await submit("确认定版");
    await page.getByText("已定版 · v1.0", { exact: true }).waitFor();

    await button("生成原型").click();
    await modal().getByLabel("原型名称").fill("供应商准入评审");
    await submit("生成原型");
    await heading("原型管理");
    if (screenshotDirectory) await page.screenshot({ path: path.join(screenshotDirectory, "ai-dlc-prototype.png"), fullPage: true });
    await page.locator(".wire-content").getByRole("button", { name: "提交申请" }).click();
    await heading("审批处理");
    await button("同意审批").click();
    await page.getByText("审批已完成", { exact: true }).waitFor();
    await button("编辑当前页").click();
    await modal().getByLabel("页面标题").fill("查看准入结果");
    await modal().getByLabel("结果提示").fill("供应商审批通过");
    await submit("保存页面");
    await heading("查看准入结果");
    await page.getByText("供应商审批通过", { exact: true }).waitFor();
    await page.getByRole("link", { name: "供应商准入需求 · v1.0" }).click();
    await heading("供应商准入需求");

    await button("生成项目计划").click();
    await submit("生成计划草稿");
    await heading("项目计划");
    await button("新增任务").click();
    await modal().getByLabel("任务名称").fill("复核试点范围");
    await modal().getByLabel("负责人").selectOption("王宁");
    await submit("保存任务");
    await page.getByLabel("复核试点范围状态").selectOption("已完成");
    await page.getByText("已完成 1 / 5 项任务").waitFor();
    await button("发布计划").click();
    await submit("确认发布");
    await page.getByText("已发布", { exact: true }).waitFor();
    await page.getByRole("link", { name: "供应商准入需求 · v1.0" }).click();
    await button("新建修订").click();
    await button("确认定版").click();
    await submit("确认定版");
    await page.getByText("已定版 · v2.0", { exact: true }).waitFor();
    await nav("项目计划").click();
    await page.getByText("需求已有新版本", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("复核试点范围", { exact: true }).waitFor();

    await nav("需求管理").click();
    await page.getByRole("searchbox").fill("找不到的需求");
    await heading("暂无匹配需求");
    await page.getByRole("searchbox").fill("REQ-001");
    await page.getByRole("table", { name: "需求列表" }).getByText("供应商准入需求").waitFor();

    await nav("系统管理").click();
    await button("模型管理").click();
    await button("测试连接").click();
    await page.getByRole("status").getByText("模拟连接测试通过").waitFor();
    await button("停用").click();
    assert.equal(await button("测试连接").isDisabled(), true);
    await button("启用").click();
    await button("生成任务与审计").click();
    await page.getByRole("table", { name: "生成任务与审计" }).getByText("发布项目计划", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: /^切换项目/ }).click();
    await modal().getByRole("button", { name: /采购审批系统/ }).click();
    await heading("采购审批系统");
    await nav("需求管理").click();
    await page.getByRole("table", { name: "需求列表" }).getByText("采购申请与审批流程").waitFor();
    assert.equal(await page.getByText("供应商准入需求", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.goto(url);
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (screenshotDirectory) await mobile.screenshot({ path: path.join(screenshotDirectory, "ai-dlc-mobile.png"), fullPage: true });
    await mobile.getByRole("button", { name: "切换导航" }).click();
    await mobile.getByRole("navigation").getByRole("link", { name: "项目计划" }).click();
    await mobile.getByRole("heading", { name: "项目计划", exact: true }).waitFor();
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally {
    await browser.close();
  }
});
