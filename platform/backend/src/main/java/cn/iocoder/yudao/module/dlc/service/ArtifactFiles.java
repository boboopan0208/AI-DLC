package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import tools.jackson.databind.JsonNode;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;

final class ArtifactFiles {
    private static final List<String> KEYS = List.of("goal", "scope", "roles", "flows", "features", "exceptions", "acceptance", "questions");
    private static final List<String> HEADINGS = List.of("业务目标", "范围与边界", "用户角色与权限", "业务流程", "功能需求", "异常场景", "验收标准", "待确认事项");
    private static final String SCRIPT = """
            const pages = [...document.querySelectorAll('[data-page]')];
            const back = document.querySelector('[data-back]');
            const directory = document.querySelector('.page-directory');
            const navigation = [];
            let current;
            function show(key, remember = true) {
              if (remember && current && current.dataset.page !== key) navigation.push(current.dataset.page);
              current = pages.find(page => page.dataset.page === key) || pages[0];
              pages.forEach(page => { page.hidden = page !== current; });
              document.querySelectorAll('nav a').forEach(link => {
                if (link.hash === '#' + current.dataset.page) link.setAttribute('aria-current', 'page');
                else link.removeAttribute('aria-current');
              });
              document.querySelector('[role=status]').textContent = current.querySelector('h2').textContent;
              if (back) back.disabled = navigation.length === 0;
              window.scrollTo(0, 0);
            }
            back?.addEventListener('click', () => { if (navigation.length) show(navigation.pop(), false); });
            document.querySelectorAll('nav a').forEach(link => link.addEventListener('click', event => {
              event.preventDefault();
              show(link.hash.slice(1));
              if (directory?.contains(link)) {
                directory.open = false;
                current.querySelector('h2').focus({ preventScroll: true });
              }
            }));
            document.querySelectorAll('form').forEach(form => form.addEventListener('submit', event => event.preventDefault()));
            document.querySelectorAll('button[data-target]').forEach(button => button.addEventListener('click', () => {
              if (button.form.reportValidity()) show(button.dataset.target);
            }));
            document.querySelectorAll('[data-filter]').forEach(input => input.addEventListener('input', () => {
              const keyword = input.value.trim().toLocaleLowerCase();
              const rows = [...input.closest('.block').querySelectorAll('tbody tr')];
              rows.forEach(row => { row.hidden = !row.textContent.toLocaleLowerCase().includes(keyword); });
              input.closest('.block').querySelector('.filter-empty').hidden = rows.some(row => !row.hidden);
            }));
            show(location.hash.slice(1));
            """;
    private static final String STYLE = """
            :root{font:15px/1.6 system-ui,sans-serif;color:#172438;background:#f4f7fb;--blue:#2057d3;--line:#dbe4f1}
            *{box-sizing:border-box}body{margin:0}header{background:#142a4d;color:white;padding:1.6rem clamp(1rem,4vw,4rem)}
            h1,h2{margin:.2rem 0 .6rem;line-height:1.25}header p{margin:0;color:#cbd9f1}.layout{max-width:1250px;margin:auto;display:grid;grid-template-columns:240px 1fr;gap:1.5rem;padding:1.5rem}
            nav,main{background:white;border:1px solid var(--line);border-radius:14px;padding:1.3rem;min-width:0}nav{align-self:start}nav a{display:block;padding:.6rem .75rem;margin:.2rem 0;border-radius:7px;color:#263d62;text-decoration:none}nav a[aria-current],nav a:hover{background:#eaf1ff;color:#174cb7}
            .details{white-space:pre-line;color:#3b4b64}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr));gap:1rem;margin:1.2rem 0}label{display:grid;gap:.35rem;font-weight:600}input,select,textarea,button{font:inherit}input:not([type=checkbox]),select,textarea{height:auto;min-height:42px;width:100%;border:1px solid #b6c8e2;border-radius:7px;padding:.5rem;background:white;color:#172438}textarea{min-height:90px}input[type=checkbox]{width:18px;height:18px}.actions{display:flex;flex-wrap:wrap;gap:.6rem;margin-top:1rem}button{border:1px solid var(--blue);border-radius:7px;background:var(--blue);color:white;cursor:pointer;padding:.45rem 1rem}button+button{background:white;color:var(--blue)}:focus-visible{outline:3px solid #8fb5ff;outline-offset:2px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}@media(max-width:680px){.layout{grid-template-columns:1fr;padding:.85rem}nav a{display:inline-block}}
            """;
    private static final String PRESET_STYLE = """
            :root{--tint:color-mix(in srgb,var(--accent) 9%,white);--paper:#fff;--line:#dfe6ed;color:#15243a;background:#edf1f6}
            body{min-width:0}header,.layout{min-width:0}h1,h2,h3,p,label,th,td,a,button{overflow-wrap:anywhere}h3{margin:0}
            button{background:var(--accent);border-color:var(--accent);min-height:42px}button+button{color:var(--accent)}
            nav a[aria-current],nav a:hover{background:var(--tint);color:var(--accent)}
            main section[hidden],[hidden]{display:none!important}.block{margin:1rem 0;border:1px solid var(--line);border-radius:12px;padding:1rem;background:var(--paper)}
            .block ol,.block ul{margin:.65rem 0 0;padding:0;list-style:none}.block li{padding:.6rem 0}.block li+li{border-top:1px solid var(--line)}
            .block li strong,.block li span{display:block}.block li span{color:#47586e}.block.stats ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(145px,100%),1fr));gap:.8rem}
            .block.stats li{background:var(--tint);border:0;padding:.8rem;border-radius:9px}.block.stats li span{color:var(--accent);font-weight:700;font-size:1.15rem}
            .block.steps ol{counter-reset:step}.block.steps li{position:relative;padding-left:2.5rem;counter-increment:step}
            .block.steps li::before{content:counter(step);position:absolute;left:.1rem;top:.7rem;border-radius:50%;background:var(--tint);color:var(--accent);width:1.6rem;height:1.6rem;line-height:1.6rem;text-align:center;font-weight:700}
            .table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;margin-top:.75rem}th,td{text-align:left;padding:.65rem;border-bottom:1px solid var(--line)}th{background:var(--tint)}
            .filter{max-width:340px;margin-top:.75rem}.filter-empty{margin:.5rem 0;color:#47586e}
            body.desktop>header{background:#fff;color:#15243a;padding:1rem clamp(1rem,3vw,3rem);border-bottom:1px solid var(--line)}
            body.desktop>header h1{font-size:1.25rem;margin:0}body.desktop>header p{font-size:.85rem;color:#5c697a;margin-top:.25rem}
            .desktop .layout{max-width:1550px;grid-template-columns:210px minmax(0,1fr);gap:1.25rem}
            .desktop nav{border-radius:10px}.desktop main{padding:1.55rem;border-radius:10px}.desktop.dashboard main{background:#f8fafd}
            .desktop.dashboard .block.stats{border-top:3px solid var(--accent)}
            body.mobile{width:100%;max-width:430px;min-height:100vh;margin:auto;background:#f6f8fa;box-shadow:0 0 30px #15243a18}
            .mobile>header{position:sticky;top:0;z-index:2;display:grid;grid-template-columns:54px minmax(0,1fr) 54px;align-items:center;gap:.3rem;padding:.55rem .7rem;background:white;color:#15243a;border-bottom:1px solid var(--line)}
            .mobile>header h1{text-align:center;font-size:1rem;margin:0}.mobile>header button{background:white;color:var(--accent);border-color:transparent;padding:0}
            .mobile>header button:disabled{visibility:hidden}.mobile .layout{display:block;padding:.85rem}.mobile.has-tabs .layout{padding-bottom:5.15rem}
            .mobile main{background:transparent;border:0;padding:0}.mobile main section{background:white;border-radius:14px;padding:1rem;min-width:0}
            .mobile h2{font-size:1.25rem}.mobile.services main section{border-top:4px solid var(--accent)}
            .mobile.services .block.list{background:var(--tint);border:0}.mobile.workflow .block.steps{border-inline-start:4px solid var(--accent)}
            .mobile .fields{grid-template-columns:minmax(0,1fr);gap:.9rem}.mobile input:not([type=checkbox]),.mobile select,.mobile textarea{min-height:46px;font-size:16px}
            .mobile .actions{display:grid;grid-template-columns:minmax(0,1fr);gap:.55rem}.mobile .actions button{min-height:46px}
            .mobile .layout>nav{position:fixed;bottom:0;left:50%;transform:translateX(-50%);z-index:2;width:min(100%,430px);border:0;border-top:1px solid var(--line);border-radius:0;display:flex;align-items:stretch;justify-content:center;padding:.35rem .4rem max(.35rem,env(safe-area-inset-bottom));box-shadow:0 -4px 18px #15243a0b}
            .mobile .layout>nav a{flex:1;min-width:0;display:grid;place-items:center;text-align:center;font-size:.82rem;padding:.35rem;min-height:46px}
            .page-directory{grid-column:3}.page-directory summary{cursor:pointer;color:var(--accent);min-height:44px;display:grid;place-items:center;border-radius:7px}
            .page-directory summary:hover,.page-directory[open] summary{background:var(--tint)}
            .page-directory nav{position:absolute;right:.7rem;top:100%;width:min(19rem,calc(100% - 1.4rem));max-height:60vh;overflow:auto;padding:.4rem;box-shadow:0 8px 22px #15243a22}
            .page-directory nav a{display:flex;align-items:center;min-height:44px}
            .actions button:disabled{background:#edf1f6;color:#45576c;border-color:var(--line);cursor:default}
            .mobile table,.mobile tbody,.mobile tr,.mobile td{display:block}.mobile thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
            .mobile tr{margin:.5rem 0;border:1px solid var(--line);border-radius:8px;padding:.35rem}.mobile td{display:grid;grid-template-columns:1fr 1.4fr;gap:.5rem;border:0;padding:.3rem}
            .mobile td::before{content:attr(data-column);font-weight:650}.mobile .block.stats ul{grid-template-columns:repeat(2,minmax(0,1fr))}
            @media(max-width:700px){.desktop .layout{grid-template-columns:minmax(0,1fr);padding:.75rem}.desktop main{padding:1rem}}
            """;

