package cn.iocoder.yudao.module.dlc.controller.admin;

import cn.iocoder.yudao.framework.common.pojo.CommonResult;
import cn.iocoder.yudao.framework.apilog.core.annotation.ApiAccessLog;
import cn.iocoder.yudao.framework.security.core.util.SecurityFrameworkUtils;
import cn.iocoder.yudao.framework.tenant.core.context.TenantContextHolder;
import cn.iocoder.yudao.module.dlc.service.WorkspaceService;
import cn.iocoder.yudao.module.dlc.service.ArtifactService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import static cn.iocoder.yudao.framework.common.pojo.CommonResult.success;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/dlc/projects/{projectId}")
@PreAuthorize("isAuthenticated()")
public class WorkspaceController {

    private final WorkspaceService service;
    private final ArtifactService artifacts;

    public WorkspaceController(WorkspaceService service, ArtifactService artifacts) {
        this.service = service;
        this.artifacts = artifacts;
    }

    @GetMapping("/workspace")
    public CommonResult<WorkspaceService.View> view(@PathVariable long projectId) {
        return success(service.view(tenant(), user(), projectId));
    }

    @PostMapping("/workspace")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<WorkspaceService.View> change(@PathVariable long projectId, @RequestBody WorkspaceService.Command command) {
        return success(service.change(tenant(), user(), projectId, command));
    }

    @PostMapping(value = "/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ApiAccessLog(requestEnable = false)
    public CommonResult<WorkspaceService.AttachmentInfo> upload(@PathVariable long projectId,
                                                               @RequestPart("file") MultipartFile file) throws IOException {
        return success(service.upload(tenant(), user(), projectId, file));
    }

    @GetMapping("/attachments/{id}")
    public ResponseEntity<byte[]> download(@PathVariable long projectId, @PathVariable UUID id) {
        var attachment = service.download(tenant(), user(), projectId, id);
        return attachment(attachment.name(), MediaType.APPLICATION_OCTET_STREAM, attachment.body());
    }

    @GetMapping("/artifact-versions")
    public CommonResult<List<ArtifactService.Revision>> revisions(@PathVariable long projectId, @RequestParam String kind,
                                                                   @RequestParam(required = false) String artifact) {
        return success(artifacts.list(tenant(), user(), projectId, kind, artifact));
    }

    @GetMapping("/approved-prototypes")
    public CommonResult<List<ArtifactService.PrototypeChoice>> approvedPrototypes(@PathVariable long projectId) {
        return success(artifacts.approvedPrototypes(tenant(), user(), projectId));
    }

    @PostMapping("/artifact-versions")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<ArtifactService.Revision> start(@PathVariable long projectId, @RequestBody ArtifactService.Start command) {
        return success(artifacts.start(tenant(), user(), projectId, command));
    }

    @PostMapping("/artifact-versions/prototype-pair")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<List<ArtifactService.Revision>> startPair(@PathVariable long projectId, @RequestBody List<ArtifactService.Start> commands) {
        return success(artifacts.startPair(tenant(), user(), projectId, commands));
    }

    @PostMapping("/artifact-versions/delivery")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<List<ArtifactService.Revision>> startDelivery(@PathVariable long projectId, @RequestBody List<ArtifactService.Start> commands) {
        return success(artifacts.startDelivery(tenant(), user(), projectId, commands));
    }

    @PostMapping("/artifact-versions/{id}/retry")
    public CommonResult<ArtifactService.Revision> retry(@PathVariable long projectId, @PathVariable UUID id,
                                                       @RequestParam(defaultValue = "false") boolean allowCloud,
                                                       @RequestParam(required = false) UUID model) {
        return success(artifacts.retry(tenant(), user(), projectId, id, allowCloud, model));
    }

    @PostMapping("/artifact-versions/{id}/publish")
    public CommonResult<Integer> publish(@PathVariable long projectId, @PathVariable UUID id) {
        return success(artifacts.publish(tenant(), user(), projectId, id));
    }

    @GetMapping("/artifact-versions/{id}/content")
    public CommonResult<JsonNode> content(@PathVariable long projectId, @PathVariable UUID id) {
        return success(artifacts.preview(tenant(), user(), projectId, id));
    }

    @GetMapping("/artifact-versions/{id}/file")
    public ResponseEntity<byte[]> file(@PathVariable long projectId, @PathVariable UUID id) {
        var file = artifacts.download(tenant(), user(), projectId, id);
        var type = switch (file.format()) {
            case "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            case "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            default -> "text/html;charset=utf-8";
        };
        return attachment(file.name(), MediaType.parseMediaType(type), file.body());
    }

    @GetMapping("/artifact-versions/{id}/office")
    public CommonResult<ArtifactService.OfficeDraft> office(@PathVariable long projectId, @PathVariable UUID id) {
        return success(artifacts.officeDraft(tenant(), user(), projectId, id));
    }

    @PostMapping("/artifact-versions/{id}/office-confirm")
    @ApiAccessLog(requestEnable = false)
    public CommonResult<Boolean> officeConfirm(@PathVariable long projectId, @PathVariable UUID id,
                                               @RequestBody(required = false) JsonNode content) throws IOException {
        artifacts.confirmOffice(tenant(), user(), projectId, id, content);
        return success(true);
    }

    @GetMapping("/legacy-prototypes/{id}/file")
    public ResponseEntity<byte[]> legacyPrototype(@PathVariable long projectId, @PathVariable String id) {
        var file = artifacts.legacyPrototype(tenant(), user(), projectId, id);
        return attachment(file.name(), new MediaType("text", "html", StandardCharsets.UTF_8), file.body());
    }

    private static ResponseEntity<byte[]> attachment(String name, MediaType media, byte[] body) {
        return ResponseEntity.ok().contentType(media)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(name, StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(body);
    }

    private long tenant() { return TenantContextHolder.getRequiredTenantId(); }
    private long user() { return SecurityFrameworkUtils.getLoginUserId(); }
}
