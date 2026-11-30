package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.KnowledgeChat;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/ai/knowledge/chats")
@PreAuthorize("isAuthenticated()")
public class KnowledgeChatController {
    private final KnowledgeChat chats;

    public KnowledgeChatController(KnowledgeChat chats) { this.chats = chats; }

    @GetMapping
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<KnowledgeChat.History> list(@RequestParam(defaultValue = "0") int offset) {
        return success(chats.list(tenant(), actor(), offset));
    }

    @PostMapping
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<KnowledgeChat.Summary> create(@RequestBody Draft draft) {
        return success(chats.create(tenant(), actor(), draft.id()));
    }

    @GetMapping("/{id}")
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<KnowledgeChat.Details> get(@PathVariable UUID id) {
        return success(chats.get(tenant(), actor(), id));
    }

    @PutMapping("/{id}")
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<KnowledgeChat.Summary> rename(@PathVariable UUID id, @RequestBody Rename rename) {
        return success(chats.rename(tenant(), actor(), id, rename.title()));
    }

    @DeleteMapping("/{id}")
    public CommonResult<Boolean> delete(@PathVariable UUID id) {
        chats.delete(tenant(), actor(), id);
        return success(true);
    }

    @PostMapping("/{id}/turns")
    @ApiAccessLog(requestEnable = false, responseEnable = false)
    public CommonResult<KnowledgeChat.Sent> send(@PathVariable UUID id, @RequestBody KnowledgeChat.Send send) {
        return success(chats.send(tenant(), actor(), id, send));
    }

    private static long tenant() { return TenantContextHolder.getRequiredTenantId(); }
    private static long actor() { return SecurityFrameworkUtils.getLoginUserId(); }
    public record Draft(UUID id) {}
    public record Rename(String title) {}
}
