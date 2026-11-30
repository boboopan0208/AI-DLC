package cn.iocoder.yudao.module.dlc.service;

import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

final class OperationsMetrics {
    private OperationsMetrics() {}

    static OfficeOutput.Metrics collect(OfficeOutput.Metrics supplied, List<WorkspaceRepository.Attachment> materials) {
        if (supplied != null && supplied.tickets() != null) return supplied;
        Map<String, Ticket> tickets = new LinkedHashMap<>();
        for (var file : materials) {
            if (!file.name().toLowerCase(Locale.ROOT).endsWith(".xlsx")) continue;
            try (var book = new XSSFWorkbook(new ByteArrayInputStream(file.body()))) {
                var formatter = new DataFormatter();
                formatter.setUseCachedValuesForFormulaCells(true);
                for (var sheet : book) {
                    var header = sheet.getRow(sheet.getFirstRowNum());
                    if (header == null) continue;
                    var columns = new LinkedHashMap<String, Integer>();
                    for (var cell : header) columns.put(formatter.formatCellValue(cell).strip(), cell.getColumnIndex());
                    Integer idColumn = columns.get("工单编号");
                    if (idColumn == null) continue;
                    for (Row row : sheet) {
                        if (row == header) continue;
                        String id = cell(formatter, row, idColumn);
                        if (id.isBlank()) continue;
                        var ticket = new Ticket(sla(cell(formatter, row, columns.get("SLA达标"))),
                                minutes(cell(formatter, row, columns.get("首次响应分钟"))));
                        tickets.merge(id, ticket, OperationsMetrics::merge);
                    }
                }
            } catch (IOException | RuntimeException unreadable) {
                // Prioritize manual figures when a workbook does not supply verifiable rows.
                return supplied;
            }
        }
        if (tickets.isEmpty()) return supplied;
        Integer compliant = tickets.values().stream().anyMatch(item -> item.sla() == null) ? null
                : (int) tickets.values().stream().filter(item -> Boolean.TRUE.equals(item.sla())).count();
        BigDecimal response = tickets.values().stream().anyMatch(item -> item.minutes() == null) ? null
                : tickets.values().stream().map(Ticket::minutes).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new OfficeOutput.Metrics(tickets.size(), compliant, response);
    }

    private static Ticket merge(Ticket first, Ticket second) {
        return new Ticket(java.util.Objects.equals(first.sla(), second.sla()) ? first.sla() : null,
                java.util.Objects.equals(first.minutes(), second.minutes()) ? first.minutes() : null);
    }

    private static String cell(DataFormatter format, Row row, Integer column) {
        return column == null ? "" : format.formatCellValue(row.getCell(column)).strip();
    }

    private static Boolean sla(String value) {
        return switch (value.toLowerCase(Locale.ROOT)) {
            case "是", "达标", "yes", "true", "1" -> true;
            case "否", "未达标", "no", "false", "0" -> false;
            default -> null;
        };
    }

    private static BigDecimal minutes(String value) {
        if (!value.matches("\\d{1,10}(?:\\.\\d{1,2})?")) return null;
        return new BigDecimal(value).stripTrailingZeros();
    }

    private record Ticket(Boolean sla, BigDecimal minutes) {}
}
