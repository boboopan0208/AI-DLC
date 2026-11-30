(() => {
  "use strict";

  const data = globalThis.DlcState;
  const root = document.querySelector("#app");
  const dialog = document.querySelector("#dialog");
  const notice = document.querySelector("#notice");
  let storage;
  try { storage = globalThis.localStorage; } catch { /* Local files can have storage disabled. */ }
  const state = data.loadState(storage);
  const routes = {
    overview: ["项目概览", "overview"],
    requirements: ["需求管理", "file"],
    prototypes: ["原型管理", "prototype"],
    plan: ["项目计划", "calendar"],
    admin: ["系统管理", "settings"],
  };
  const adminTabs = ["组织与用户", "角色与权限", "项目治理", "模型管理", "模板管理", "主数据管理", "生成任务与审计"];
  const icons = {
    logo: '<path d="m12 2.8 8 4.6v9.2l-8 4.6-8-4.6V7.4L12 2.8z"/><path d="m4 7.4 8 4.6 8-4.6m-8 4.6v9.2m4-11.5-8-4.6"/>',
    overview: '<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
    file: '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10z"/><path d="M13 3v7h7M8 14h8m-8 3h6"/>',
    prototype: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-12 0v11m3-7h5m-5 3h3"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-14 5h3m4 0h3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M10 3h4l.7 2.6 2 .9 2.5-1.2 2 3.5-1.8 1.8v2.3l1.8 1.8-2 3.5-2.5-1.2-2 .9-.7 2.6h-4l-.7-2.6-2-.9-2.5 1.2-2-3.5 1.8-1.8v-2.3L2.8 8.8l2-3.5 2.5 1.2 2-.9L10 3z"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    chevron: '<path d="m7 10 5 5 5-5"/>',
    crumb: '<path d="m10 7 5 5-5 5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-15a3 3 0 0 1 0 6m4 9v-2a4 4 0 0 0-3-3.9"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    spark: '<path d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9L12 2zm7 13v6m-3-3h6M4 3v4M2 5h4"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    edit: '<path d="m14 6 4 4M4 20l4.4-.9L20 7.5 16.5 4 5 15.6 4 20z"/>',
    download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
    link: '<path d="M10 14l4-4m-6 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 8a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1"/>',
    upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.1"/>',
  };

  let selectedRequirement;
  let selectedVersion;
  let selectedPrototype;
  let prototypePage = 0;
  let activeAdminTab = 0;
  let requirementFilter = "全部";
  let requirementQuery = "";
  let mobileNav = false;
  let toastTimer;

  const project = () => state.projects.find(item => item.id === state.activeProject);
  const currentRoute = () => {
    const route = location.hash.slice(1).split("/")[0];
    return Object.hasOwn(routes, route) ? route : "overview";
  };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
  const badge = (label, kind = "neutral") => `<span class="badge ${kind}">${esc(label)}</span>`;
  const versionLabel = number => `v${number}.0`;
  const button = (label, action, options = {}) => {
    const { style = "secondary", symbol, value = "", disabled = false } = options;
    return `<button type="button" class="btn ${style}" data-action="${action}" data-value="${esc(value)}"${disabled ? " disabled" : ""}>${symbol ? icon(symbol, 16) : ""}${esc(label)}</button>`;
  };
  const routeLink = (route, label, classes = "") => `<a class="${classes}" href="#${route}">${esc(label)}</a>`;
  const options = (values, selected) => values.map(value => `<option${value === selected ? " selected" : ""}>${esc(value)}</option>`).join("");
  const dateLabel = value => {
    if (!value) return "待确认";
    const [, month, day] = value.split("-");
    return `${Number(month)}月${Number(day)}日`;
  };
  const taskDate = value => value ? `<time datetime="${esc(value)}">${dateLabel(value)}</time>` : "待确认";
  const sectionHead = (title, action = "") => `<div class="section-head"><h2>${esc(title)}</h2>${action}</div>`;
  const pageHead = (title, description, actions = "") => `<header class="page-head"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="actions">${actions}</div></header>`;
  const empty = (symbol, title, description, action = "") => `<div class="empty"><span class="tile blue">${icon(symbol, 22)}</span><h2>${esc(title)}</h2><p>${esc(description)}</p>${action}</div>`;
  const table = (headers, rows, label) => `<div class="table-scroll"><table aria-label="${esc(label)}"><thead><tr>${headers.map(header => `<th scope="col">${esc(header)}</th>`).join("")}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

  function navItem(route) {
    const [label, symbol] = routes[route];
    const active = currentRoute() === route;
    return `<a href="#${route}" class="nav-item${active ? " active" : ""}"${active ? ' aria-current="page"' : ""}>${icon(symbol, 19)}<span>${label}</span></a>`;
  }

  function render() {
    const currentProject = project();
    const route = currentRoute();
    const views = { overview, requirements, prototypes, plan: planView, admin };
    document.title = `${routes[route][0]} · AI DLC`;
    root.innerHTML = `
      <aside class="sidebar${mobileNav ? " opened" : ""}" aria-label="导航栏">
        <a class="brand" href="#overview"><span class="brand-mark">${icon("logo", 23)}</span><span><strong>AI DLC</strong><small>研发交付工作台</small></span></a>
        <button type="button" class="project-picker" data-action="projects" aria-label="切换项目，当前为${esc(currentProject.name)}">
          <span class="tile blue">${icon("folder", 17)}</span><span class="project-picker-text"><small>当前项目</small><strong>${esc(currentProject.name)}</strong></span>${icon("chevron", 17)}
        </button>
        <nav aria-label="主导航"><div class="nav-label">项目工作区</div>
          ${["overview", "requirements", "prototypes", "plan"].map(navItem).join("")}
          <div class="nav-label system-label">平台管理</div>${navItem("admin")}
        </nav>
        <div class="sidebar-bottom"><span class="avatar avatar-user">林</span><span><strong>林悦</strong><small>企业研发中心</small></span></div>
      </aside>
      ${mobileNav ? '<button class="nav-scrim" type="button" data-action="toggle-nav" aria-label="关闭导航"></button>' : ""}
      <div class="workspace">
        <header class="topbar">
          <button class="icon-button mobile-toggle" type="button" data-action="toggle-nav" aria-label="切换导航" aria-expanded="${mobileNav}">${icon("menu")}</button>
          <div class="breadcrumbs"><span>工作台</span>${icon("crumb", 15)}<span>${esc(route === "admin" ? "平台管理" : currentProject.name)}</span>${icon("crumb", 15)}<strong>${routes[route][0]}</strong></div>
          <span class="demo-label"><span></span>演示环境</span>
        </header>
        <main id="main-content" class="main" tabindex="-1">${views[route](currentProject)}</main>
      </div>`;
  }

  function summaryMetric(symbol, tone, title, value, detail, route) {
    return `<a class="metric card" href="#${route}"><div class="metric-top"><span class="tile ${tone}">${icon(symbol, 19)}</span><span>${esc(title)}</span></div><strong>${esc(value)}</strong><small>${esc(detail)}</small></a>`;
  }

  function milestoneList(plan) {
    if (!plan) return '<p class="muted inset">生成项目计划后，这里会显示里程碑。</p>';
    const next = data.nextMilestone(plan);
    return `<ol class="milestones">${plan.milestones.map(milestone => {
      const tasks = plan.tasks.filter(task => task.milestone === milestone.name);
      const done = tasks.length > 0 && tasks.every(task => task.status === "已完成");
      const kind = done ? "done" : milestone === next ? "next" : "later";
      return `<li><span class="milestone-node ${kind}">${done ? icon("check", 12) : ""}</span><div><strong>${esc(milestone.name)}</strong><span>${dateLabel(milestone.date)}</span></div>${badge(done ? "已完成" : milestone === next ? "下一里程碑" : "待开始", done ? "green" : milestone === next ? "blue" : "neutral")}</li>`;
    }).join("")}</ol>`;
  }

  function overview(item) {
    const published = item.requirements.filter(requirement => requirement.versions.length);
    const stats = data.progress(item.plan);
    const next = data.nextMilestone(item.plan);
    const latest = published[0];
    const recent = [
      ["file", "blue", latest?.title ?? "需求文档", latest ? `需求文档 · ${versionLabel(latest.versions[0].number)}` : "按模板生成并确认需求", latest ? badge("已定版", "green") : badge("待创建"), "requirements"],
      ["prototype", "purple", item.prototypes[0]?.name ?? "交互原型", item.prototypes[0] ? `交互原型 · ${item.prototypes[0].pages.length} 个页面` : "从已定版需求生成", item.prototypes.length ? badge("可预览", "purple") : badge("待创建"), "prototypes"],
      ["calendar", "teal", "交付里程碑计划", item.plan ? `项目计划 · ${item.plan.tasks.length} 项任务` : "从已定版需求生成", badge(item.plan?.published ? "已发布" : item.plan ? "草稿" : "待创建", item.plan?.published ? "blue" : "neutral"), "plan"],
    ];
    const tasks = item.plan?.tasks.filter(task => task.status !== "已完成").slice(0, 4) ?? [];
    return `
      ${pageHead("项目概览", "查看项目进展，继续处理需求、原型和交付计划。",
        button("项目成员", "members", { symbol: "users" }) + button("新建需求", "new-requirement", { style: "primary", symbol: "plus" }))}
      <section class="hero" aria-labelledby="project-heading">
        <div class="hero-copy">
          <div class="hero-tag">${icon("folder", 15)}${esc(item.visibility)}</div>
          <h2 id="project-heading">${esc(item.name)}</h2>
          <p>${esc(item.description || item.type)}</p>
          <div class="hero-meta"><span>${icon("users", 16)}${esc(item.members[0].name)}</span><span>${icon("calendar", 16)}${item.deadline ? `目标交付 ${dateLabel(item.deadline)}` : "交付日期待确定"}</span></div>
        </div>
        <div class="hero-graphic" aria-hidden="true">
          <div class="graphic-grid"></div>
          <div class="graph-line trunk"></div><div class="graph-line branch"></div>
          <div class="graphic-node node-source">${icon("file", 29)}</div>
          <div class="graphic-node node-prototype">${icon("prototype", 23)}</div>
          <div class="graphic-node node-plan">${icon("calendar", 23)}</div>
          <span class="graphic-point point-one"></span><span class="graphic-point point-two"></span>
        </div>
      </section>
      <section class="metrics" aria-label="项目关键数据">
        ${summaryMetric("file", "blue", "已定版需求", published.length, `${item.requirements.filter(requirement => requirement.draft).length} 份草稿待处理`, "requirements")}
        ${summaryMetric("prototype", "purple", "交互原型", item.prototypes.length, item.prototypes.length ? `${item.prototypes[0].pages.length} 个可预览页面` : "从需求生成", "prototypes")}
        ${summaryMetric("target", "teal", "任务完成", `${stats.done} / ${stats.total}`, `完成率 ${stats.percent}%`, "plan")}
        ${summaryMetric("calendar", "amber", "下一里程碑", next ? dateLabel(next.date) : "待安排", next?.name ?? "查看项目计划", "plan")}
      </section>
      <div class="overview-grid">
        <section class="card">${sectionHead("项目成果")}
          <div class="artifact-list">${recent.map(([symbol, tone, title, subtitle, stateBadge, route]) => `
            <a class="artifact" href="#${route === "requirements" && latest ? `requirements/${latest.id}/${latest.versions[0].number}` : route}"><span class="tile ${tone}">${icon(symbol, 19)}</span>
              <span class="artifact-label"><strong>${esc(title)}</strong><small>${esc(subtitle)}</small></span>${stateBadge}${icon("crumb", 15)}</a>`).join("")}</div>
        </section>
        <section class="card">${sectionHead("近期里程碑", routeLink("plan", "查看计划", "text-link"))}${milestoneList(item.plan)}</section>
      </div>
      ${tasks.length ? `<section class="card task-overview">${sectionHead("近期任务", routeLink("plan", "查看全部", "text-link"))}
        ${table(["任务", "负责人", "截止日期", "状态"], tasks.map(task => [
          `<strong>${esc(task.name)}</strong>`, esc(task.owner), taskDate(task.due), taskBadge(task.status),
        ]), "近期任务")}</section>` : ""}`;
  }

  const taskBadge = status => badge(status, { "进行中": "blue", "已完成": "green" }[status] ?? "neutral");

  function requirements(item) {
    const requirement = item.requirements.find(record => record.id === selectedRequirement);
    if (requirement) return requirementDetail(item, requirement);

    return `${pageHead("需求管理", "整理需求素材、评审草稿并发布正式版本。",
      button("新建需求", "new-requirement", { symbol: "plus", style: "primary" }))}
      <section class="card">
        <div class="toolbar"><div class="segmented" role="group" aria-label="需求状态">${["全部", "草稿", "已定版"].map(filter =>
          `<button type="button" data-action="requirement-filter" data-value="${filter}" aria-pressed="${filter === requirementFilter}">${filter}</button>`).join("")}</div>
          <label class="search-field">${icon("search", 17)}<input id="requirement-search" type="search" placeholder="搜索需求名称或编号" aria-label="搜索需求名称或编号" value="${esc(requirementQuery)}"></label>
        </div>
        <div id="requirement-results">${requirementResults(item)}</div>
      </section>`;
  }

  function requirementResults(item) {
    const query = requirementQuery.trim().toLocaleLowerCase();
    const results = item.requirements.filter(requirement => {
      const matchesStatus = requirementFilter === "全部" ||
        (requirementFilter === "草稿" && requirement.draft) ||
        (requirementFilter === "已定版" && requirement.versions.length);
      return matchesStatus && `${requirement.id} ${requirement.title}`.toLocaleLowerCase().includes(query);
    });
    if (!results.length) return empty("file", "暂无匹配需求", "创建新需求，或调整当前筛选条件。");
    return table(["需求名称", "模板", "状态", "最新版本", "操作"], results.map(requirement => [
      `<div class="cell-title"><span class="tile blue">${icon("file", 17)}</span><span><strong>${esc(requirement.title)}</strong><small>${requirement.id}</small></span></div>`,
      esc(requirement.complexity),
      requirement.draft ? badge("草稿", "amber") : badge("已定版", "green"),
      requirement.versions.length ? versionLabel(requirement.versions[0].number) : "—",
      button("查看需求", "show-requirement", { value: requirement.id, style: "text" }),
    ]), "需求列表");
  }

  function requirementDetail(item, requirement) {
    const version = requirement.versions.find(entry => entry.number === selectedVersion);
    const fields = version?.fields ?? requirement.draft ?? requirement.versions[0].fields;
    const shownVersion = version ?? (!requirement.draft ? requirement.versions[0] : null);
    const actionState = shownVersion ? [
      button("导出 Word", "export", { symbol: "download", value: shownVersion.number }),
      button("新建修订", "revise", { symbol: "edit" }),
    ].join("") : [
      button("编辑草稿", "edit-requirement", { symbol: "edit" }),
      button("确认定版", "publish-requirement", { symbol: "check", style: "primary" }),
    ].join("");
    const versions = requirement.versions.map(entry =>
      `<option value="${entry.number}"${entry.number === shownVersion?.number ? " selected" : ""}>${versionLabel(entry.number)} · ${entry.date}</option>`).join("");
    const downstream = shownVersion ? `<div class="actions">
      ${button("生成原型", "generate-prototype", { symbol: "spark", value: `${requirement.id}:${shownVersion.number}` })}
      ${button("生成项目计划", "generate-plan", { symbol: "calendar", value: `${requirement.id}:${shownVersion.number}` })}
    </div>` : "";
    return `${button("需求列表", "requirement-list", { style: "text back-button" })}
      ${pageHead(requirement.title, `${requirement.id} · ${item.industry} · ${requirement.complexity}`, actionState)}
      <div class="document-grid">
        <section class="card document-card">
          <div class="section-head"><h2>需求规格</h2>${shownVersion ? badge(`已定版 · ${versionLabel(shownVersion.number)}`, "green") : badge("草稿", "amber")}</div>
          ${data.sections.map(([key, label]) => `<div class="document-section">
            <div><h3>${label}</h3>${shownVersion ? "" : button("AI 改写", "rewrite", { symbol: "spark", value: key, style: "text" })}</div>
            <p>${esc(fields[key])}</p>
          </div>`).join("")}
        </section>
        <div class="side-stack">
          <section class="card aside-card"><h2>历史版本</h2>
            <label class="field"><span>当前查看</span><select id="version-select">${requirement.draft ? '<option value="draft">当前草稿</option>' : ""}${versions}</select></label>
            ${shownVersion ? `<p class="muted">${esc(shownVersion.author)} · ${shownVersion.date}</p>` : ""}
          </section>
          <section class="card aside-card"><h2>来源材料</h2>
            ${requirement.attachment ? `<div class="source-file">${icon("file", 17)}<span>${esc(requirement.attachment)}</span></div>` : ""}
            <p class="muted">${esc(requirement.brief || "通过附件登记的需求素材")}</p>
          </section>
          ${downstream ? `<section class="card aside-card"><h2>基于此版本</h2>${downstream}</section>` : ""}
        </div>
      </div>`;
  }

  function sourceRibbon(item, source) {
    return `<div class="source-ribbon">${icon("link", 17)}<span>来源需求</span>
      ${routeLink(`requirements/${source.id}/${source.number}`, `${source.title} · ${versionLabel(source.number)}`, "text-link")}
      ${data.isStale(item, source) ? badge("需求已有新版本", "amber") : ""}</div>`;
  }

  function prototypes(item) {
    const header = pageHead("原型管理", "用可点击的低保真页面评审业务流程。",
      button("生成原型", "generate-prototype", { symbol: "spark", style: "primary", disabled: !data.sources(item).length }));
    const prototype = item.prototypes.find(entry => entry.id === selectedPrototype) ?? item.prototypes[0];
    if (!prototype) return header + `<section class="card">${empty("prototype", "暂无原型",
      "确认一份需求规格后，即可生成核心流程原型。", routeLink("requirements", "前往需求管理", "btn secondary"))}</section>`;
    const page = prototype.pages[prototypePage];
    return header + `
      <section class="card">
        <div class="section-head prototype-toolbar">
          <label class="field inline-field"><span>当前原型</span><select id="prototype-select">${item.prototypes.map(entry =>
            `<option value="${entry.id}"${entry.id === prototype.id ? " selected" : ""}>${esc(entry.name)}</option>`).join("")}</select></label>
          <div class="actions">${button("编辑当前页", "edit-prototype", { symbol: "edit" })}${button("重新生成当前页", "regenerate-page", { symbol: "spark", style: "text" })}</div>
        </div>
        ${sourceRibbon(item, prototype.source)}
        <div class="prototype-layout">
          <div class="prototype-pages" aria-label="原型页面">
            <h3>页面列表</h3>
            ${prototype.pages.map((entry, index) => `<button type="button" class="flow-page${index === prototypePage ? " active" : ""}"
              data-action="prototype-page" data-value="${index}" aria-pressed="${index === prototypePage}">${icon("prototype", 17)}${esc(entry.name)}</button>`).join("")}
          </div>
          <div class="prototype-stage">${prototypePreview(item, prototype, page)}</div>
        </div>
      </section>`;
  }

  function prototypePreview(item, prototype, page) {
    const procurement = item.id === "procurement";
    const record = procurement ? "办公设备采购" : prototype.source.title;
    const detail = procurement ? "为新入职员工补充办公设备" : "示例申请单已填写，等待审批";
    const field = esc(page.fieldLabel ?? { form: "申请事项", review: "申请事项", result: "审批已完成" }[page.type]);
    const screens = {
      form: `<div class="wire-field"><span>${field}</span><div>${esc(record)}</div></div>
        <div class="wire-field"><span>${procurement ? "预算金额" : "申请人"}</span><div>${procurement ? "¥ 12,500.00" : "林悦"}</div></div>
        <div class="wire-field"><span>申请说明</span><div>${detail}</div></div>`,
      review: `<div class="wire-info"><span>${field}</span><strong>${esc(record)}</strong></div>
        <div class="wire-info"><span>${procurement ? "申请人 / 金额" : "申请人"}</span><strong>${procurement ? "林悦 · ¥ 12,500.00" : "林悦"}</strong></div>
        <div class="wire-info"><span>当前节点</span>${badge("部门审批", "blue")}</div>`,
      result: `<div class="wire-result"><span class="tile teal">${icon("check", 22)}</span><strong>${field}</strong>
        <span>${esc(record)} · 申请编号 ${procurement ? "PR-0241" : "DEMO-001"}</span></div>`,
    };
    return `<div class="preview-frame">
      <div class="preview-chrome"><div class="window-dots"><i></i><i></i><i></i></div><span>${esc(prototype.name)} / 原型预览</span></div>
      <div class="wire-body">
        <div class="wire-top"><span class="tile blue">${icon("folder", 15)}</span><strong>${esc(procurement ? "采购工作台" : item.name)}</strong><span class="avatar">林</span></div>
        <div class="wire-content"><h3>${esc(page.name)}</h3>${screens[page.type]}
          ${button(page.action, "prototype-next", { style: "primary" })}</div>
      </div>
    </div>`;
  }

  function planView(item) {
    const plan = item.plan;
    const actions = plan ? [
      button("新增任务", "add-task", { symbol: "plus" }),
      plan.published ? "" : button("发布计划", "publish-plan", { symbol: "check", style: "primary" }),
    ].join("") : button("生成计划", "generate-plan", { style: "primary", symbol: "spark", disabled: !data.sources(item).length });
    const header = pageHead("项目计划", "安排里程碑、分配任务并跟进交付进度。", actions);
    if (!plan) return header + `<section class="card">${empty("calendar", "暂无项目计划",
      "从已定版需求生成交付计划，再分配任务和日期。", routeLink("requirements", "前往需求管理", "btn secondary"))}</section>`;

    const stats = data.progress(plan);
    const tasks = plan.tasks.map(task => [
      `<strong>${esc(task.name)}</strong>${task.due && task.due < data.demoDate && task.status !== "已完成" ? ' <span class="badge amber">已逾期</span>' : ""}`,
      esc(task.milestone), esc(task.owner), taskDate(task.due),
      `<select class="status-select" data-task-status="${task.id}" aria-label="${esc(task.name)}状态">${options(data.statuses, task.status)}</select>`,
      button("编辑", "edit-task", { value: task.id, style: "text" }),
    ]);
    return header + `
      <div class="overview-grid plan-grid">
        <section class="card plan-summary">${sectionHead("交付进度", badge(plan.published ? "已发布" : "草稿", plan.published ? "blue" : "amber"))}
          <div class="plan-progress"><div><strong>${stats.percent}%</strong><span>已完成 ${stats.done} / ${stats.total} 项任务</span></div>
            <progress max="100" value="${stats.percent}" aria-label="任务完成率"></progress>
            <p>目标交付日 <strong>${dateLabel(plan.deadline)}</strong></p></div>
          ${sourceRibbon(item, plan.source)}
        </section>
        <section class="card">${sectionHead("里程碑", button("调整日期", "milestones", { style: "text" }))}${milestoneList(plan)}</section>
      </div>
      <section class="card task-overview">${sectionHead("任务列表")}
        ${table(["任务", "里程碑", "负责人", "截止日期", "状态", "操作"], tasks, "项目计划任务列表")}</section>`;
  }

  function admin() {
    const [headers, rows, action] = adminContent(activeAdminTab);
    return `${pageHead("系统管理", "维护组织账户、项目权限与 AI 生成配置。")}
      <section class="card">
        <div class="admin-tabs" role="group" aria-label="管理分类">${adminTabs.map((name, index) =>
          `<button type="button" data-action="admin-tab" data-value="${index}" aria-pressed="${activeAdminTab === index}">${name}</button>`).join("")}</div>
        ${sectionHead(adminTabs[activeAdminTab], action)}
        ${table(headers, rows, adminTabs[activeAdminTab])}
      </section>`;
  }

  function adminContent(index) {
    const enableButton = (group, item, position) => button(item.enabled ? "停用" : "启用", "admin-toggle", { value: `${group}:${position}`, style: "text" });
    const active = item => badge(item.enabled ? "已启用" : "已停用", item.enabled ? "green" : "neutral");
    switch (index) {
      case 0:
        return [["用户", "所属组织", "角色", "状态", "操作"], state.users.map((user, position) => [
          esc(user.name), "企业研发中心", esc(user.role), active(user), enableButton("users", user, position),
        ]), button("添加用户", "add-user", { style: "secondary", symbol: "plus" })];
      case 1:
        return [["角色", "作用范围", "权限"], [
          ["系统管理员", "平台", "管理组织、账户、模型和模板"],
          ["普通用户", "平台", "创建项目，访问已授权项目"],
          ["项目负责人", "项目", "邀请成员、管理项目、确认定版"],
          ["编辑者", "项目", "编辑需求草稿、原型和项目计划"],
          ["查看者", "项目", "查阅项目内容与授权成果"],
        ]];
      case 2:
        return [["项目", "负责人", "可见范围", "项目状态"], state.projects.map(item =>
          [esc(item.name), esc(item.members[0].name), esc(item.visibility), badge("进行中", "blue")])];
      case 3:
        return [["模型", "服务", "状态", "操作"], state.models.map((model, position) => [
          esc(model.name), esc(model.provider), active(model), `<div class="actions">${button("测试连接", "test-model", { style: "text", disabled: !model.enabled })}
          ${enableButton("models", model, position)}</div>`,
        ])];
      case 4:
        return [["模板", "所属模块", "版本", "状态", "操作"], state.templates.map((template, position) => [
          esc(template.name), esc(template.module), esc(template.version), active(template), enableButton("templates", template, position),
        ])];
      case 5:
        return [["字典", "可选值"], Object.entries(state.dictionaries).map(([name, values]) => [
          esc(name), values.map(value => badge(value, "neutral")).join(" "),
        ])];
      default:
        return [["操作", "对象", "状态", "时间"], state.logs.map(entry => [
          esc(entry.operation), esc(entry.object), badge(entry.outcome, "green"), esc(entry.date),
        ])];
    }
  }

  function input(name, label, { value = "", type = "text", required = false, placeholder = "", maxLength = 120 } = {}) {
    return `<label class="field"><span>${esc(label)}</span><input name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"${type === "text" ? ` maxlength="${maxLength}"` : ""}${required ? " required" : ""}></label>`;
  }

  function textarea(name, label, value = "", placeholder = "") {
    return `<label class="field"><span>${esc(label)}</span><textarea name="${name}" rows="3" maxlength="3000" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label>`;
  }

  function choice(name, label, values, selected) {
    return `<label class="field"><span>${esc(label)}</span><select name="${name}">${options(values, selected)}</select></label>`;
  }

  function modal(title, description, body, { submit, onSubmit, wide = false } = {}) {
    if (dialog.open) dialog.close();
    dialog.classList.toggle("wide", wide);
    dialog.innerHTML = `
      <form class="modal-form">
        <div class="modal-head"><div><h2 id="dialog-title">${esc(title)}</h2>${description ? `<p>${esc(description)}</p>` : ""}</div>
          <button class="icon-button" type="button" data-action="close-dialog" aria-label="关闭">${icon("close")}</button>
        </div>
        <div class="modal-body">${body}<p class="form-error" role="alert" hidden></p></div>
        <div class="modal-foot">${button(submit ? "取消" : "关闭", "close-dialog")}${submit ?
          `<button class="btn primary" type="submit">${esc(submit)}</button>` : ""}</div>
      </form>`;
    dialog.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      if (!onSubmit) return;
      const form = new FormData(event.currentTarget);
      const error = onSubmit(form);
      if (error) {
        const message = dialog.querySelector(".form-error");
        message.textContent = error;
        message.hidden = false;
      }
    });
    dialog.showModal();
    dialog.querySelector("input:not([type=file]), textarea, select")?.focus();
  }

  function confirm(title, message, label, onSubmit) {
    modal(title, "", `<p class="modal-message">${esc(message)}</p>`, { submit: label, onSubmit });
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    notice.textContent = message;
    notice.hidden = false;
    toastTimer = setTimeout(() => { notice.hidden = true; }, 3600);
  }

  function save(message, operation, object) {
    if (operation) {
      const date = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
      state.logs.unshift({ operation, object, outcome: "成功", date: `演示 · ${date}` });
      state.logs = state.logs.slice(0, 60);
    }
    data.saveState(storage, state);
    if (dialog.open) dialog.close();
    if (message) showToast(message);
  }

  function readLocation() {
    const [, requirement, version] = location.hash.slice(1).split("/");
    selectedRequirement = currentRoute() === "requirements" ? requirement : undefined;
    selectedVersion = Number(version) || undefined;
  }

  function navigate(target) {
    mobileNav = false;
    if (location.hash === `#${target}`) {
      readLocation();
      render();
    } else {
      location.hash = target;
    }
  }

  function showProjects() {
    modal("切换项目", "", `<div class="project-list">${state.projects.map(item => `
      <button class="project-choice" type="button" data-action="switch-project" data-value="${item.id}">
        <span class="tile blue">${icon("folder", 18)}</span><span><strong>${esc(item.name)}</strong><small>${esc(item.visibility)}</small></span>
        ${item.id === state.activeProject ? icon("check", 19) : ""}</button>`).join("")}</div>
      ${button("新建项目", "new-project", { symbol: "plus", style: "secondary" })}`);
  }

  const valueOf = (form, key) => String(form.get(key) ?? "").trim();

  function newProject() {
    modal("新建项目", "创建项目后，可在同一工作区管理需求、原型和计划。", `
      ${input("name", "项目名称", { required: true, placeholder: "例如：供应商管理系统" })}
      ${textarea("description", "项目说明", "", "简要说明项目目标")}
      <div class="form-grid">${choice("industry", "客户行业", state.dictionaries["客户行业"])}
        ${choice("type", "项目类型", state.dictionaries["项目类型"])}</div>
      <div class="form-grid">${choice("visibility", "可见范围", ["个人项目", "共享项目"])}
        ${input("deadline", "目标交付日", { type: "date" })}</div>`, {
      submit: "创建项目",
      onSubmit(form) {
        const fields = Object.fromEntries(["name", "description", "industry", "type", "visibility", "deadline"].map(key => [key, valueOf(form, key)]));
        if (!fields.name) return "请输入项目名称。";
        const item = data.createProject(fields);
        state.projects.push(item);
        switchProject(item.id, "项目已创建", "创建项目");
      },
    });
  }

  function switchProject(id, message, operation) {
    state.activeProject = id;
    selectedPrototype = undefined;
    prototypePage = 0;
    requirementFilter = "全部";
    requirementQuery = "";
    save(message, operation, project().name);
    navigate("overview");
  }

  function showMembers() {
    const item = project();
    modal("项目成员", item.visibility, `<div class="member-list">${item.members.map((member, index) => `
      <div class="member-row"><span class="avatar avatar-${index % 3}">${esc(member.initials)}</span><strong>${esc(member.name)}</strong>${badge(member.role, index === 0 ? "blue" : "neutral")}</div>`).join("")}</div>
      ${button("邀请成员", "invite-member", { symbol: "plus" })}`);
  }

  function inviteMember() {
    const item = project();
    modal("邀请项目成员", "邀请后，项目以共享项目形式展示。", `
      ${input("name", "成员姓名", { required: true, maxLength: 35 })}
      ${choice("role", "项目角色", ["编辑者", "查看者"])}`, {
      submit: "添加成员",
      onSubmit(form) {
        const name = valueOf(form, "name");
        if (!name) return "请输入成员姓名。";
        if (item.members.some(member => member.name === name)) return "该成员已在项目中。";
        item.members.push({ name, initials: [...name][0], role: valueOf(form, "role") });
        item.visibility = "共享项目";
        save("成员已添加（模拟）", "共享项目", item.name);
        render();
        showMembers();
      },
    });
  }

  function generationError(module, complexity) {
    if (!state.models.some(model => model.enabled)) return "当前模型已停用。请先在系统管理中启用模型。";
    if (!state.templates.some(template => template.enabled && template.module === module &&
      (!complexity || template.name.endsWith(complexity)))) return "当前生成模板已停用。请先在系统管理中启用对应模板。";
    return "";
  }

  function newRequirement() {
    const item = project();
    modal("新建需求", `${item.type} · ${item.industry}`, `
      ${input("title", "需求名称", { required: true, placeholder: "例如：采购申请与审批流程" })}
      ${textarea("brief", "需求简述", "", "输入需求概述，或粘贴访谈、会议纪要")}
      <label class="field"><span>附件</span><input type="file" name="attachment" accept=".docx,.pdf,.txt"><small>模拟登记文件名，文件内容保留在本机。</small></label>
      ${choice("complexity", "文档复杂度", state.dictionaries["文档复杂度"], "标准版")}`, {
      submit: "生成需求草稿",
      onSubmit(form) {
        const title = valueOf(form, "title");
        const brief = valueOf(form, "brief");
        const complexity = valueOf(form, "complexity");
        const attachment = form.get("attachment")?.name ?? "";
        if (!title || (!brief && !attachment)) return "请填写需求名称，并输入简述或选择附件。";
        const error = generationError("需求管理", complexity);
        if (error) return error;
        const requirement = data.createRequirement(item, { title, brief, complexity, attachment });
        save("需求草稿已生成（模拟）", "生成需求", title);
        navigate(`requirements/${requirement.id}`);
      },
    });
  }

  function currentRequirement() {
    return project().requirements.find(requirement => requirement.id === selectedRequirement);
  }

  function editRequirement() {
    const requirement = currentRequirement();
    modal("编辑需求草稿", requirement.title, data.sections.map(([key, label]) =>
      textarea(key, label, requirement.draft[key])).join(""), {
      submit: "保存草稿", wide: true,
      onSubmit(form) {
        const fields = Object.fromEntries(data.sections.map(([key]) => [key, valueOf(form, key)]));
        if (!fields.goal || !fields.acceptance) return "请填写业务目标和验收条件。";
        requirement.draft = fields;
        save("草稿已保存");
        render();
      },
    });
  }

  function rewriteSection(key) {
    const requirement = currentRequirement();
    const section = data.sections.find(([id]) => id === key);
    const prompts = {
      goal: "评审时确认目标用户、业务价值和可衡量的结果。",
      scope: "评审时明确每个节点的责任人及退回后的处理路径。",
      acceptance: "验收时分别验证正常流程、退回流程和权限边界。",
      questions: "请在需求评审会上为每项待确认问题指定确认人。",
    };
    const error = generationError("需求管理", requirement.complexity);
    if (error) return showToast(error);
    const suggestion = [requirement.draft[key], prompts[key]].filter(Boolean).join("\n");
    modal("AI 改写建议", "模拟生成建议。你可以修改文字后再应用。", textarea("result", section[1], suggestion), {
      submit: "应用改写",
      onSubmit(form) {
        const result = valueOf(form, "result");
        if (!result) return "改写内容不能为空。";
        requirement.draft[key] = result;
        save("改写已应用", "改写需求章节", requirement.title);
        render();
      },
    });
  }

  function publishRequirement() {
    const requirement = currentRequirement();
    confirm("确认需求定版", "确认后生成只读版本，可导出 Word，并作为生成原型和计划的来源。", "确认定版", () => {
      const version = data.publishRequirement(requirement);
      save(`需求已定版为 ${versionLabel(version.number)}`, "需求定版", requirement.title);
      navigate(`requirements/${requirement.id}/${version.number}`);
    });
  }

  function sourceField(item, selected) {
    return `<label class="field"><span>需求版本</span><select name="source" required>${data.sources(item).map(source => {
      const value = data.sourceValue(source);
      return `<option value="${value}"${value === selected ? " selected" : ""}>${esc(source.title)} · ${source.id} · ${versionLabel(source.number)}</option>`;
    }).join("")}</select></label>`;
  }

  function generatePrototype(selected) {
    const item = project();
    modal("生成原型", "根据选定的需求版本模拟生成一条可点击的业务流程。", `
      ${sourceField(item, selected)}
      ${input("name", "原型名称", { value: "核心业务流程", required: true })}`, {
      submit: "生成原型",
      onSubmit(form) {
        const name = valueOf(form, "name");
        const source = data.getSource(item, valueOf(form, "source"));
        const error = generationError("原型管理");
        if (error) return error;
        if (!name || !source) return "请填写原型名称并选择需求版本。";
        selectedPrototype = data.startPrototype(item, source, name).id;
        prototypePage = 0;
        save("原型已生成（模拟）", "生成原型", name);
        navigate("prototypes");
      },
    });
  }

  function editPrototype(regenerate = false) {
    const item = project();
    const prototype = item.prototypes.find(entry => entry.id === selectedPrototype) ?? item.prototypes[0];
    const page = prototype.pages[prototypePage];
    const fields = {
      form: ["发起申请", "发送审批"],
      review: ["处理审批", "批准申请"],
      result: ["审批结果", "返回列表"],
    };
    const [name, action] = regenerate ? fields[page.type] : [page.name, page.action];
    if (regenerate) {
      const error = generationError("原型管理");
      if (error) return showToast(error);
    }
    modal(regenerate ? "重新生成当前页" : "编辑当前页", regenerate ? "预览模拟生成的文案，确认后更新当前页。" : "", `
      ${input("name", "页面标题", { value: name, required: true })}
      ${input("field", page.type === "result" ? "结果提示" : "主要字段标签", {
        value: page.fieldLabel ?? (page.type === "result" ? "审批已完成" : "申请事项"), required: true,
      })}
      ${input("action", "主按钮文字", { value: action, required: true })}`, {
      submit: "保存页面",
      onSubmit(form) {
        const title = valueOf(form, "name");
        const label = valueOf(form, "action");
        const field = valueOf(form, "field");
        if (!title || !label || !field) return "请填写页面标题、字段和按钮文字。";
        page.name = title;
        page.action = label;
        page.fieldLabel = field;
        save("原型页面已更新", regenerate ? "重新生成原型页面" : "编辑原型页面", prototype.name);
        render();
      },
    });
  }

  function generatePlan(selected) {
    const item = project();
    modal("生成项目计划", "按需求版本模拟拆分里程碑和任务，负责人和日期可随后补齐。", `
      ${sourceField(item, selected)}
      ${input("deadline", "目标交付日", { type: "date", value: item.deadline, required: true })}
      ${item.plan ? '<label class="checkbox"><input type="checkbox" name="replace" required>用新草稿替换当前项目计划</label>' : ""}`, {
      submit: "生成计划草稿",
      onSubmit(form) {
        const source = data.getSource(item, valueOf(form, "source"));
        const deadline = valueOf(form, "deadline");
        const error = generationError("项目计划");
        if (error) return error;
        if (!source || !deadline || (item.plan && !form.has("replace"))) return "请选择需求版本和目标交付日，并确认替换选项。";
        data.startPlan(item, source, deadline);
        save("计划草稿已生成（模拟）", "生成项目计划", item.name);
        navigate("plan");
      },
    });
  }

  function editTask(id) {
    const item = project();
    const plan = item.plan;
    const task = plan.tasks.find(entry => entry.id === id);
    modal(task ? "编辑任务" : "新增任务", "", `
      ${input("name", "任务名称", { value: task?.name, required: true })}
      <div class="form-grid">${choice("milestone", "所属里程碑", plan.milestones.map(entry => entry.name), task?.milestone)}
        ${choice("owner", "负责人", ["待分配", ...item.members.map(member => member.name)], task?.owner)}</div>
      <div class="form-grid">${input("due", "截止日期", { type: "date", value: task?.due })}
        ${choice("status", "状态", data.statuses, task?.status)}</div>`, {
      submit: "保存任务",
      onSubmit(form) {
        const fields = Object.fromEntries(["name", "milestone", "owner", "due", "status"].map(key => [key, valueOf(form, key)]));
        if (!fields.name) return "请输入任务名称。";
        if (task) Object.assign(task, fields);
        else plan.tasks.push(data.createTask(fields.name, fields.milestone, fields.owner, fields.due, fields.status));
        save("任务已保存");
        render();
      },
    });
  }

  function editMilestones() {
    const plan = project().plan;
    modal("调整里程碑日期", "", plan.milestones.map((milestone, index) =>
      input(`date-${index}`, milestone.name, { type: "date", value: milestone.date })).join(""), {
      submit: "保存日期",
      onSubmit(form) {
        plan.milestones.forEach((milestone, index) => { milestone.date = valueOf(form, `date-${index}`); });
        save("里程碑日期已更新");
        render();
      },
    });
  }

  function addUser() {
    modal("添加用户", "为企业研发中心登记一名模拟用户。", `
      ${input("name", "用户姓名", { required: true, maxLength: 35 })}
      ${choice("role", "平台角色", ["普通用户", "系统管理员"])}`, {
      submit: "添加用户",
      onSubmit(form) {
        const name = valueOf(form, "name");
        if (!name) return "请输入用户姓名。";
        if (state.users.some(user => user.name === name)) return "该用户已存在。";
        state.users.push({ name, initials: [...name][0], role: valueOf(form, "role"), enabled: true });
        save("用户已添加（模拟）", "添加用户", name);
        render();
      },
    });
  }

  const actions = {
    "toggle-nav": () => { mobileNav = !mobileNav; render(); },
    "close-dialog": () => dialog.close(),
    projects: showProjects,
    "new-project": newProject,
    "switch-project": switchProject,
    members: showMembers,
    "invite-member": inviteMember,
    "new-requirement": newRequirement,
    "requirement-filter": filter => { requirementFilter = filter; render(); },
    "requirement-list": () => navigate("requirements"),
    "show-requirement": id => navigate(`requirements/${id}`),
    "edit-requirement": editRequirement,
    rewrite: rewriteSection,
    "publish-requirement": publishRequirement,
    revise: () => {
      data.startRevision(currentRequirement());
      save("已打开当前修订草稿");
      navigate(`requirements/${selectedRequirement}`);
    },
    export: number => {
      const requirement = currentRequirement();
      const version = requirement.versions.find(entry => entry.number === Number(number));
      globalThis.DlcExport.download(project(), requirement, version, data.sections);
      save("已导出 Word", "导出需求", `${requirement.title} · ${versionLabel(version.number)}`);
    },
    "generate-prototype": generatePrototype,
    "prototype-page": index => { prototypePage = Number(index); render(); },
    "prototype-next": () => { prototypePage = (prototypePage + 1) % 3; render(); },
    "edit-prototype": () => editPrototype(),
    "regenerate-page": () => editPrototype(true),
    "generate-plan": generatePlan,
    "add-task": () => editTask(),
    "edit-task": editTask,
    milestones: editMilestones,
    "publish-plan": () => confirm("发布项目计划", "发布后项目成员可以按计划跟进任务。", "确认发布", () => {
      project().plan.published = true;
      save("项目计划已发布", "发布项目计划", project().name);
      render();
    }),
    "admin-tab": index => { activeAdminTab = Number(index); render(); },
    "add-user": addUser,
    "test-model": () => showToast("模拟连接测试通过"),
    "admin-toggle": target => {
      const [group, index] = target.split(":");
      const item = state[group][Number(index)];
      item.enabled = !item.enabled;
      const operation = item.enabled ? "启用" : "停用";
      save(`${item.name}${operation}成功`, operation, item.name);
      render();
    },
  };

  document.addEventListener("click", event => {
    if (event.target.closest(".skip-link")) {
      event.preventDefault();
      root.querySelector("main").focus();
      return;
    }
    const target = event.target.closest("button[data-action]");
    if (target && !target.disabled) actions[target.dataset.action]?.(target.dataset.value ?? "");
    const link = event.target.closest('a[href^="#"]');
    if (link && link.hash === location.hash && mobileNav) {
      mobileNav = false;
      render();
    }
  });

  root.addEventListener("change", event => {
    const { id, value, dataset } = event.target;
    if (id === "version-select") navigate(`requirements/${selectedRequirement}${value === "draft" ? "" : `/${value}`}`);
    if (id === "prototype-select") {
      selectedPrototype = value;
      prototypePage = 0;
      render();
    }
    if (dataset.taskStatus) {
      const task = project().plan.tasks.find(entry => entry.id === dataset.taskStatus);
      task.status = value;
      save("任务状态已更新");
      render();
    }
  });

  root.addEventListener("input", event => {
    if (event.target.id !== "requirement-search") return;
    requirementQuery = event.target.value;
    root.querySelector("#requirement-results").innerHTML = requirementResults(project());
  });

  window.addEventListener("hashchange", () => {
    mobileNav = false;
    readLocation();
    render();
    root.querySelector("main").focus();
    window.scrollTo(0, 0);
  });

  readLocation();
  render();
})();
