package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.module.system.service.permission.PermissionService;
import org.springframework.stereotype.Component;

@Component
public class DeliveryAccess {
    private final PermissionService permissions;

    DeliveryAccess(PermissionService permissions) { this.permissions = permissions; }

    void artifact(long user, String kind) {
        String permission = switch (kind) {
            case "requirement" -> "requirements";
            case "prototype" -> "prototypes";
            case "quote", "proposal", "operations" -> kind;
            default -> throw new ServiceException(400, "请选择有效的交付物类型。");
        };
        if (!permissions.hasAnyPermissions(user, "dlc:" + permission)) throw new ServiceException(403, "当前角色未获得此模块访问权限。");
    }
}
