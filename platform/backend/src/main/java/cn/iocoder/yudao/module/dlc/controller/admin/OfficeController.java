package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.OfficeLibrary;
import cn.iocoder.yudao.module.dlc.service.OfficeOutput;
import cn.iocoder.yudao.module.dlc.service.AiGeneration;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;

@RestController
@RequestMapping("/dlc/office")
public class OfficeController {
    private static final String ADMIN = "@ss.hasAnyRoles('tenant_admin', 'super_admin')";
    private final OfficeLibrary library;
    private final AiGeneration generation;

    public OfficeController(OfficeLibrary library, AiGeneration generation) {
        this.library = library;
        this.generation = generation;
    }

    @GetMapping
    @PreAuthorize("isAuthenticated()")
    public CommonResult<Options> options() {
        return success(new Options(library.layouts(tenant()), library.prices(tenant()), library.uploadLimits()));
    }

    @PostMapping(value = "/layouts", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize(ADMIN)
    @ApiAccessLog(requestEnable = false)
    public CommonResult<OfficeLibrary.Layout> layout(@RequestParam(required = false) UUID id, @RequestParam String purpose,
            @RequestParam String format, @RequestParam String name, @RequestParam(required = false) String mapping,
            @RequestPart MultipartFile file) {
        return success(library.saveLayout(tenant(), id, purpose, format, name, mapping, file));
    }

    @PostMapping("/prices")
    @PreAuthorize(ADMIN)
    public CommonResult<Boolean> savePrice(@RequestBody OfficeLibrary.Price price) {
        library.savePrice(tenant(), price);
        return success(true);
    }

    @PostMapping("/projects/{project}/quote-suggestions")
    @PreAuthorize("isAuthenticated()")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<List<OfficeOutput.Quantity>> quoteSuggestions(@PathVariable long project, @RequestBody AiGeneration.Request request) {
        return success(generation.recommendQuote(tenant(), SecurityFrameworkUtils.getLoginUserId(), project, request, library.prices(tenant())));
    }

    @PostMapping("/projects/{project}/quote-estimate")
    @PreAuthorize("isAuthenticated()")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<List<OfficeOutput.Effort>> estimate(@PathVariable long project, @RequestBody QuoteEstimate request) {
        return success(generation.estimateQuote(tenant(), SecurityFrameworkUtils.getLoginUserId(), project, request.generation(), request.roles()));
    }

    private static long tenant() { return TenantContextHolder.getRequiredTenantId(); }
    public record QuoteEstimate(AiGeneration.Request generation, List<OfficeOutput.Role> roles) {}
    public record Options(List<OfficeLibrary.Layout> layouts, List<OfficeLibrary.Price> prices, Map<String, Integer> uploadLimits) {}
}
