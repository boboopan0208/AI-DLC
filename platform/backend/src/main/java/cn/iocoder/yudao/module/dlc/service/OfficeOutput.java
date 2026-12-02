package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.openxml4j.opc.PackageAccess;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.xslf.usermodel.SlideLayout;
import org.apache.poi.xslf.usermodel.XMLSlideShow;
import org.apache.poi.xslf.usermodel.XSLFTextShape;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import tools.jackson.databind.JsonNode;

import java.awt.geom.Rectangle2D;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

public final class OfficeOutput {
    private OfficeOutput() {}

    static Set<String> formats(String purpose) {
        return switch (purpose == null ? "" : purpose) {
            case "quote" -> Set.of("xlsx");
            case "proposal" -> Set.of("pptx");
            case "operations" -> Set.of("docx", "pptx");
            default -> Set.of();
        };
    }

    static boolean supports(String purpose) { return !formats(purpose).isEmpty(); }

    static Task prepare(String purpose, Input input, List<OfficeLibrary.Price> prices, boolean linkedRequirement) {
        require(input != null && input.format() != null && formats(purpose).contains(input.format()), "请选择匹配的输出格式。");
        require(valid(input.title(), 120), "请填写文件标题。");
        require(input.notes() == null || input.notes().isBlank() || valid(input.notes(), 14000), "任务说明最多 14000 字。");
        require(input.materials() == null || input.materials().size() <= 8 && input.materials().stream().noneMatch(java.util.Objects::isNull),
                "最多选择 8 份项目素材。");
        if ("quote".equals(purpose)) {
            require(valid(input.client(), 120), "请填写报价客户。");
            if (input.effort() != null) {
                require(input.effort().size() <= 100 && input.effort().stream().allMatch(OfficeOutput::validEffort),
                        "请核对工作包、角色、人数及每人投入天数。");
            }
            var lines = priceLines(input, prices);
            return new Task(input, lines, Map.of());
        }
        if ("proposal".equals(purpose)) {
            require(valid(input.client(), 120) && (linkedRequirement || valid(input.notes(), 14000)), "请填写客户及商机信息，或关联已定稿需求。");
            require(text(input.outline()).length() <= 10000 && text(input.approach()).length() <= 10000, "方案大纲及核心思路分别最多 10000 字。");
            require(List.of(text(input.industry()), text(input.size()), text(input.competitors())).stream()
                    .allMatch(value -> value.length() <= 3000), "行业、企业规模或竞品资料过长。");
            return new Task(input, List.of(), Map.of());
        }
        require(input.from() != null && input.to() != null && !input.from().isAfter(input.to()), "请选择正确的报告周期。");
        require(valid(input.notes(), 14000) || input.materials() != null && !input.materials().isEmpty(), "请填写运维记录或上传素材。");
        return new Task(input, List.of(), metrics(input.metrics()));
    }

    private static List<Line> priceLines(Input input, List<OfficeLibrary.Price> prices) {
        require(input.quantities() != null && !input.quantities().isEmpty() && input.quantities().size() <= 100, "请添加 1 至 100 条报价明细。");
        require(percent(input.discount()) && percent(input.tax()), "折扣和税率需在 0% 至 100% 之间，最多两位小数。");
        var items = prices.stream().collect(Collectors.toMap(OfficeLibrary.Price::code, Function.identity()));
        var lines = new ArrayList<Line>();
        for (var entry : input.quantities()) {
            require(entry != null && entry.code() != null && items.containsKey(entry.code()) && entry.quantity() != null
                    && validQuantity(entry.quantity()),
                    "请选择价格目录中的货号并填写有效数量，数量最多一位小数。");
            var item = items.get(entry.code());
            var net = money(item.price().multiply(entry.quantity()).multiply(BigDecimal.ONE.subtract(input.discount().movePointLeft(2))));
            var tax = money(net.multiply(input.tax().movePointLeft(2)));
            lines.add(new Line(item.code(), item.name(), item.unit(), entry.quantity(), item.price(), net, tax, net.add(tax)));
        }
        return lines;
    }

