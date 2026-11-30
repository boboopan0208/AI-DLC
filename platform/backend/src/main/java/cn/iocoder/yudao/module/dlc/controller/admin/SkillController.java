package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.SkillHub;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/ai/admin/skills")
@PreAuthorize("@ss.hasAnyRoles('tenant_admin', 'super_admin')")
public class SkillController {
    private final SkillHub skills;

    public SkillController(SkillHub skills) { this.skills = skills; }

    @GetMapping
    public CommonResult<List<SkillHub.Version>> list() { return success(skills.list(tenant())); }

    @PostMapping
    @ApiAccessLog(requestEnable = false)
    public CommonResult<SkillHub.Version> publish(@RequestBody SkillHub.Edit edit) {
        return success(skills.publish(tenant(), SecurityFrameworkUtils.getLoginUserId(), edit));
    }

    @PostMapping("/{id}/status")
    public CommonResult<Boolean> status(@PathVariable UUID id, @RequestBody Status status) {
        skills.toggle(tenant(), id, status.version(), status.enabled());
        return success(true);
    }

    private long tenant() { return TenantContextHolder.getRequiredTenantId(); }
    public record Status(int version, boolean enabled) {}
}
