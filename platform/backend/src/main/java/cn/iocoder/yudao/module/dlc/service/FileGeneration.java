package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import tools.jackson.databind.JsonNode;

import java.util.Set;
import java.util.function.Function;

final class FileGeneration {
    private static final int CHAT_OVERHEAD = 256;
    private static final int DEEPSEEK_CONTEXT = 1_000_000;
    private static final int DEEPSEEK_MAX_OUTPUT = 393_216;
    private static final Set<String> DEEPSEEK_FILE_MODELS = Set.of("deepseek-flash", "deepseek-v4-pro", "deepseek-v4-flash");

    private FileGeneration() {}

    static boolean deepSeek(AiSettings.Model model) {
        String id = model.providerModel().substring(model.providerModel().indexOf('/') + 1);
        return AiSettings.officialDeepSeek(model) && DEEPSEEK_FILE_MODELS.contains(id);
    }

    static int estimatedTokens(String instruction, String context) {
        return tokens(instruction) + tokens(context) + CHAT_OVERHEAD;
    }

    private static int tokens(String text) {
        int ascii = 0;
        int estimate = 0;
        for (int offset = 0; offset < text.length();) {
            int cp = text.codePointAt(offset);
            offset += Character.charCount(cp);
            if (cp < 128) ascii++;
            else estimate += cp < 0x2e80 || cp > 0xffff ? 2 : 1;
        }
        return estimate + (ascii + 2) / 3;
    }

    static Integer outputLimit(AiSettings.Model model, int estimatedInput) {
        Integer configured = model.outputLimit();
        if (!deepSeek(model)) return configured;
        int capacity = DEEPSEEK_CONTEXT - estimatedInput;
        if (capacity <= 0) return configured;
        return Math.min(configured == null ? DEEPSEEK_MAX_OUTPUT : configured, Math.min(DEEPSEEK_MAX_OUTPUT, capacity));
    }

    static JsonNode decode(String kind, JsonNode reply, Function<String, JsonNode> parse) {
        var choice = reply.path("choices").path(0);
        String finish = choice.path("finish_reason").asText("");
        if ("length".equals(finish)) throw new OutputFailure("output-truncated");
        if ("content_filter".equals(finish)) throw new OutputFailure("output-filtered");
        if (!finish.isEmpty() && !"stop".equals(finish)) throw new OutputFailure("invalid-output");
        String content = choice.path("message").path("content").asText("");
        if (content.isBlank()) throw new OutputFailure("empty-output");
        if ("prototype".equals(kind)) return PrototypeOutput.normalize(PrototypeOutput.parse(content));
        JsonNode parsed;
        try { parsed = parse.apply(content); }
        catch (RuntimeException error) { throw new OutputFailure("invalid-json"); }
        if (OfficeOutput.supports(kind)) {
            OfficeOutput.sections(parsed);
            return parsed;
        }
        try { return JsonUtils.parseObject(JsonUtils.toJsonString(ArtifactFiles.prd(parsed)), JsonNode.class); }
        catch (cn.iocoder.yudao.framework.common.exception.ServiceException error) { throw new OutputFailure("invalid-output"); }
    }

    static boolean correctable(String failure) {
        return "output-truncated".equals(failure) || "empty-output".equals(failure) || "invalid-json".equals(failure) || "invalid-output".equals(failure);
    }

    static boolean structural(String failure) {
        return "invalid-json".equals(failure) || "invalid-output".equals(failure);
    }

    static boolean transientUpstream(String failure) {
        return "upstream-500".equals(failure) || "upstream-502".equals(failure) || "upstream-503".equals(failure);
    }

    static boolean timedOut(String failure) {
        return "gateway-timeout".equals(failure) || "upstream-408".equals(failure) || "upstream-504".equals(failure);
    }

