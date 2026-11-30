(() => {
  "use strict";

  const storageKey = "ai-dlc-demo-v1";
  const demoDate = "2026-11-28";
  const statuses = ["待开始", "进行中", "已完成"];
  const sections = [
    ["goal", "业务目标"],
    ["scope", "范围与业务流程"],
    ["acceptance", "验收条件"],
    ["questions", "待确认事项"],
  ];
  const uid = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);

  function createProject({ name, description = "", industry = "", type = "", visibility = "个人项目", deadline = "" }) {
    return {
      id: uid(), name, description, industry, type, visibility, deadline, requirements: [],
      prototypes: [], plan: null,
      members: [{ name: "林悦", initials: "林", role: "项目负责人" }],
    };
  }

  function createRequirement(project, { title, brief, complexity, attachment = "" }) {
    const requirement = {
      id: "REQ-" + String(project.requirements.length + 1).padStart(3, "0"),
      title, brief, complexity, attachment, versions: [],
      draft: {
        goal: brief || "请根据已登记的素材补充业务目标、目标用户及预期价值。",
        scope: "明确申请入口、处理角色及结果反馈。评审时确认主流程、业务边界及异常场景。",
        acceptance: "核心流程可从提交走到结果反馈。相关角色可查看或处理授权范围内的记录。",
        questions: "待确认角色权限、异常处理规则及验收口径。",
      },
    };
    project.requirements.unshift(requirement);
    return requirement;
  }

  function publishRequirement(requirement) {
    if (!requirement.draft) throw new Error("没有可定版的草稿");
    const version = {
      number: requirement.versions.length + 1,
      fields: { ...requirement.draft },
      date: demoDate,
      author: "林悦",
    };
    requirement.versions.unshift(version);
    requirement.draft = null;
    return version;
  }

  function startRevision(requirement) {
    if (!requirement.draft && requirement.versions.length) {
      requirement.draft = { ...requirement.versions[0].fields };
    }
  }

  function sources(project) {
    return project.requirements.flatMap(requirement => requirement.versions.map(version => ({
      id: requirement.id, number: version.number, title: requirement.title,
    })));
  }

  function getSource(project, value) {
    return sources(project).find(source => value === sourceValue(source));
  }

  function sourceValue(source) {
    return source.id + ":" + source.number;
  }

  function startPrototype(project, source, name) {
    const prototype = {
      id: uid(), name, source,
      pages: [
        { name: "提交申请", action: "提交申请", type: "form" },
        { name: "审批处理", action: "同意审批", type: "review" },
        { name: "查看结果", action: "返回申请", type: "result" },
      ],
    };
    project.prototypes.unshift(prototype);
    return prototype;
  }

  function startPlan(project, source, deadline) {
    const plan = {
      source, deadline, published: false,
      milestones: [
        { name: "方案评审", date: "" },
        { name: "开发联调", date: "" },
        { name: "验收交付", date: deadline },
      ],
      tasks: [
        createTask("梳理需求与评审范围", "方案评审"),
        createTask("确认核心原型流程", "方案评审"),
        createTask("实现核心业务流程", "开发联调"),
        createTask("准备验收用例", "验收交付", "待分配", deadline),
      ],
    };
    project.plan = plan;
    return plan;
  }

  function createTask(name, milestone, owner = "待分配", due = "", status = "待开始") {
    return { id: uid(), name, milestone, owner, due, status };
  }

  function progress(plan) {
    const tasks = plan?.tasks ?? [];
    const done = tasks.filter(task => task.status === "已完成").length;
    return { done, total: tasks.length, percent: tasks.length ? Math.round(done / tasks.length * 100) : 0 };
  }

  function nextMilestone(plan) {
    return plan?.milestones.filter(milestone => milestone.date &&
      plan.tasks.some(task => task.milestone === milestone.name && task.status !== "已完成"))
      .sort((left, right) => left.date.localeCompare(right.date))[0];
  }

  function isStale(project, source) {
    const requirement = project.requirements.find(item => item.id === source.id);
    return Boolean(requirement && requirement.versions[0]?.number > source.number);
  }

  function makeSeed() {
    const project = createProject({
      name: "采购审批系统", description: "统一采购申请、部门审批和结果查询，缩短采购审批周期。",
      industry: "企业服务", type: "内部管理系统", visibility: "共享项目", deadline: "2026-12-18",
    });
    project.id = "procurement";
    project.members.push(
      { name: "周航", initials: "周", role: "编辑者" },
      { name: "陈予", initials: "陈", role: "编辑者" },
      { name: "许然", initials: "许", role: "查看者" },
    );
    const requirement = createRequirement(project, {
      title: "采购申请与审批流程", complexity: "标准版", attachment: "采购流程访谈纪要.docx",
      brief: "采购人员提交申请后，由部门负责人审批。申请人可以查看进度与审批结果。",
    });
    requirement.draft = {
      goal: "建立统一的采购申请入口，让申请人可以查看当前审批节点及审批结果。",
      scope: "申请人填写采购事项、金额和事由后提交。部门负责人查看待办，选择同意或退回。申请人在结果页查看处理记录。",
      acceptance: "提交后生成唯一申请编号。审批人可以同意或退回。审批完成后，申请人可查看结果和处理时间。",
      questions: "超过 5 万元的申请是否需要追加财务复核，由项目评审会确认。",
    };
    publishRequirement(requirement);
    const source = sources(project)[0];
    startPrototype(project, source, "采购审批主流程");
    const plan = startPlan(project, source, project.deadline);
    plan.published = true;
    plan.milestones[0].date = "2026-11-27";
    plan.milestones[1].date = "2026-12-04";
    plan.tasks = [
      createTask("确认需求范围与验收条件", "方案评审", "林悦", "2026-11-25", "已完成"),
      createTask("确认采购审批原型", "方案评审", "陈予", "2026-11-27", "已完成"),
      createTask("实现采购申请表单", "开发联调", "周航", "2026-12-02", "进行中"),
      createTask("联调审批与状态查询", "开发联调", "周航", "2026-12-04"),
      createTask("准备采购流程验收用例", "验收交付", "林悦", "2026-12-11"),
      createTask("组织业务验收", "验收交付", "陈予", "2026-12-18"),
    ];
    createRequirement(project, {
      title: "采购记录检索与导出", complexity: "简版",
      brief: "按采购申请编号、申请时间和审批状态筛选记录，并导出筛选结果。",
    });
    return {
      activeProject: project.id,
      projects: [project],
      users: project.members.map(member => ({ ...member, enabled: true })),
      models: [{ name: "企业演示模型", provider: "模拟服务", enabled: true }],
      templates: [
        { name: "需求规格 · 标准版", module: "需求管理", version: "v1.0", enabled: true },
        { name: "需求规格 · 简版", module: "需求管理", version: "v1.0", enabled: true },
        { name: "业务流程线框", module: "原型管理", version: "v1.0", enabled: true },
        { name: "交付里程碑计划", module: "项目计划", version: "v1.0", enabled: true },
      ],
      dictionaries: {
        "客户行业": ["企业服务", "制造业", "金融服务"],
        "项目类型": ["内部管理系统", "客户交付项目"],
        "文档复杂度": ["简版", "标准版"],
      },
      logs: [
        { operation: "发布项目计划", object: project.name, outcome: "成功", date: "11-27 16:20" },
        { operation: "生成原型", object: "采购审批主流程", outcome: "成功", date: "11-27 14:06" },
        { operation: "需求定版", object: requirement.title, outcome: "成功", date: "11-26 10:32" },
      ],
    };
  }

  function loadState(storage) {
    try {
      const saved = JSON.parse(storage.getItem(storageKey));
      if (saved?.projects?.length && saved.projects.some(project => project.id === saved.activeProject)) {
        return saved;
      }
    } catch {
      // Some browsers restrict storage for local files.
    }
    return makeSeed();
  }

  function saveState(storage, state) {
    try {
      storage.setItem(storageKey, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  }

  const api = {
    demoDate, statuses, sections, createProject, createRequirement, publishRequirement, startRevision,
    sources, getSource, sourceValue, startPrototype, startPlan, createTask, progress, nextMilestone,
    isStale, makeSeed, loadState, saveState,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else globalThis.DlcState = api;
})();
