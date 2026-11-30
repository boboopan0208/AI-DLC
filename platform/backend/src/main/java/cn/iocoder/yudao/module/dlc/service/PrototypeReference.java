package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.jsoup.Jsoup;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

final class PrototypeReference {
    private static final Pattern HEX = Pattern.compile("#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])");
    private PrototypeReference() {}

    static Design read(WorkspaceRepository.Attachment file, String note) {
        String name = file.name().toLowerCase(Locale.ROOT);
        if (name.endsWith(".html") || name.endsWith(".htm")) return html(file, note);
        if (name.endsWith(".png") || name.endsWith(".jpg") || name.endsWith(".jpeg")) return image(file, note);
        throw new ServiceException(400, "原型参考支持 HTML、PNG 或 JPEG。");
    }

    private static Design html(WorkspaceRepository.Attachment input, String note) {
        var document = Jsoup.parse(new String(input.body(), StandardCharsets.UTF_8));
        document.select("script, iframe, frame, object, embed, noscript, template, svg, link, base, meta").remove();
        String css = document.select("style").stream().map(element -> element.data()).limit(20)
                .reduce("", (left, right) -> left + "\n" + right) + "\n" + String.join(";", document.select("[style]").eachAttr("style"));
        var colors = new ArrayList<String>();
        var match = HEX.matcher(css);
        while (match.find() && colors.size() < 16) {
            String color = match.group().toUpperCase(Locale.ROOT);
            if (color.length() == 4) color = "#" + color.substring(1, 2).repeat(2) + color.substring(2, 3).repeat(2) + color.substring(3, 4).repeat(2);
            if (!colors.contains(color)) colors.add(color);
        }
        var signals = new ArrayList<String>();
        for (String selector : List.of("header", "nav", "aside", "main", "footer", "table", "form", "button", "dialog")) {
            int count = document.select(selector).size();
            if (count > 0) signals.add(selector + "=" + count);
        }
        var headings = document.select("h1,h2,h3,[role=heading]").eachText().stream().limit(12).map(value -> limit(value, 100)).toList();
        if (signals.isEmpty() && headings.isEmpty() && colors.isEmpty()) throw new ServiceException(400, "HTML 参考文件中没有可提取的布局或样式。");
        return new Design(input.name(), clean(note), "静态 HTML。区域和控件 " + String.join(", ", signals) + "。标题 " + headings
                + "。候选颜色 " + colors, colors, null);
    }

    private static Design image(WorkspaceRepository.Attachment input, String note) {
        try (var stream = ImageIO.createImageInputStream(new ByteArrayInputStream(input.body()))) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw new IOException("Unknown image");
            var reader = readers.next();
            try {
                reader.setInput(stream, true, true);
                if (!List.of("png", "jpeg").contains(reader.getFormatName().toLowerCase(Locale.ROOT))) throw new IOException("Unknown image format");
                int width = reader.getWidth(0), height = reader.getHeight(0);
                if (width * (long) height > 16000000 || width < 32 || height < 32) throw new IOException("Unsupported image size");
                var params = reader.getDefaultReadParam();
                int sample = Math.max(1, (Math.max(width, height) + 1199) / 1200);
                params.setSourceSubsampling(sample, sample, 0, 0);
                var source = reader.read(0, params);
                var flat = new BufferedImage(source.getWidth(), source.getHeight(), BufferedImage.TYPE_INT_RGB);
                var graphics = flat.createGraphics();
                graphics.setColor(java.awt.Color.WHITE);
                graphics.fillRect(0, 0, flat.getWidth(), flat.getHeight());
                graphics.drawImage(source, 0, 0, null);
                graphics.dispose();
                var counts = new HashMap<Integer, Integer>();
                int stride = Math.max(1, Math.min(flat.getWidth(), flat.getHeight()) / 100);
                for (int y = 0; y < flat.getHeight(); y += stride) for (int x = 0; x < flat.getWidth(); x += stride) {
                    int rgb = flat.getRGB(x, y) & 0xFCFCFC;
                    counts.merge(rgb, 1, Integer::sum);
                }
                var colors = counts.entrySet().stream().sorted(Map.Entry.<Integer, Integer>comparingByValue(Comparator.reverseOrder())
                        .thenComparing(Map.Entry.comparingByKey())).limit(24).map(row -> String.format("#%06X", row.getKey())).toList();
                try (var out = new ByteArrayOutputStream()) {
                    ImageIO.write(flat, "jpeg", out);
                    return new Design(input.name(), clean(note), "截图 " + width + "×" + height + "，"
                            + (height > width * 1.2 ? "纵向界面" : "横向界面") + "，主要颜色 " + colors, colors,
                            "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(out.toByteArray()));
                }
            } finally { reader.dispose(); }
        } catch (IOException | RuntimeException error) {
            throw new ServiceException(400, "无法读取设计截图。请选择有效的 PNG 或 JPEG，图片最多 1600 万像素。");
        }
    }

    static PrototypeStyle.Colors palette(List<Design> designs) {
        var colors = designs.stream().flatMap(item -> item.colors().stream()).distinct().toList();
        var accents = colors.stream().filter(PrototypeReference::saturated).toList();
        String primary = accents.isEmpty() ? "#2056C7" : accents.getFirst();
        String secondary = accents.size() > 1 ? accents.get(1) : "#147B72";
        String background = colors.stream().filter(value -> brightness(value) > 215 || brightness(value) < 40).findFirst().orElse("#EDF3FA");
        return new PrototypeStyle.Colors(primary, secondary, background);
    }

    private static boolean saturated(String value) {
        int rgb = Integer.parseInt(value.substring(1), 16);
        int one = rgb >> 16, two = (rgb >> 8) & 255, three = rgb & 255;
        return Math.max(one, Math.max(two, three)) - Math.min(one, Math.min(two, three)) >= 40;
    }
    private static int brightness(String value) {
        int rgb = Integer.parseInt(value.substring(1), 16);
        return ((rgb >> 16) + ((rgb >> 8) & 255) + (rgb & 255)) / 3;
    }
    private static String clean(String note) { return note == null ? "" : limit(note, 500); }
    private static String limit(String value, int max) { return value.substring(0, Math.min(value.length(), max)); }

    record Design(String file, String note, String signals, List<String> colors, String image) {
        Map<String, String> prompt() { return Map.of("file", file, "note", note, "signals", signals); }
    }
}