    static boolean validQuantity(BigDecimal value) {
        return value != null && value.signum() > 0 && value.stripTrailingZeros().scale() <= 1
                && value.compareTo(BigDecimal.valueOf(10000000)) < 0;
    }

    private static boolean validEffort(Effort row) {
        return row != null && valid(row.category(), 120) && valid(row.role(), 80) && row.people() != null
                && row.people() > 0 && row.people() <= 10000 && validQuantity(row.daysPerPerson())
                && validQuantity(row.personDays()) && text(row.basis()).length() <= 500;
    }

    static Map<String, String> metrics(Metrics metrics) {
        var values = new LinkedHashMap<String, String>();
        if (metrics == null) metrics = new Metrics(null, null, null);
        Integer tickets = metrics.tickets();
        Integer within = metrics.withinSla();
        BigDecimal minutes = metrics.responseMinutes();
        require(tickets == null || tickets >= 0, "工单总数须为非负整数。");
        require(within == null || (tickets != null && within >= 0 && within <= tickets), "达标工单数不能超过工单总数。");
        require(minutes == null || (tickets != null && tickets > 0 && minutes.signum() >= 0 && minutes.scale() <= 2), "请核对累计首次响应分钟数及工单总数。");
        values.put("工单数量", tickets == null ? "待补充" : tickets.toString());
        values.put("平均首次响应时长", minutes == null ? "待补充" : minutes.divide(BigDecimal.valueOf(tickets), 2, RoundingMode.HALF_UP).toPlainString() + " 分钟");
        values.put("SLA 达成率", within == null || tickets == 0 ? "待补充"
                : BigDecimal.valueOf(within * 100L).divide(BigDecimal.valueOf(tickets), 2, RoundingMode.HALF_UP).toPlainString() + "%");
        return values;
    }

    private static boolean percent(BigDecimal value) {
        return value != null && value.scale() <= 2 && value.signum() >= 0 && value.compareTo(BigDecimal.valueOf(100)) <= 0;
    }
    private static BigDecimal money(BigDecimal number) { return number.setScale(2, RoundingMode.HALF_UP); }
    private static String text(String value) { return value == null ? "" : value.strip(); }

    static String schema(String purpose) {
        String task = switch (purpose) {
            case "quote" -> """
                    概述报价范围、服务说明、假设和待确认项。报价金额由系统计算，正文不写单价、总价和折扣。
                    如果任务含有 catalog 字段，请额外输出 suggestions 数组，每项含货号 code 和建议数量 quantity，
                    仅使用 catalog 中的货号，没有匹配时返回空数组。
                    """;
            case "proposal" -> "沿用输入中的方案大纲和核心思路。覆盖客户目标、解决方案、实施路线、交付计划和风险。"
                    + "每个章节是一个可独立呈现的要点，可提供 layout 字段（summary、comparison、roadmap、architecture、risks、metrics）。"
                    + "对于对比、路线、架构及指标，每个步骤或项目单独一行，尽量控制为 2 至 6 行。"
                    + "仅在已有授权资料支持时引用案例。把未验证的竞品信息列为待确认项。若输入含 confirmedPrototype，章节可用 screen 字段引用其中已有的页面 key。";
            default -> "覆盖服务总结、已完成工作、事件与变更、风险及改进建议。仅使用已给出的运营数据，缺失信息标为待补充。";
        };
        return task + "\n返回 {\"sections\":[{\"title\":\"章节标题\",\"text\":\"可编辑的分行正文\"}]}。"
                + "包含 1 至 16 个章节。章节标题最多 100 字，正文最多 2500 字。PPT 应使用简短、适合阅读的段落。";
    }

