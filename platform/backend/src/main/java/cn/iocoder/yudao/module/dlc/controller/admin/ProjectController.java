package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.security.core.service.SecurityFrameworkService;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.ProjectRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/projects")
@PreAuthorize("isAuthenticated()")
public class ProjectController {

    private final ProjectRepository projects;
    private final SecurityFrameworkService security;

    public ProjectController(ProjectRepository projects, SecurityFrameworkService security) {
        this.projects = projects;
        this.security = security;
    }

    @GetMapping
    public CommonResult<List<ProjectRepository.Project>> list() {
        return success(projects.list(
                TenantContextHolder.getRequiredTenantId(), SecurityFrameworkUtils.getLoginUserId()));
    }

    @GetMapping("/dashboard")
    public CommonResult<ProjectRepository.Dashboard> dashboard() {
        boolean enterprise = security.hasAnyRoles("tenant_admin", "super_admin");
        return success(projects.dashboard(TenantContextHolder.getRequiredTenantId(), SecurityFrameworkUtils.getLoginUserId(), enterprise));
    }

    @PostMapping
    public CommonResult<ProjectRepository.Project> create(@Valid @RequestBody CreateProject request) {
        String description = request.description() == null ? "" : request.description().strip();
        return success(projects.create(
                TenantContextHolder.getRequiredTenantId(), SecurityFrameworkUtils.getLoginUserId(),
                request.name().strip(), description));
    }

    public record CreateProject(
            @NotBlank @Size(max = 120) String name,
            @Size(max = 1000) String description) {
    }
}
