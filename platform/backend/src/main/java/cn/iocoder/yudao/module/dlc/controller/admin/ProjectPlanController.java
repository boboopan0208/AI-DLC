package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.PlanWorkbook;
import cn.iocoder.yudao.module.dlc.service.PlanDraftService;
import cn.iocoder.yudao.module.dlc.service.ProjectPlanService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/projects/{project}/plan")
@PreAuthorize("isAuthenticated()")
public class ProjectPlanController {
    private final ProjectPlanService plans;
    private final PlanDraftService drafts;

    public ProjectPlanController(ProjectPlanService plans, PlanDraftService drafts) {
        this.plans = plans;
        this.drafts = drafts;
    }

    @GetMapping
    public CommonResult<ProjectPlanService.State> get(@PathVariable long project, @RequestParam(required = false) Integer version) {
        return success(plans.get(tenant(), actor(), project, version));
    }

    @PostMapping("/versions")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<ProjectPlanService.State> save(@PathVariable long project, @RequestBody ProjectPlanService.Save request) {
        return success(plans.save(tenant(), actor(), project, request));
    }

    @PostMapping("/guide")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<PlanDraftService.Guide> guide(@PathVariable long project, @RequestBody PlanDraftService.Generate request) {
        return success(drafts.guide(tenant(), actor(), project, request));
    }

    @PostMapping("/generate")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<ProjectPlanService.State> generate(@PathVariable long project, @RequestBody PlanDraftService.Generate request) {
        return success(drafts.generate(tenant(), actor(), project, request));
    }

    @PostMapping("/versions/{version}/publish")
    public CommonResult<ProjectPlanService.State> publish(@PathVariable long project, @PathVariable int version,
                                                          @RequestBody ProjectPlanService.Publish request) {
        return success(plans.publish(tenant(), actor(), project, version, request));
    }

    @GetMapping("/versions/{version}/export")
    public ResponseEntity<byte[]> export(@PathVariable long project, @PathVariable int version) throws IOException {
        byte[] workbook = PlanWorkbook.write(plans.export(tenant(), actor(), project, version));
        return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename("项目计划-v" + version + ".xlsx", StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store").header("X-Content-Type-Options", "nosniff").body(workbook);
    }

    @GetMapping("/versions/{version}/tasks/{task}/timeline")
    @ApiAccessLog(responseEnable = false)
    public CommonResult<ProjectPlanService.Timeline> timeline(@PathVariable long project, @PathVariable int version, @PathVariable UUID task) {
        return success(plans.timeline(tenant(), actor(), project, version, task));
    }

    @PostMapping("/tasks/{task}/status")
    public CommonResult<ProjectPlanService.State> status(@PathVariable long project, @PathVariable UUID task,
                                                         @RequestBody ProjectPlanService.Status request) {
        return success(plans.status(tenant(), actor(), project, task, request));
    }

    @PostMapping("/tasks/{task}/hours")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<ProjectPlanService.State> hours(@PathVariable long project, @PathVariable UUID task,
                                                        @RequestBody ProjectPlanService.LogHours request) {
        return success(plans.logHours(tenant(), actor(), project, task, request));
    }

    private static long tenant() { return TenantContextHolder.getRequiredTenantId(); }
    private static long actor() { return SecurityFrameworkUtils.getLoginUserId(); }
}
