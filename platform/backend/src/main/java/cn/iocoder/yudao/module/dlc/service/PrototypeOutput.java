package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import tools.jackson.core.json.JsonReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Converts model output to the data-only format consumed by the HTML renderer. */
final class PrototypeOutput {
    private static final Set<String> FIELD_TYPES = Set.of("text", "textarea", "number", "date", "select", "checkbox");
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(JsonReadFeature.ALLOW_TRAILING_COMMA, JsonReadFeature.ALLOW_UNESCAPED_CONTROL_CHARS)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private static final Pattern JSON_FENCE = Pattern.compile("(?is)```(?:json)?[ \\t]*\\R(.*?)\\R[ \\t]*```");

    private PrototypeOutput() {}

    static JsonNode parse(String raw) {
        var value = read(raw.strip());
        if (value != null) return value;
        var fenced = JSON_FENCE.matcher(raw);
        if (fenced.find()) {
            value = read(fenced.group(1));
            if (value != null && !fenced.find()) return value;
        }
        throw new FileGeneration.OutputFailure("invalid-json");
    }

    private static JsonNode read(String text) {
        try {
            var value = JSON.readTree(text);
            if (value != null && (value.isObject() || value.isArray())) return value;
        } catch (tools.jackson.core.JacksonException ignored) {
            // Malformed content is intentionally excluded from task history and recovery prompts.
        }
        return null;
    }

    static JsonNode normalize(JsonNode value) {
        var screens = value.isArray() ? value : first(value, "screens", "pages");
        if (!screens.isArray() || screens.isEmpty()) {
            throw invalid("screens 必须包含至少一个页面");
        }
        var datasets = PrototypeData.datasets(value.path("datasets"));
        var pages = new ArrayList<Page>();
        var names = new HashMap<String, String>();
        var keys = new HashSet<String>();
        var originalIds = new HashMap<String, String>();
        for (var screen : screens) {
            int number = pages.size() + 1;
            String name = label(first(screen, "name", "title", "label"), 80);
            if (name.isEmpty()) throw invalid("第 " + number + " 页缺少名称");
            String originalId = label(first(screen, "key", "id"), 160);
            String key = originalId.matches("[A-Za-z0-9][A-Za-z0-9-]{0,47}") ? originalId
                    : originalId.replaceAll("[^A-Za-z0-9]+", "-").replaceAll("^-|-$", "");
            if (key.isEmpty() || key.length() > 48 || keys.contains(key)) {
                key = "page-" + number;
                while (keys.contains(key)) key += "-next";
            }
            keys.add(key);
            if (!originalId.isEmpty() && originalIds.putIfAbsent(originalId, key) != null) throw invalid("页面标识重复");
            addAlias(names, name, key);
            pages.add(new Page(key, name, screen));
        }

        var result = new ArrayList<Map<String, Object>>();
        for (var page : pages) {
            var screen = page.node();
            var fields = collection(first(screen, "fields", "inputs"), "输入字段");
            var actions = collection(first(screen, "actions", "buttons"), "页面操作");
            var cleanFields = new ArrayList<Map<String, Object>>();
            for (var field : fields) cleanFields.add(field(field));
            var cleanActions = new ArrayList<Map<String, Object>>();
            for (var action : actions) {
                String name = label(first(action, "label", "name", "title", "text"), 45);
                if (name.isEmpty()) continue;
                var targetNode = first(action, "target", "targetPage", "to");
                if (targetNode.isObject()) targetNode = first(targetNode, "key", "id", "name");
                String target = label(targetNode, 160).replaceFirst("^#", "");
                String destination = originalIds.getOrDefault(target, keys.contains(target) ? target : names.getOrDefault(target, ""));
                var changes = PrototypeData.mutations(action.path("mutations"), datasets.keySet());
                cleanActions.add(changes.isEmpty() ? Map.of("label", name, "target", destination)
                        : Map.of("label", name, "target", destination, "mutations", changes));
            }
            String description = label(first(screen, "description", "body", "summary"), 2400);
            var blocks = blocks(screen.path("blocks"), datasets.keySet());
            if (description.isEmpty() && cleanFields.isEmpty() && blocks.isEmpty()
                    && cleanActions.stream().noneMatch(action -> !"".equals(action.get("target")) || action.containsKey("mutations"))) {
                throw invalid("页面缺少正文、控件或可用的展示内容");
            }
            String layout = label(screen.path("layout"), 20);
            result.add(Map.of("key", page.key(), "name", page.name(), "description", description, "fields", cleanFields,
                    "actions", cleanActions, "navigation", booleanValue(screen.path("navigation")), "blocks", blocks,
                    "group", label(screen.path("group"), 50), "layout", Set.of("dashboard", "list", "detail", "form", "dialog", "drawer", "workflow").contains(layout) ? layout : ""));
        }
        return JsonUtils.parseObject(JsonUtils.toJsonString(Map.of("screens", result, "datasets", datasets)), JsonNode.class);
    }

    private static void addAlias(Map<String, String> aliases, String alias, String key) {
        if (!alias.isEmpty()) aliases.merge(alias, key, (before, after) -> before.equals(after) ? before : "");
    }