    static String schema(String kind) {
        if ("requirement".equals(kind)) {
            return """
                    生成一份可交付评审的完整 PRD。输出对象包含字段 goal、scope、roles、flows、features、exceptions、acceptance、questions，
                    依次为业务目标、范围与边界、角色和权限、业务流程、功能需求、异常处理、可验证验收标准、待确认事项。字段均为非空字符串。
                    功能需求分项编号，写明操作、规则、反馈和状态。验收标准与功能编号对应。需要分段时使用 JSON 字符串中的换行，不确定内容列为待确认。
                    只返回 JSON 对象。结构示例 {"goal":"业务目标","scope":"范围与边界","roles":"角色与权限","flows":"业务流程",
                    "features":"功能需求","exceptions":"异常处理","acceptance":"验收标准","questions":"待确认事项"}。
                    """;
        }
        return """
                输出对象字段 screens，为 2 到 12 个与需求匹配的页面。设计入口、主流程、关键分支、状态反馈和必要的恢复路径，切勿套用固定审批页。
                每页包含 key（唯一的英文字母或数字标识，可含连字符）、name、description、fields、actions。具体写明页面信息和业务规则。
                fields 是 0 到 10 个输入控件，每项有 label、type（text、textarea、number、date、select、checkbox）、required 布尔值，
                select 还需 2 到 8 个字符串 options。actions 是 0 到 6 个可点按的操作，每项有 label 和 target（目标页面的 key）。
                需要跳转的操作应引用已有页面的 key。纯展示页面的 actions 可以为空。根据修改意见调整上一版本中的页面、输入项、交互和业务分支。
                页面可提供 navigation 布尔值（是否为一级菜单）和 blocks（最多 5 个有结构的展示组件）。
                blocks 每项含 type 和 title。list、stats、steps 含 items（不超过 8 条，每条 label 和 value 均为字符串）。
                table 含 columns（1 到 6 个标题）和 rows（不超过 10 行，每行字符串数量与列数一致）。表格示例使用虚拟数据。
                依实际业务选用组件，优先覆盖首页、业务清单、详情、主流程和异常反馈。
                只返回 JSON 对象。结构示例 {"screens":[{"key":"entry","name":"录入","description":"内容","fields":[{"label":"姓名","type":"text","required":true}],
                "actions":[{"label":"提交","target":"result"}]},{"key":"result","name":"结果","description":"结果信息","fields":[],"actions":[]}]}。
                """;
    }

