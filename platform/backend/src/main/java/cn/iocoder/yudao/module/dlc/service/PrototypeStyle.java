package cn.iocoder.yudao.module.dlc.service;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.Map;
import java.util.Set;
import java.util.List;
import java.util.UUID;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;

public record PrototypeStyle(String platform, String preset, String palette,
                             @JsonInclude(JsonInclude.Include.NON_NULL) Colors colors,
                             @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Reference> references) {
    private static final Map<String, Set<String>> PRESETS = Map.of(
            "mini-program", Set.of("services", "workflow"), "desktop", Set.of("admin", "dashboard"));
    private static final Map<String, Colors> COLORS = Map.of(
            "blue", new Colors("#2056C7", "#3B82AE", "#EDF3FA"),
            "green", new Colors("#087656", "#0F766E", "#ECF6F1"),
            "purple", new Colors("#6845B0", "#8B5BB5", "#F4EFFA"),
            "slate", new Colors("#405670", "#25647C", "#EEF1F5"),
            "navy", new Colors("#164080", "#246790", "#EDF2FA"),
            "indigo", new Colors("#4635A9", "#5551C4", "#F0EFFC"),
            "teal", new Colors("#006C70", "#147B59", "#EAF7F5"),
            "amber", new Colors("#A54B12", "#9B5E19", "#FCF3E7"),
            "graphite", new Colors("#2D394B", "#6C495C", "#F1F3F6"),
            "night", new Colors("#8DB6FF", "#7BD9CC", "#111827"));
    static final PrototypeStyle DESKTOP = new PrototypeStyle("desktop", "admin", "blue", null, List.of());

    static PrototypeStyle checked(PrototypeStyle style) {
        if (style == null) return DESKTOP;
        require(style.platform != null && style.preset != null && style.palette != null
                && PRESETS.getOrDefault(style.platform, Set.of()).contains(style.preset)
                && (COLORS.containsKey(style.palette) || Set.of("custom", "reference").contains(style.palette)), "请选择与终端匹配的原型样式和配色。");
        if ("custom".equals(style.palette)) require(style.colors != null, "请填写自定义色板。");
        if (style.colors != null) require(style.colors.valid(), "请使用六位十六进制颜色。");
        if (style.references != null) require(style.references.size() <= 4 && style.references.stream().allMatch(item -> item != null
                && item.attachment() != null && (item.note() == null || item.note().length() <= 500)
                && (item.name() == null || item.name().length() <= 180)), "最多使用 4 份设计参考，每份说明不超过 500 字。");
        return style;
    }

    boolean mobile() { return "mini-program".equals(platform); }
    Colors theme() {
        return ("custom".equals(palette) || "reference".equals(palette)) && colors != null
                ? colors : COLORS.getOrDefault(palette, COLORS.get("blue"));
    }
    boolean dark() { return luminance(theme().background()) < .18; }
    String textOnAccent() { return luminance(theme().primary()) > .179 ? "#111827" : "#FFFFFF"; }

    private static double luminance(String value) {
        int rgb = Integer.parseInt(value.substring(1), 16);
        return .2126 * linear((rgb >> 16) & 255) + .7152 * linear((rgb >> 8) & 255) + .0722 * linear(rgb & 255);
    }
    private static double linear(int channel) {
        double value = channel / 255.0;
        return value <= .04045 ? value / 12.92 : Math.pow((value + .055) / 1.055, 2.4);
    }

    String guidance() {
        return switch (preset) {
            case "services" -> "目标为手机小程序的服务入口。用卡片和服务清单组织入口，优先展示最常用的操作。只有真正的一级入口使用 navigation，最多四个。";
            case "workflow" -> "目标为手机小程序的办理流程。使用步骤、分段表单、处理状态及结果页。按顺序导航，包含返回或重试路径。";
            case "dashboard" -> "目标为桌面 B/S 数据看板。按角色组织导航、指标、状态和下钻列表。用 stats 表示有依据的示例指标，避免把猜测当作真实业务数据。";
            default -> "目标为桌面 B/S 运营后台。设计筛选条件、列表、详情和编辑表单。用 table 呈现需要比较的记录，并定义查看详情的路径。";
        };
    }

    public record Colors(String primary, String secondary, String background) {
        boolean valid() {
            return java.util.stream.Stream.of(primary, secondary, background)
                    .allMatch(item -> item != null && item.matches("#[0-9a-fA-F]{6}"));
        }
    }
    public record Reference(UUID attachment, String note, String name) {}
}