    static List<Section> sections(JsonNode value) {
        var array = value.path("sections");
        if (!array.isArray() || array.isEmpty() || array.size() > 16) throw new FileGeneration.OutputFailure("invalid-output");
        var sections = new ArrayList<Section>();
        for (var node : array) {
            String title = node.path("title").asText("");
            String text = node.path("text").asText("");
            if (!node.path("title").isTextual() || !node.path("text").isTextual() || !valid(title, 100) || !valid(text, 2500)) {
                throw new FileGeneration.OutputFailure("invalid-output");
            }
            String layout = node.path("layout").asText("summary");
            String screen = node.path("screen").asText("");
            sections.add(new Section(title.strip(), text.strip(),
                    Set.of("summary", "comparison", "roadmap", "architecture", "risks", "metrics").contains(layout) ? layout : "summary",
                    PrototypeData.key(screen) ? screen : null));
        }
        return sections;
    }

    static JsonNode content(Task task, List<Section> sections) {
        var content = new LinkedHashMap<String, Object>(Map.of("sections", sections, "lines", task.lines(), "metrics", task.metrics(),
                "effort", task.input().effort() == null ? List.of() : task.input().effort()));
        if (task.prototype() != null) content.put("prototype", task.prototype());
        return JsonUtils.parseObject(JsonUtils.toJsonString(content), JsonNode.class);
    }

    static byte[] withScreenshots(byte[] original, Map<String, byte[]> screenshots) throws IOException {
        if (screenshots.isEmpty()) return original;
        try (var slides = new XMLSlideShow(new ByteArrayInputStream(original)); var output = new ByteArrayOutputStream()) {
            var size = slides.getPageSize();
            for (var screenshot : screenshots.entrySet()) {
                var page = slides.createSlide();
                var title = page.createTextBox();
                title.setAnchor(new Rectangle2D.Double(size.width * .055, size.height * .04, size.width * .89, size.height * .1));
                title.setText(screenshot.getKey());
                var image = page.createPicture(slides.addPicture(screenshot.getValue(), org.apache.poi.sl.usermodel.PictureData.PictureType.PNG));
                double height = Math.min(size.height * .79, size.width * .9 * 720 / 1280);
                double width = height * 1280 / 720;
                image.setAnchor(new Rectangle2D.Double((size.width - width) / 2, size.height * .16, width, height));
            }
            slides.write(output);
            return output.toByteArray();
        }
    }

    static void checkLayout(String format, Path layout) {
        try (var archive = OPCPackage.open(layout.toFile(), PackageAccess.READ); AutoCloseable file = switch (format) {
            case "pptx" -> new XMLSlideShow(archive);
            case "xlsx" -> new XSSFWorkbook(archive);
            default -> new XWPFDocument(archive);
        }) {
            if (file instanceof XSSFWorkbook book && book.getSheet("报价明细") != null) {
                throw new ServiceException(400, "版式中请保留「报价明细」工作表名称供系统写入。");
            }
        } catch (ServiceException invalid) { throw invalid; }
        catch (Exception invalid) { throw new ServiceException(400, "文件无法作为此格式的 Office 版式使用。"); }
    }

    static byte[] render(Task task, List<Section> sections, byte[] layout) throws IOException {
        var customized = new ByteArrayInputStream(layout == null ? new byte[0] : layout);
        try (var out = new ByteArrayOutputStream()) {
            switch (task.input().format()) {
                case "docx" -> {
                    try (var doc = layout == null ? new XWPFDocument() : new XWPFDocument(customized)) {
                        paragraph(doc, task.input().title(), "Title", 20);
                        paragraph(doc, period(task.input()), null, 11);
                        for (var item : task.metrics().entrySet()) paragraph(doc, item.getKey() + "  " + item.getValue(), null, 11);
                        for (var section : sections) {
                            paragraph(doc, section.title(), "Heading1", 15);
                            for (String line : section.text().split("\\R")) paragraph(doc, line, null, 11);
                        }
                        doc.write(out);
                    }
                }
                case "pptx" -> {
                    try (var slides = layout == null ? new XMLSlideShow() : new XMLSlideShow(customized)) {
                        while (!slides.getSlides().isEmpty()) slides.removeSlide(0);
                        slide(slides, task.input().title(), period(task.input()));
                        if (!task.metrics().isEmpty()) slide(slides, "服务指标", task.metrics().entrySet().stream()
                                .map(item -> item.getKey() + "   " + item.getValue()).collect(Collectors.joining("\n")));
                        for (var section : sections) {
                            int[] points = section.text().codePoints().toArray();
                            for (int offset = 0; offset < points.length; offset += 270) {
                                slide(slides, section.title() + (offset == 0 ? "" : "（续）"),
                                        new String(points, offset, Math.min(270, points.length - offset)));
                            }
                        }
                        slides.write(out);
                    }
                }
                case "xlsx" -> {
                    try (var book = layout == null ? new XSSFWorkbook() : new XSSFWorkbook(customized)) {
                        quoteSheet(book, task, sections);
                        book.write(out);
                    }
                }
                default -> throw new IllegalArgumentException("Unknown Office format");
            }
            return out.toByteArray();
        }
    }