    private static Map<String, Object> field(JsonNode field) {
        String name = label(first(field, "label", "name", "title"), 65);
        if (name.isEmpty()) throw invalid("输入控件缺少名称");
        String type = label(field.path("type"), 24).toLowerCase(Locale.ROOT);
        type = switch (type) {
            case "input", "string", "tel", "email", "password" -> "text";
            case "radio", "dropdown", "picker" -> "select";
            case "switch", "toggle", "boolean" -> "checkbox";
            case "integer", "decimal" -> "number";
            default -> type.isEmpty() ? "text" : type;
        };
        if (!FIELD_TYPES.contains(type)) throw invalid("输入控件类型不受支持");
        var options = new ArrayList<String>();
        if ("select".equals(type)) {
            for (var option : collection(field.path("options"), "下拉选项")) {
                String value = label(option.isObject() ? first(option, "label", "name", "value") : option, 65);
                if (!value.isEmpty() && !options.contains(value)) options.add(value);
            }
            if (options.size() < 2) throw invalid("下拉控件至少需要两个不同选项");
        }
        return Map.of("label", name, "type", type, "required", booleanValue(field.path("required")), "options", options);
    }

    private static List<Map<String, Object>> blocks(JsonNode blocks, Set<String> datasets) {
        var result = new ArrayList<Map<String, Object>>();
        if (!blocks.isArray()) return result;
        for (var block : blocks) {
            String type = label(block.path("type"), 10).toLowerCase(Locale.ROOT);
            String title = label(first(block, "title", "name"), 80);
            if (title.isEmpty()) continue;
            var cleaned = switch (type) {
                case "table" -> datasets.contains(block.path("dataset").asText()) ? boundTable(block, title) : table(block, title);
                case "chart" -> chart(block, title, datasets);
                case "list", "stats", "steps" -> items(block, type, title);
                case "card", "cards" -> items(block, "list", title);
                default -> Map.<String, Object>of();
            };
            if (!cleaned.isEmpty()) result.add(cleaned);
            if (result.size() == 5) break;
        }
        return result;
    }

    private static Map<String, Object> boundTable(JsonNode block, String title) {
        var names = new ArrayList<String>();
        var keys = new ArrayList<String>();
        for (var column : block.path("columns")) {
            String key = column.path("key").asText();
            String name = label(first(column, "label", "title"), 50);
            if (!PrototypeData.key(key) || name.isBlank() || keys.contains(key)) continue;
            keys.add(key);
            names.add(name);
        }
        return names.isEmpty() ? Map.of() : Map.of("type", "table", "title", title, "dataset", block.path("dataset").asText(), "columns", names, "columnKeys", keys);
    }

    private static Map<String, Object> chart(JsonNode block, String title, Set<String> datasets) {
        String dataset = block.path("dataset").asText(), category = block.path("category").asText(), value = block.path("value").asText();
        return datasets.contains(dataset) && PrototypeData.key(category) && PrototypeData.key(value)
                ? Map.of("type", "chart", "title", title, "dataset", dataset, "category", category, "value", value) : Map.of();
    }

    private static Map<String, Object> table(JsonNode block, String title) {
        var columns = new LinkedHashMap<String, String>();
        var values = block.path("columns");
        var rows = block.path("rows");
        if (!values.isArray() || !rows.isArray()) return Map.of();
        for (var column : values) {
            String name = label(column.isObject() ? first(column, "label", "title", "name", "key") : column, 50);
            String key = column.isObject() ? label(first(column, "key", "dataIndex", "id"), 100) : name;
            if (name.isEmpty() || columns.putIfAbsent(key.isEmpty() ? name : key, name) != null) return Map.of();
            if (columns.size() == 6) break;
        }
        if (columns.isEmpty()) return Map.of();
        var matrix = new ArrayList<List<String>>();
        for (var row : rows) {
            if (!row.isArray() && !row.isObject()) continue;
            var cells = new ArrayList<String>();
            for (String key : columns.keySet()) cells.add(label(row.isArray() ? row.path(cells.size()) : row.path(key), 240));
            if (cells.stream().anyMatch(cell -> !cell.isEmpty())) matrix.add(cells);
            if (matrix.size() == 10) break;
        }
        return Map.of("type", "table", "title", title, "columns", List.copyOf(columns.values()), "rows", matrix);
    }

    private static Map<String, Object> items(JsonNode block, String type, String title) {
        var items = block.path("items");
        var values = new ArrayList<Map<String, String>>();
        if (!items.isArray()) return Map.of();
        for (var item : items) {
            String name = label(item.isObject() ? first(item, "label", "name", "title") : item, 80);
            String detail = label(first(item, "value", "description", "body"), 300);
            if (!name.isEmpty()) values.add(Map.of("label", name, "value", detail));
            if (values.size() == 8) break;
        }
        return values.isEmpty() ? Map.of() : Map.of("type", type, "title", title, "items", values);
    }

    private static Iterable<JsonNode> collection(JsonNode value, String name) {
        if (value.isMissingNode() || value.isNull()) return List.of();
        if (!value.isArray()) throw invalid(name + "必须是数组");
        return value;
    }

    private static JsonNode first(JsonNode item, String... names) {
        for (String name : names) {
            var value = item.path(name);
            if (!value.isMissingNode() && !value.isNull()) return value;
        }
        return item.path(names[0]);
    }

    private static boolean booleanValue(JsonNode value) {
        return value.isBoolean() ? value.asBoolean() : "true".equalsIgnoreCase(value.asText("").strip());
    }

    static String label(JsonNode value, int limit) {
        if (!value.isTextual() && !value.isNumber() && !value.isBoolean()) return "";
        String text = value.asText().replace("\u0000", "").strip();
        int length = text.codePointCount(0, text.length());
        return length > limit ? text.substring(0, text.offsetByCodePoints(0, limit)).stripTrailing() : text;
    }

    private static FileGeneration.OutputFailure invalid(String detail) {
        return new FileGeneration.OutputFailure("invalid-output", detail);
    }

    private record Page(String key, String name, JsonNode node) {}
}