    static Map<String, String> prd(JsonNode value) {
        var fields = new LinkedHashMap<String, String>();
        KEYS.forEach(key -> fields.put(key, text(value.path(key), 10000)));
        return fields;
    }

    static byte[] word(String title, int number, Map<String, String> fields) throws IOException {
        try (var document = new XWPFDocument(); var output = new ByteArrayOutputStream()) {
            document.getProperties().getCoreProperties().setTitle(title);
            paragraph(document, title, 23, true, "17365D");
            paragraph(document, "产品需求文档  /  生成稿 G" + number, 11, false, "50637D");
            for (int index = 0; index < KEYS.size(); index++) {
                String content = fields.get(KEYS.get(index));
                if (content == null) continue;
                paragraph(document, (index + 1) + "  " + HEADINGS.get(index), 15, true, "17365D");
                for (String line : content.lines().toList()) paragraph(document, line, 11, false, "202B3D");
            }
            document.write(output);
            return output.toByteArray();
        }
    }

    private static void paragraph(XWPFDocument document, String text, int size, boolean bold, String color) {
        var paragraph = document.createParagraph();
        paragraph.setSpacingAfter(bold ? 200 : 112);
        var run = paragraph.createRun();
        run.setFontFamily("Microsoft YaHei");
        run.setFontFamily("Microsoft YaHei", org.apache.poi.xwpf.usermodel.XWPFRun.FontCharRange.eastAsia);
        run.setFontSize(size);
        run.setBold(bold);
        run.setColor(color);
        run.setText(text);
    }

