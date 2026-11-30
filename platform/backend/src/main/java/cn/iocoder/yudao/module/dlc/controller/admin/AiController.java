package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.aop.TenantIgnore;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.AiGeneration;
import cn.iocoder.yudao.module.dlc.service.AiSettings;
import cn.iocoder.yudao.module.dlc.service.AiUsage;
import cn.iocoder.yudao.module.dlc.service.KnowledgeService;
import cn.iocoder.yudao.module.dlc.service.ModelProviders;
import cn.iocoder.yudao.module.dlc.service.WorkspaceService;
import jakarta.annotation.security.PermitAll;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/ai")
public class AiController {
    private static final String ADMIN = "@ss.hasAnyRoles('tenant_admin', 'super_admin')";
    private final AiSettings settings;
    private final AiGeneration generation;
    private final KnowledgeService knowledge;
    private final WorkspaceService workspaces;
    private final AiUsage usage;

    public AiController(AiSettings settings, AiGeneration generation, KnowledgeService knowledge, WorkspaceService workspaces, AiUsage usage) {
        this.settings = settings;
        this.generation = generation;
        this.knowledge = knowledge;
        this.workspaces = workspaces;
        this.usage = usage;
    }

    @GetMapping("/admin")
    @PreAuthorize(ADMIN)
    public CommonResult<AiSettings.State> administration() { return success(settings.get(tenant()).forAdministration()); }

    @GetMapping("/admin/providers")
    @PreAuthorize(ADMIN)
    public CommonResult<List<ModelProviders.Provider>> providers() { return success(ModelProviders.publicProviders()); }

    @PostMapping("/admin")
    @PreAuthorize(ADMIN)
    @ApiAccessLog(requestEnable = false)
    public CommonResult<AiSettings.State> configure(@RequestBody AiSettings.Edit edit,
                                                  @RequestHeader(value = "X-Dlc-Provider-Key", required = false) String key) {
        return success(settings.save(tenant(), actor(), edit, key).forAdministration());
    }

    @GetMapping("/admin/history")
    @PreAuthorize(ADMIN)
    public CommonResult<List<AiSettings.History>> history() { return success(settings.history(tenant())); }

    @PostMapping("/admin/test")
    @PreAuthorize(ADMIN)
    @ApiAccessLog(requestEnable = false)
    public CommonResult<AiGeneration.Result> test(@RequestBody AiGeneration.Test test) {
        return success(generation.test(tenant(), actor(), test));
    }

    @PostMapping("/admin/models/{model}/probe")
    @PreAuthorize(ADMIN)
    public CommonResult<AiGeneration.Probe> probe(@PathVariable UUID model) {
        return success(generation.probe(tenant(), actor(), model));
    }

    @PostMapping("/admin/preview")
    @PreAuthorize(ADMIN)
    public CommonResult<AiSettings.Selection> preview(@RequestBody Preview value) {
        return success(AiSettings.select(settings.get(tenant()).configuration(), value.purpose(), value.project(), value.cloud(),
                Math.clamp(value.inputLength(), 0, 2000000), value.model()));
    }

    @GetMapping("/brand")
    @PermitAll
    @TenantIgnore
    public CommonResult<AiSettings.Brand> brand(@RequestParam(required = false) String tenantName) {
        return success(settings.publicBrand(TenantContextHolder.getTenantId(), tenantName));
    }

    @GetMapping("/usage")
    @PreAuthorize(ADMIN)
    public CommonResult<AiUsage.Report> report(@RequestParam(defaultValue = "30") int days, @RequestParam(required = false) Long project) {
        return success(usage.report(tenant(), project, days, settings.get(tenant()).configuration().policy()));
    }

    @GetMapping("/projects/{project}/usage")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<AiUsage.Report> projectReport(@PathVariable long project, @RequestParam(defaultValue = "30") int days) {
        if (!"owner".equals(workspaces.view(tenant(), actor(), project).access())) {
            throw new ServiceException(403, "只有项目负责人可以查看项目用量。");
        }
        return success(usage.report(tenant(), project, days, settings.get(tenant()).configuration().policy()));
    }

