package cn.iocoder.yudao.module.dlc.service;

import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class PrototypeData {
    private static final Set<String> RESERVED = Set.of("__proto__", "prototype", "constructor");
    private PrototypeData() {}

    static Map<String, List<Map<String, String>>> datasets(JsonNode source) {
        var result = new LinkedHashMap<String, List<Map<String, String>>>();
        for (var entry : source.properties()) {
            if (!key(entry.getKey()) || !entry.getValue().isArray()) continue;
            var rows = new ArrayList<Map<String, String>>();
            var ids = new HashSet<String>();
            for (var row : entry.getValue()) {
                var values = new LinkedHashMap<String, String>();
                for (var field : row.properties()) {
                    if (key(field.getKey()) && scalar(field.getValue())) values.put(field.getKey(), PrototypeOutput.label(field.getValue(), 240));
                }
                String id = values.get("id");
                if (id == null || id.isBlank() || !ids.add(id)) throw invalid("演示记录需要唯一的 id");
                rows.add(values);
            }
            result.put(entry.getKey(), rows);
        }
        return result;
    }

    static List<Map<String, Object>> mutations(JsonNode source, Set<String> datasets) {
        var result = new ArrayList<Map<String, Object>>();
        if (source.isMissingNode() || source.isNull()) return result;
        if (!source.isArray()) throw invalid("操作 mutations 必须是数组");
        for (var change : source) {
            String dataset = change.path("dataset").asText();
            String operation = change.path("operation").asText();
            if (!datasets.contains(dataset) || !Set.of("create", "update").contains(operation)) throw invalid("请核对操作引用的演示数据及类型");
            var values = new LinkedHashMap<String, Object>();
            for (var entry : change.path("values").properties()) {
                if (key(entry.getKey()) && !"id".equals(entry.getKey())) values.put(entry.getKey(), expression(entry.getValue(), datasets));
            }
            if (values.isEmpty()) throw invalid("请填写操作更新的字段");
            var clean = new LinkedHashMap<String, Object>(Map.of("dataset", dataset, "operation", operation, "values", values));
            if ("update".equals(operation) && change.hasNonNull("record")) clean.put("record", expression(change.path("record"), datasets));
            if ("update".equals(operation) && change.path("expect").isObject()) {
                var expect = new LinkedHashMap<String, String>();
                for (var entry : change.path("expect").properties()) {
                    if (key(entry.getKey()) && scalar(entry.getValue())) expect.put(entry.getKey(), PrototypeOutput.label(entry.getValue(), 240));
                }
                clean.put("expect", expect);
            }
            result.add(clean);
        }
        return result;
    }

    private static Object expression(JsonNode value, Set<String> datasets) {
        if (scalar(value)) return PrototypeOutput.label(value, 240);
        if (value.isObject() && value.size() == 1) {
            var entry = value.properties().iterator().next();
            String reference = PrototypeOutput.label(entry.getValue(), 65);
            if ("field".equals(entry.getKey()) && !reference.isBlank()
                    || Set.of("record", "previous").contains(entry.getKey()) && key(reference)
                    || "created".equals(entry.getKey()) && datasets.contains(reference)) return Map.of(entry.getKey(), reference);
        }
        throw invalid("演示操作使用了无效的字段引用");
    }

    static boolean key(String value) { return value.matches("[A-Za-z][A-Za-z0-9_-]{0,47}") && !RESERVED.contains(value); }
    private static boolean scalar(JsonNode value) { return value.isTextual() || value.isNumber() || value.isBoolean(); }
    private static FileGeneration.OutputFailure invalid(String message) { return new FileGeneration.OutputFailure("invalid-output", message); }
}