    private static void quoteSheet(XSSFWorkbook book, Task task, List<Section> sections) {
        var sheet = book.createSheet("报价明细");
        var input = task.input();
        sheet.createRow(0).createCell(0).setCellValue(input.title());
        sheet.createRow(1).createCell(0).setCellValue("客户  " + input.client());
        var rates = sheet.createRow(2);
        rates.createCell(0).setCellValue("折扣%"); rates.createCell(1).setCellValue(input.discount().doubleValue());
        rates.createCell(2).setCellValue("税率%"); rates.createCell(3).setCellValue(input.tax().doubleValue());
        var headings = List.of("货号", "产品或服务", "单位", "数量", "不含税单价", "折后金额", "税额", "含税合计");
        var header = sheet.createRow(3);
        var style = book.createCellStyle();
        style.setFillForegroundColor(IndexedColors.LIGHT_CORNFLOWER_BLUE.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        var font = book.createFont(); font.setBold(true); style.setFont(font);
        var amount = book.createCellStyle(); amount.setDataFormat(book.createDataFormat().getFormat("#,##0.00"));
        for (int i = 0; i < headings.size(); i++) {
            var cell = header.createCell(i, CellType.STRING); cell.setCellValue(headings.get(i)); cell.setCellStyle(style);
            sheet.setColumnWidth(i, (i == 1 ? 30 : 15) * 256);
        }
        int row = 4;
        for (var line : task.lines()) {
            var entry = sheet.createRow(row++);
            entry.createCell(0).setCellValue(line.code()); entry.createCell(1).setCellValue(line.name()); entry.createCell(2).setCellValue(line.unit());
            entry.createCell(3).setCellValue(line.quantity().doubleValue()); entry.createCell(4).setCellValue(line.unitPrice().doubleValue());
            entry.createCell(5).setCellFormula("ROUND(D" + row + "*E" + row + "*(1-$B$3/100),2)");
            entry.createCell(6).setCellFormula("ROUND(F" + row + "*$D$3/100,2)");
            entry.createCell(7).setCellFormula("SUM(F" + row + ":G" + row + ")");
            for (int column = 4; column < 8; column++) entry.getCell(column).setCellStyle(amount);
        }
        var totals = sheet.createRow(row);
        totals.createCell(0).setCellValue("合计（人民币）");
        for (int column = 5; column <= 7; column++) {
            char label = (char) ('A' + column);
            var cell = totals.createCell(column);
            cell.setCellFormula("SUM(" + label + "5:" + label + row + ")"); cell.setCellStyle(amount);
        }
        sheet.createFreezePane(0, 4);
        row += 2;
        for (var section : sections) {
            sheet.createRow(row++).createCell(0).setCellValue(section.title());
            for (String line : section.text().split("\\R")) sheet.createRow(row++).createCell(0).setCellValue(line);
        }
        if (input.effort() != null && !input.effort().isEmpty()) {
            var workHeader = sheet.createRow(row++);
            var workColumns = List.of("报价大类", "角色", "人数", "每人投入天数", "投入人天", "估算依据");
            for (int i = 0; i < workColumns.size(); i++) {
                var cell = workHeader.createCell(i);
                cell.setCellValue(workColumns.get(i));
                cell.setCellStyle(style);
            }
            for (var work : input.effort()) {
                var entry = sheet.createRow(row++);
                entry.createCell(0).setCellValue(work.category());
                entry.createCell(1).setCellValue(work.role());
                entry.createCell(2).setCellValue(work.people());
                entry.createCell(3).setCellValue(work.daysPerPerson().doubleValue());
                entry.createCell(4).setCellValue(work.personDays().doubleValue());
                entry.createCell(5).setCellValue(text(work.basis()));
            }
        }
        var evaluator = book.getCreationHelper().createFormulaEvaluator();
        for (int index = 4; index <= 4 + task.lines().size(); index++) {
            for (int column = 5; column < 8; column++) evaluator.evaluateFormulaCell(sheet.getRow(index).getCell(column));
        }
    }

    private static void paragraph(XWPFDocument doc, String text, String style, int size) {
        var paragraph = doc.createParagraph();
        if (style != null) paragraph.setStyle(style);
        var run = paragraph.createRun();
        if (doc.getStyles() == null || style == null) run.setFontSize(size);
        if (style != null) run.setBold(true);
        run.setText(text);
    }

    private static void slide(XMLSlideShow deck, String title, String text) {
        var layout = deck.getSlideMasters().stream().findFirst().map(master -> master.getLayout(SlideLayout.TITLE_AND_CONTENT)).orElse(null);
        var slide = layout == null ? deck.createSlide() : deck.createSlide(layout);
        var size = deck.getPageSize();
        var placeholders = slide.getPlaceholders();
        if (placeholders.length == 0) {
            var box = slide.createTextBox();
            box.setAnchor(new Rectangle2D.Double(size.width * .08, size.height * .08, size.width * .84, size.height * .14));
            box.addNewTextParagraph().addNewTextRun().setFontSize(26.0);
            box.setText(title);
        } else placeholders[0].setText(title);
        if (placeholders.length > 1) bodyText(placeholders[1], text);
        else {
            var box = slide.createTextBox();
            box.setAnchor(new Rectangle2D.Double(size.width * .08, size.height * .25, size.width * .84, size.height * .65));
            bodyText(box, text);
            box.getTextParagraphs().forEach(line -> line.getTextRuns().forEach(run -> run.setFontSize(17.0)));
        }
    }

    private static void bodyText(XSLFTextShape shape, String text) {
        shape.clearText();
        for (String line : text.split("\\R")) shape.addNewTextParagraph().addNewTextRun().setText(line);
    }

    private static String period(Input input) {
        return input.from() == null ? text(input.client()) : input.from() + " 至 " + input.to();
    }

    public record Input(String format, OfficeLibrary.Reference layout, String title, String client, String notes,
                        String industry, String size, String competitors, LocalDate from, LocalDate to,
                        List<UUID> materials, List<Quantity> quantities, BigDecimal tax, BigDecimal discount, Metrics metrics,
                        String outline, String approach, List<Effort> effort, UUID prototypeVersion) {}
    public record Quantity(String code, BigDecimal quantity) {}
    public record Role(String name, Integer people) {}
    public record Effort(String category, String role, Integer people, BigDecimal daysPerPerson, String basis) {
        public BigDecimal personDays() { return daysPerPerson.multiply(BigDecimal.valueOf(people)); }
    }
    public record Metrics(Integer tickets, Integer withinSla, BigDecimal responseMinutes) {}
    public record Line(String code, String name, String unit, BigDecimal quantity, BigDecimal unitPrice, BigDecimal net, BigDecimal tax, BigDecimal total) {}
    public record PrototypePage(String key, String name, String description) {}
    public record PrototypeSource(UUID id, String title, int number, String requirement, int requirementVersion, List<PrototypePage> pages) {}
    public record Task(Input input, List<Line> lines, Map<String, String> metrics, PrototypeSource prototype) {
        Task(Input input, List<Line> lines, Map<String, String> metrics) { this(input, lines, metrics, null); }
    }
    public record Section(String title, String text, String layout, String screen) {
        Section(String title, String text, String layout) { this(title, text, layout, null); }
    }
}