    @GetMapping("/projects/{project}/artifact")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<AiUsage.Artifact> artifact(@PathVariable long project, @RequestParam String kind, @RequestParam String id,
                                                  @RequestParam(required = false) UUID versionId) {
        workspaces.view(tenant(), actor(), project);
        return success(usage.artifact(tenant(), project, kind, id, versionId));
    }

    @GetMapping("/projects/{project}/options")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<AiGeneration.Options> options(@PathVariable long project, @RequestParam String purpose) {
        return success(generation.options(tenant(), actor(), project, purpose));
    }

    @PostMapping("/projects/{project}/generate")
    @PreAuthorize("isAuthenticated()")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<AiGeneration.Result> generate(@PathVariable long project, @RequestBody AiGeneration.Request request) {
        return success(generation.generate(tenant(), actor(), project, request));
    }

    @PostMapping("/projects/{project}/polish")
    @PreAuthorize("isAuthenticated()")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<AiGeneration.Polished> polish(@PathVariable long project, @RequestBody AiGeneration.Polish request) {
        return success(generation.polish(tenant(), actor(), project, request));
    }

    @GetMapping("/projects/{project}/knowledge")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<List<KnowledgeService.Document>> documents(@PathVariable long project) {
        return success(knowledge.list(tenant(), actor(), project));
    }

    @PostMapping("/projects/{project}/knowledge")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<KnowledgeService.Document> importDocument(@PathVariable long project, @RequestBody KnowledgeService.Import request) {
        return success(knowledge.add(tenant(), actor(), project, request));
    }

    @PostMapping("/projects/{project}/knowledge/{document}/index")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<Boolean> index(@PathVariable long project, @PathVariable UUID document, @RequestBody(required = false) AiGeneration.Index request) {
        generation.index(tenant(), actor(), project, document, request);
        return success(true);
    }

    @GetMapping("/projects/{project}/knowledge/{document}/grants")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<List<Long>> grants(@PathVariable long project, @PathVariable UUID document) {
        return success(knowledge.grants(tenant(), actor(), project, document));
    }

    @PostMapping("/projects/{project}/knowledge/{document}/grants")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<List<Long>> grant(@PathVariable long project, @PathVariable UUID document, @RequestBody Grant request) {
        return success(knowledge.grant(tenant(), actor(), project, document, request.targetProject(), request.enabled()));
    }

    @GetMapping("/knowledge/options")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<KnowledgeOptions> knowledgeOptions() {
        return success(new KnowledgeOptions(generation.knowledgeModels(tenant()), knowledge.remoteAvailable()));
    }

    @PostMapping("/knowledge/answer")
    @PreAuthorize("isAuthenticated()")
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<AiGeneration.Answer> answer(@RequestBody AiGeneration.Question question) {
        return success(generation.answer(tenant(), actor(), question));
    }

    @GetMapping("/knowledge/enterprise")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<List<KnowledgeService.Document>> enterpriseDocuments() {
        return success(knowledge.enterpriseDocuments(tenant()));
    }

    @PostMapping("/projects/{project}/knowledge/{document}/enterprise")
    @PreAuthorize(ADMIN)
    public CommonResult<Boolean> shareEnterprise(@PathVariable long project, @PathVariable UUID document, @RequestBody Enterprise request) {
        knowledge.shareEnterprise(tenant(), actor(), project, document, request.shared());
        return success(true);
    }

    @PostMapping("/projects/{project}/knowledge/{document}/weknora")
    @PreAuthorize("isAuthenticated()")
    public CommonResult<Boolean> syncKnowledge(@PathVariable long project, @PathVariable UUID document) {
        knowledge.sync(tenant(), actor(), project, document);
        return success(true);
    }

    public record KnowledgeOptions(List<AiGeneration.ModelChoice> models, boolean remote) {}
    public record Enterprise(boolean shared) {}
    private long tenant() { return TenantContextHolder.getRequiredTenantId(); }
    private long actor() { return SecurityFrameworkUtils.getLoginUserId(); }
    public record Preview(String purpose, long project, boolean cloud, int inputLength, UUID model) {}
    public record Grant(long targetProject, boolean enabled) {}
}
