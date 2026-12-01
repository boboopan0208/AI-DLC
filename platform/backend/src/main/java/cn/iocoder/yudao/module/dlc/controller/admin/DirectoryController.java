package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.DirectorySync;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/directory")
@PreAuthorize("@ss.hasPermission('dlc:directory')")
public class DirectoryController {
    private final DirectorySync directory;

    public DirectoryController(DirectorySync directory) { this.directory = directory; }

    @GetMapping
    public CommonResult<List<DirectorySync.Source>> list() { return success(directory.sources(tenant())); }

    @PostMapping
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<DirectorySync.Source> save(@RequestBody DirectorySync.Save input) { return success(directory.save(tenant(), input)); }

    @PostMapping("/test")
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<DirectorySync.Probe> test(@RequestBody DirectorySync.Save input) { return success(directory.test(tenant(), input)); }

    @PostMapping("/{id}/sync")
    public CommonResult<DirectorySync.Summary> synchronize(@PathVariable UUID id) {
        return success(directory.synchronize(tenant(), id, SecurityFrameworkUtils.getLoginUserId()));
    }

    @GetMapping("/{id}/history")
    public CommonResult<List<DirectorySync.Run>> history(@PathVariable UUID id) { return success(directory.history(tenant(), id)); }

    private static long tenant() { return TenantContextHolder.getRequiredTenantId(); }
}
