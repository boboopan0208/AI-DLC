package cn.iocoder.yudao.module.dlc.service;

import java.util.UUID;

final class DeliveryPresets {
    static final String PROTOTYPE_SKILL = "00000000-0000-4000-8000-000000000004";
    static final String SLIDES_SKILL = "00000000-0000-4000-8000-000000000005";
    static final String PROTOTYPE_RULES = """
            从定稿需求识别目标用户、待办、业务实体、关键状态和验收路径，再划分模块与页面。按项目和终端选择布局，避免套用行业固定导航。
            将同一实体的列表、详情、表单和流程绑定到共享的合成数据。表单提交必须演示实际新增或状态变化，跨实体操作要体现关联结果。
            优先覆盖主任务、失败反馈和恢复路径。只使用虚构演示数据，保留需求中的术语与业务约束，不编造正式承诺。
            检查所有入口可达，所有重要页面和操作有可观察结果，页数由交付范围决定。
            """;
    static final String SLIDES_RULES = """
            结合定稿原型、需求和客户资料，按业务目标、方案演示、交付范围、实施路径与待确认事项组织汇报。
            每页表达一个主要结论。关键流程引用同一版原型的页面，说明角色、动作和效果。区分演示数据与客户事实，禁止编造案例、结果或价格。
            可按内容选择摘要、对比、架构、路线图、指标或风险页型。用简短且可编辑的正文，避免把原型页面逐个抄进幻灯片。
            """;
    static final String INTERACTION_SCHEMA = """
            附加交互结构：顶层 datasets 是对象，键为业务实体的英文标识，值是演示记录数组。记录含唯一字符串 id，其余字段为字符串或数字。
            screen 可含 group（模块名称）和 layout（dashboard、list、detail、form、dialog、drawer 或 workflow）。table block 可含 dataset，columns 用 {key,label} 指定实体字段。
            chart block 可含 dataset、category、value，分别表示数据集键、类别字段键、数值字段键。chart 可呈现状态分类或趋势的模拟数值。
            action 可含 mutations 数组。每一项含 dataset、operation（create 或 update）、values。
            create 新增一条演示记录。update 更新已选中的行或通过 record 指定对象，record 接受字符串 id 或 {"field":"表单标签"}。
            values 是对象，键为目标字段，值可用常量、{"field":"表单标签"}、{"record":"当前选中行字段"}、{"previous":"前一项操作结果字段"}、{"created":"前面新增记录的数据集键"}。
            update 可带 expect 对象（当前记录必须符合的字段值）。在同一操作里声明跨实体的全部变更，所有变更成功后才跳转。
            这些结构只用于演示数据。不要输出代码或外部地址。至少实现定稿要求中的关键业务状态变化，并使结果在列表中可见。
            """;

    private DeliveryPresets() {}

    static UUID defaultSkill(UUID template) {
        if (AiSettings.presetId(6).equals(template)) return UUID.fromString(PROTOTYPE_SKILL);
        if (AiSettings.presetId(7).equals(template)) return UUID.fromString(SLIDES_SKILL);
        return null;
    }
}