    static String recovery(String kind, String failure, String detail, int attempt) {
        String previous = "\n上次未收到完整 JSON。";
        if (!"prototype".equals(kind)) return previous
                + "请完整重新输出一个 JSON 对象，所有必填字段均应出现。删去重复描述与格式标记，保留来源中的关键事实和验收要求。";
        if (timedOut(failure)) return """
                \n上次模型调用超时。本次直接输出完整的 screens JSON，保留模板要求的全部页面、业务字段和跳转。
                减少每页重复的解释与示例数据，优先保留能操作的控件、实际状态和错误恢复路径。不要限制页面数，也不要添加说明文字。
                """;
        String reason = detail != null ? detail : switch (failure) {
            case "invalid-json" -> "返回内容无法解析为完整 JSON";
            case "output-truncated" -> "返回内容在输出过程中被截断";
            default -> "返回内容未满足原型文件结构";
        };
        return previous + "上次校验定位：" + reason + "。请保留用户要求、主流程及关键异常路径。"
                + "只输出完整的 JSON 对象，字符串用双引号，正文使用简洁单行文本，避免在字符串中嵌套代码、引号或 Markdown。"
                + (attempt == 1 ? "按原型文件规范修复字段和页面跳转。" : """
                   本轮启用简化结构。将组件中的重要信息写进对应页面的 description，省略整个 blocks 字段。
                   只使用 screens、key、name、description、fields、actions、navigation。各页面的 key 唯一，跨页跳转使用已有 key。
                   如果输入控件无法用规定类型表达，用页面描述保留其业务含义。纯展示页面的 actions 可为空。
                   """);
    }

    static String errorMessage(String failure, String detail) {
        if (detail != null && "invalid-output".equals(failure)) {
            return "模型返回的原型结构仍不完整：" + detail + "。请调整模板或切换模型后重试。";
        }
        if ("invalid-json".equals(failure)) return "模型返回的原型 JSON 无法解析。已尝试自动修复，请重试或切换模型。";
        return errorMessage(failure);
    }

    static String errorMessage(String failure) {
        return switch (failure == null ? "" : failure) {
            case "output-truncated" -> "模型输出已达到长度上限。可改用支持更长输出的模型或简化模板。";
            case "empty-output" -> "模型未返回可用正文。请重试或更换模型。";
            case "invalid-json", "invalid-output" -> "模型返回的内容缺少必要字段或格式不完整。请调整模板或更换模型。";
            case "output-filtered" -> "模型服务拦截了本次输出。请检查输入和模板后调整内容。";
            case "model-context-limit" -> "模型服务拒绝了过长的输入。请缩短资料或使用支持更大上下文的模型。";
            case "gateway-timeout", "upstream-408", "upstream-504" -> "模型调用超时。请重试或调整网关规则的超时。";
            case "gateway-io", "gateway-unconfigured" -> "无法连接 AI 网关。请检查网关状态与接入配置。";
            case "upstream-401", "upstream-403" -> "模型服务拒绝访问。请检查 API Key、调用权限和网关配置。";
            case "upstream-402" -> "模型服务余额不足。请检查服务商账户额度。";
            case "upstream-429" -> "模型服务限流。请稍后重试或切换模型。";
            case "model-overloaded" -> "模型服务当前负载过高。请稍后重试，或选择其他已启用的模型。";
            case "model-concurrency-limit" -> "模型服务达到并发上限。请等待其他请求完成后重试。";
            case "model-minute-limit" -> "模型服务达到每分钟请求数或 Token 用量上限。请稍后重试。";
            case "model-daily-limit" -> "模型服务达到每日调用或 Token 用量上限。请等待额度重置，或选择其他已启用的模型。";
            case "model-billing-quota" -> "模型服务账户的余额或可用额度不足。请检查服务商账户。";
            case "upstream-500", "upstream-502", "upstream-503" -> "模型服务暂时不可用。请稍后重试，或选择其他已启用的模型。";
            default -> "模型调用失败。请在用量明细查看原因后重试。";
        };
    }

    static final class OutputFailure extends RuntimeException {
        private final String detail;

        OutputFailure(String reason) { this(reason, null); }
        OutputFailure(String reason, String detail) { super(reason); this.detail = detail; }
        String detail() { return detail; }
    }
}