    private static String theme(PrototypeStyle style) {
        var colors = style.theme();
        String variables = ":root{--accent:" + colors.primary() + ";--secondary:" + colors.secondary() + ";--canvas:" + colors.background()
                + ";--on-accent:" + style.textOnAccent() + ";}";
        return variables + """
                :root{background:var(--canvas);--tint:color-mix(in srgb,var(--accent) 11%,var(--paper))}
                body.mobile{background:var(--canvas)}
                body.desktop>header{border-block-start:3px solid var(--secondary)}
                .mobile.services main section,.mobile.workflow .block.steps,.desktop.dashboard .block.stats{border-color:var(--secondary)}
                button:not(:disabled){color:var(--on-accent)}
                button+button:not(:disabled),.mobile>header button:not(:disabled){background:var(--paper);color:var(--accent)}
                :focus-visible{outline-color:var(--secondary)}
                """ + (style.dark() ? """
                :root{color-scheme:dark;--paper:#1D293B;--line:#3C4B61;color:#EFF4FC}
                body.desktop>header,.mobile>header,main,nav,.block{background:var(--paper);color:#EFF4FC}
                body.desktop>header p,.details,nav a{color:#D3DEF0}
                input:not([type=checkbox]),select,textarea{background:#162132;border-color:var(--line);color:#EFF4FC}
                .actions button:disabled{background:#2B394B;color:#BAC9E0}
                """ : "");
    }

    static byte[] html(String title, String source, JsonNode value) {
        return html(title, source, value, PrototypeStyle.DESKTOP);
    }

    static byte[] html(String title, String source, JsonNode value, PrototypeStyle style) {
        var screens = value.path("screens");
        var links = new ArrayList<JsonNode>();
        for (var screen : screens) {
            if (!style.mobile() || screen.path("navigation").asBoolean() && links.size() < 4) links.add(screen);
        }
        if (style.mobile() && links.size() < 2) links.clear();
        boolean useDirectory = style.mobile() && hasUnreachablePages(screens, links);
        var html = new StringBuilder("<!doctype html><html lang=zh-CN><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>");
        html.append("<meta http-equiv=Content-Security-Policy content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-")
                .append(scriptHash()).append("'; form-action 'none'; base-uri 'none'\"><title>").append(escape(title))
                .append("</title><style>").append(STYLE).append(PRESET_STYLE).append(theme(style))
                .append("</style></head><body class=\"").append(style.mobile() ? "mobile" : "desktop").append(' ').append(style.preset())
                .append(style.mobile() && !links.isEmpty() ? " has-tabs" : "").append("\" data-platform=\"").append(style.platform()).append("\" data-preset=\"")
                .append(style.preset()).append("\" data-palette=\"").append(style.palette()).append("\"><header>");
        if (style.mobile()) html.append("<button type=button data-back disabled>返回</button>");
        html.append("<h1>").append(escape(title)).append("</h1>");
        if (useDirectory) {
            html.append("<details class=page-directory><summary>目录</summary>");
            writeNavigation(html, screens, "页面目录");
            html.append("</details>");
        }
        html.append("<p").append(style.mobile() ? " class=sr" : "").append('>')
                .append(escape(source)).append("</p></header><div class=layout>");
        if (!links.isEmpty()) writeNavigation(html, links, "原型页面");
        html.append("<main><p class=sr role=status></p>");
        for (var screen : screens) {
            html.append("<section hidden data-page=\"").append(screen.path("key").asText()).append("\"><h2 tabindex=-1>")
                    .append(escape(screen.path("name").asText())).append("</h2><p class=details>")
                    .append(escape(screen.path("description").asText())).append("</p>");
            for (var block : screen.path("blocks")) writeBlock(html, block);
            html.append("<form><div class=fields>");
            for (var field : screen.path("fields")) writeField(html, field);
            html.append("</div><div class=actions>");
            for (var action : screen.path("actions")) {
                String label = escape(action.path("label").asText());
                String target = action.path("target").asText();
                if (target.isEmpty()) html.append("<button type=button disabled>").append(label).append("（待连接）</button>");
                else html.append("<button type=button data-target=\"").append(escape(target)).append("\">").append(label).append("</button>");
            }
            html.append("</div></form></section>");
        }
        return html.append("</main></div><script>").append(SCRIPT).append("</script></body></html>").toString().getBytes(StandardCharsets.UTF_8);
    }

