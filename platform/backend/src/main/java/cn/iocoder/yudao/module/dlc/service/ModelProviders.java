package cn.iocoder.yudao.module.dlc.service;

import java.net.URI;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

public final class ModelProviders {
    private ModelProviders() {}

    public record Provider(String id, String label, String base, String example, String adapter,
                           String keyLabel, String help, List<String> kinds) {}

    private static final List<String> BOTH = List.of("chat", "embedding");
    private static final List<String> CHAT = List.of("chat");
    private static final List<Provider> PUBLIC = List.of(
            compatible("openai", "OpenAI", "https://api.openai.com/v1", "填写模型 ID", BOTH),
            compatible("deepseek", "DeepSeek", "https://api.deepseek.com", "填写 DeepSeek 模型 ID", CHAT),
            compatible("dashscope", "阿里云百炼（通义千问）", "https://dashscope.aliyuncs.com/compatible-mode/v1", "例如 qwen-plus", BOTH),
            compatible("ark", "火山方舟（豆包）", "https://ark.cn-beijing.volces.com/api/v3", "填写模型 ID 或推理接入点 ID", BOTH),
            compatible("tokenhub", "腾讯云 TokenHub", "https://tokenhub.tencentmaas.com/v1", "填写 TokenHub 模型 ID", BOTH),
            compatible("qianfan", "百度智能云千帆", "https://qianfan.baidubce.com/v2", "填写千帆模型 ID", BOTH),
            kimi("moonshot", "Kimi（月之暗面）", "cn", "使用 Kimi 中国开放平台签发的 API Key。"),
            kimi("moonshot-international", "Kimi（月之暗面）国际站", "ai", "使用 Kimi 国际站签发的 API Key。"),
            compatible("zhipu", "智谱 GLM", "https://open.bigmodel.cn/api/paas/v4", "填写 GLM 模型 ID", BOTH),
            compatible("minimax", "MiniMax", "https://api.minimaxi.com/v1", "填写 MiniMax 模型 ID", CHAT),
            compatible("siliconflow", "硅基流动", "https://api.siliconflow.cn/v1", "填写完整的组织名/模型名", BOTH),
            new Provider("anthropic", "Anthropic Claude", "https://api.anthropic.com", "填写 Claude 模型 ID",
                    "anthropic", "Anthropic API Key", "使用 Anthropic Messages API。", CHAT),
            compatible("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "填写 Gemini 模型 ID", BOTH),
            new Provider("azure", "Azure OpenAI", "", "填写 Azure 部署名称", "openai", "Azure API Key",
                    "填写资源的 OpenAI v1 地址，例如 https://资源名.openai.azure.com/openai/v1。部署时加入该资源的来源地址。", BOTH),
            new Provider("vertex", "Google Vertex AI（Express）", "https://aiplatform.googleapis.com/v1/publishers/google",
                    "填写 Gemini 模型 ID", "gemini", "Vertex Express API Key", "使用 Vertex AI Express 的 API Key。", BOTH),
            new Provider("bedrock", "Amazon Bedrock", "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
                    "填写区域端点支持的模型 ID", "openai", "Bedrock API Key",
                    "使用 Bedrock API Key 和 OpenAI 兼容端点。其他区域的来源地址由部署端配置。", CHAT),
            compatible("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "填写完整的组织名/模型名", BOTH),
            compatible("cloud-compatible", "其他 OpenAI 兼容服务", "", "填写服务商提供的模型 ID", BOTH));

    private static Provider compatible(String id, String label, String base, String example, List<String> kinds) {
        return new Provider(id, label, base, example, "openai", "API Key", "使用服务商的 OpenAI 兼容接口。", kinds);
    }

    private static Provider kimi(String id, String label, String region, String help) {
        return new Provider(id, label, "https://api.moonshot." + region + "/v1", "例如 kimi-k3.1-pro", "openai", "API Key", help, CHAT);
    }

    public static List<Provider> publicProviders() { return PUBLIC; }

    static Set<String> defaultOrigins() {
        return PUBLIC.stream().map(Provider::base).filter(base -> !base.isEmpty())
                .map(URI::create).map(uri -> "https://" + uri.getRawAuthority()).collect(Collectors.toUnmodifiableSet());
    }
}
