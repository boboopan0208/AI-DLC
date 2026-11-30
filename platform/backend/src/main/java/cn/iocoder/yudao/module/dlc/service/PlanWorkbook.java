package cn.iocoder.yudao.module.dlc.service;

import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

public final class PlanWorkbook {
    private static final Map<String, String> PRIORITIES = Map.of("low", "低", "normal", "普通", "high", "高", "urgent", "紧急");

    private PlanWorkbook() {}

    public static byte[] write(ProjectPlanService.ExportData data) throws IOException {
        try (var book = new XSSFWorkbook(); var bytes = new ByteArrayOutputStream()) {
            var snapshot = data.version();
            var plan = snapshot.document();
            var style = book.createCellStyle();
            style.setFillForegroundColor(IndexedColors.PALE_BLUE.getIndex());
            style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            Font bold = book.createFont();
            bold.setBold(true);
            style.setFont(bold);
            var day = book.createCellStyle();
            day.setDataFormat(book.createDataFormat().getFormat("yyyy-mm-dd"));
            var overview = book.createSheet("计划概览");
            row(overview, 0, day, "字段", "内容");
            row(overview, 1, day, "计划版本", "v" + snapshot.number());
            row(overview, 2, day, "项目模式", PlanModel.AGILE.equals(plan.mode()) ? "敏捷" : "瀑布");
            row(overview, 3, day, "版本说明", snapshot.note());
            row(overview, 4, day, "目标", plan.goal());
            row(overview, 5, day, "开始日期", plan.start());
            row(overview, 6, day, "目标交付", plan.deadline());
            row(overview, 7, day, "保存人", snapshot.author());
            row(overview, 8, day, "保存时间", snapshot.savedAt().toString());
            row(overview, 9, day, "发布时间", snapshot.publishedAt() == null ? "草案" : snapshot.publishedAt().toString());
            row(overview, 10, day, "状态和工时截至", data.exportedAt().toString());
            row(overview, 11, day, "关联需求", plan.sources().stream().map(item -> item.title() + " v" + item.number() + ".0").collect(Collectors.joining("；")));
            if (snapshot.provenance() != null) {
                row(overview, 12, day, "AI 模型", snapshot.provenance().model());
                row(overview, 13, day, "生成模板版本", snapshot.provenance().templateVersion());
            }
            layout(overview, style, 20, 80);

            var execution = data.execution().stream().collect(Collectors.toMap(ProjectPlanService.Execution::taskId, Function.identity()));
            var tasks = PlanModel.taskMap(plan);
            var iterations = plan.iterations().stream().collect(Collectors.toMap(PlanModel.Iteration::id, PlanModel.Iteration::name));
            var references = plan.sources().stream().collect(Collectors.toMap(PlanModel::key, item -> item.title() + " v" + item.number() + ".0"));
            var items = book.createSheet("任务清单");
            row(items, 0, day, "任务", "阶段", "里程碑", "迭代", "优先级", "责任人", "主负责人", "状态",
                    "计划开始", "计划结束", "预估工时", "实际工时", "前置任务", "关联需求", "任务 ID");
            int line = 1;
            for (var task : plan.tasks()) {
                var current = execution.get(task.id());
                String members = task.assignees().isEmpty() ? task.legacyOwner()
                        : task.assignees().stream().map(PlanModel.Assigned::name).collect(Collectors.joining("、"));
                String owner = task.assignees().stream().filter(member -> task.lead() != null && member.id() == task.lead())
                        .map(PlanModel.Assigned::name).findFirst().orElse("");
                row(items, line++, day, task.name(), task.phase(), task.milestone(),
                        task.iteration() == null && PlanModel.AGILE.equals(plan.mode()) ? "待办池" : iterations.get(task.iteration()),
                        PRIORITIES.get(task.priority()), members, owner, current == null ? PlanModel.TODO : current.status(), task.start(), task.end(),
                        task.estimatedHours(), current == null ? 0 : current.actualHours(),
                        task.dependencies().stream().map(tasks::get).map(PlanModel.Task::name).collect(Collectors.joining("、")),
                        task.requirements().stream().map(references::get).collect(Collectors.joining("、")), task.id().toString());
            }
            layout(items, style, 32, 16, 18, 16, 12, 24, 18, 14, 16, 16, 14, 14, 32, 28, 37);
            items.setAutoFilter(new org.apache.poi.ss.util.CellRangeAddress(0, Math.max(1, line - 1), 0, 14));
            if (PlanModel.AGILE.equals(plan.mode())) {
                var schedule = book.createSheet("迭代");
                row(schedule, 0, day, "迭代", "开始日期", "结束日期", "可用工时");
                line = 1;
                for (var sprint : plan.iterations()) row(schedule, line++, day, sprint.name(), sprint.start(), sprint.end(), sprint.capacity());
                layout(schedule, style, 28, 16, 16, 14);
            }
            var work = book.createSheet("工时明细");
            row(work, 0, day, "任务", "登记人", "工作日期", "实际小时", "备注", "登记时间");
            line = 1;
            for (var log : data.work()) row(work, line++, day, tasks.get(log.taskId()).name(), log.author(), log.workDate(), log.hours(), log.note(),
                    log.recordedAt().toString());
            layout(work, style, 32, 18, 16, 14, 34, 28);
            book.write(bytes);
            return bytes.toByteArray();
        }
    }

    private static void layout(Sheet sheet, CellStyle header, int... widths) {
        for (int i = 0; i < widths.length; i++) {
            sheet.getRow(0).getCell(i).setCellStyle(header);
            sheet.setColumnWidth(i, widths[i] * 256);
        }
        sheet.createFreezePane(0, 1);
    }

    private static void row(Sheet sheet, int number, CellStyle dateStyle, Object... values) {
        Row row = sheet.createRow(number);
        for (int i = 0; i < values.length; i++) {
            Cell cell = row.createCell(i);
            Object value = values[i];
            if (value instanceof Number amount) cell.setCellValue(amount.doubleValue());
            else if (value instanceof LocalDate date) {
                cell.setCellValue(date);
                cell.setCellStyle(dateStyle);
            } else if (value != null) cell.setCellValue(value.toString());
        }
    }
}