    private static void writeNavigation(StringBuilder html, Iterable<JsonNode> pages, String label) {
        html.append("<nav aria-label=\"").append(label).append("\">");
        for (var page : pages) html.append("<a href=\"#").append(escape(page.path("key").asText())).append("\">")
                .append(escape(page.path("name").asText())).append("</a>");
        html.append("</nav>");
    }

    private static boolean hasUnreachablePages(JsonNode screens, List<JsonNode> tabs) {
        var reachable = new HashSet<String>();
        reachable.add(screens.path(0).path("key").asText());
        for (var tab : tabs) reachable.add(tab.path("key").asText());
        int previous;
        do {
            previous = reachable.size();
            for (var screen : screens) {
                if (!reachable.contains(screen.path("key").asText())) continue;
                for (var action : screen.path("actions")) {
                    String target = action.path("target").asText();
                    if (!target.isEmpty()) reachable.add(target);
                }
            }
        } while (previous != reachable.size());
        return reachable.size() < screens.size();
    }

    private static void writeBlock(StringBuilder html, JsonNode block) {
        String type = block.path("type").asText();
        html.append("<div class=\"block ").append(type).append("\"><h3>").append(escape(block.path("title").asText())).append("</h3>");
        if ("table".equals(type)) {
            html.append("<label class=filter>筛选记录<input type=search data-filter></label><div class=table-wrap><table><thead><tr>");
            var columns = block.path("columns");
            for (var column : columns) html.append("<th scope=col>").append(escape(column.asText())).append("</th>");
            html.append("</tr></thead><tbody>");
            for (var row : block.path("rows")) {
                html.append("<tr>");
                for (int i = 0; i < row.size(); i++) html.append("<td data-column=\"").append(escape(columns.path(i).asText())).append("\">")
                        .append(escape(row.path(i).asText())).append("</td>");
                html.append("</tr>");
            }
            html.append("</tbody></table></div><p class=filter-empty").append(block.path("rows").isEmpty() ? "" : " hidden").append(">暂无匹配记录</p>");
        } else {
            String tag = "steps".equals(type) ? "ol" : "ul";
            html.append('<').append(tag).append('>');
            for (var item : block.path("items")) html.append("<li><strong>").append(escape(item.path("label").asText()))
                    .append("</strong><span>").append(escape(item.path("value").asText())).append("</span></li>");
            html.append("</").append(tag).append('>');
        }
        html.append("</div>");
    }

    static JsonNode legacy(WorkspaceService.Prototype prototype) {
        var screens = new ArrayList<Map<String, Object>>();
        var pages = prototype.pages();
        for (int index = 0; index < pages.size(); index++) {
            var page = pages.get(index);
            var fields = index == 0 ? List.of(Map.of("label", page.field(), "type", "text", "required", false)) : List.of();
            screens.add(Map.of("key", "page-" + index, "name", page.name(), "description", page.body(), "fields", fields,
                    "actions", List.of(Map.of("label", page.action(), "target", "page-" + (index + 1) % pages.size()))));
        }
        return JsonUtils.parseObject(JsonUtils.toJsonString(Map.of("screens", screens)), JsonNode.class);
    }

    private static void writeField(StringBuilder html, JsonNode field) {
        html.append("<label>").append(escape(field.path("label").asText()));
        String required = field.path("required").asBoolean() ? " required" : "";
        switch (field.path("type").asText()) {
            case "select" -> {
                html.append("<select").append(required).append("><option value=\"\">请选择</option>");
                for (var option : field.path("options")) html.append("<option>").append(escape(option.asText())).append("</option>");
                html.append("</select>");
            }
            case "textarea" -> html.append("<textarea").append(required).append("></textarea>");
            default -> html.append("<input type=\"").append(field.path("type").asText()).append("\"").append(required).append('>');
        }
        html.append("</label>");
    }

    private static String text(JsonNode value, int limit) {
        String text = value.asText("").strip();
        require(value.isTextual() && AiSettings.valid(text, limit), "文件生成内容不完整或超出长度限制。");
        return text;
    }

    private static String escape(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;");
    }

    private static String scriptHash() {
        try {
            return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(SCRIPT.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }
}
