package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xslf.usermodel.XMLSlideShow;
import org.apache.poi.xslf.usermodel.XSLFTextShape;
import org.apache.poi.ss.usermodel.DataFormatter;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.ArrayList;
import java.util.List;

final class DocumentMaterial {

    private DocumentMaterial() {}

    static String extract(WorkspaceRepository.Attachment attachment) {
        return extract(attachment, false);
    }

    static String extract(WorkspaceRepository.Attachment attachment, boolean fullDocument) {
        return String.join("\n\n", parts(attachment, fullDocument).stream()
                .map(part -> part.location().equals("正文") ? part.text() : part.location() + "\n" + part.text()).toList());
    }

    static List<Part> parts(WorkspaceRepository.Attachment attachment) { return parts(attachment, false); }

    private static List<Part> parts(WorkspaceRepository.Attachment attachment, boolean fullDocument) {
        String filename = attachment.name().toLowerCase(Locale.ROOT);
        var parts = new ArrayList<Part>();
        try {
            if (filename.endsWith(".pdf")) {
                try (var pdf = Loader.loadPDF(attachment.body())) {
                    var reader = new PDFTextStripper();
                    int pages = fullDocument ? pdf.getNumberOfPages() : Math.min(pdf.getNumberOfPages(), 100);
                    for (int page = 1; page <= pages; page++) {
                        reader.setStartPage(page);
                        reader.setEndPage(page);
                        parts.add(new Part("第 " + page + " 页", reader.getText(pdf)));
                    }
                }
            } else if (filename.endsWith(".docx")) {
                try (var reader = new XWPFWordExtractor(new XWPFDocument(new ByteArrayInputStream(attachment.body())))) {
                    parts.add(new Part("正文", reader.getText()));
                }
            } else if (filename.endsWith(".xlsx")) {
                try (var book = new XSSFWorkbook(new ByteArrayInputStream(attachment.body()))) {
                    var format = new DataFormatter();
                    format.setUseCachedValuesForFormulaCells(true);
                    for (var sheet : book) {
                        var rows = new StringBuilder();
                        for (var row : sheet) {
                            for (var cell : row) rows.append(cell.getAddress()).append('=').append(format.formatCellValue(cell)).append('\t');
                            rows.append('\n');
                        }
                        parts.add(new Part("工作表 " + sheet.getSheetName(), rows.toString()));
                    }
                }
            } else if (filename.endsWith(".pptx")) {
                try (var slides = new XMLSlideShow(new ByteArrayInputStream(attachment.body()))) {
                    for (var slide : slides.getSlides()) {
                        String text = String.join("\n", slide.getShapes().stream().filter(XSLFTextShape.class::isInstance)
                                .map(XSLFTextShape.class::cast).map(XSLFTextShape::getText).toList());
                        parts.add(new Part("第 " + slide.getSlideNumber() + " 张幻灯片", text));
                    }
                }
            } else if (filename.endsWith(".html") || filename.endsWith(".htm")) {
                var document = org.jsoup.Jsoup.parse(new String(attachment.body(), StandardCharsets.UTF_8));
                document.select("script,style,iframe,object,template").remove();
                parts.add(new Part("正文", document.body().wholeText()));
            } else if (!filename.matches(".*\\.(png|jpe?g)")) {
                parts.add(new Part("正文", new String(attachment.body(), StandardCharsets.UTF_8)));
            }
        } catch (IOException | RuntimeException exception) {
            throw new ServiceException(400, "无法读取附件文字。请检查文件，或补充需求简述后重试。");
        }
        List<Part> readable = parts.stream().map(part -> new Part(part.location(),
                part.text().replace("\u0000", "").replaceFirst("^\uFEFF", "").strip())).filter(part -> !part.text().isEmpty()).toList();
        if (readable.isEmpty()) {
            throw new ServiceException(400, "附件中没有可读取的文字，请补充需求简述。");
        }
        return readable;
    }

    record Part(String location, String text) {}
}
