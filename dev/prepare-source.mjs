import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const upstream = path.join(root, ".dlc-local", "upstream");
const sources = {
  backend: {
    url: "https://github.com/YunaiV/ruoyi-vue-pro.git",
    tag: "v2026.10(jdk25)",
    commit: "67be917c2f4ffbcebc0ceb3bffa336accc65cba1",
  },
  frontend: {
    url: "https://github.com/yudaocode/yudao-ui-admin-vue3.git",
    tag: "v2026.10",
    commit: "283486dbcb8b05519c1c9ce50d9a797b86ff3e2c",
  },
};

function replaceOnce(text, before, after) {
  if (text.indexOf(before) === -1 || text.indexOf(before) !== text.lastIndexOf(before)) {
    throw new Error(`Upstream integration point changed: ${before}`);
  }
  return text.replace(before, () => after);
}

function copyModule(source, target) {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const input = path.join(source, entry.name);
    const output = path.join(target, entry.name);
    if (entry.isDirectory()) copyModule(input, output);
    else if (entry.isFile()) writeFileSync(output, readFileSync(input));
  }
}

function prepare(name) {
  const source = sources[name];
  const checkout = path.join(upstream, name);
  if (!existsSync(path.join(checkout, ".git"))) {
    execFileSync("git", [
      "-c", "core.longpaths=true", "-c", "advice.detachedHead=false", "clone", "--depth", "1",
      "--single-branch", "--branch", source.tag, source.url, checkout,
    ], { stdio: "inherit" });
  }
  const show = (...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" });
  if (show("rev-parse", "HEAD").trim() !== source.commit) {
    throw new Error(`${name} must be checked out at ${source.commit}`);
  }

  if (name === "backend") {
    const rootModules = replaceOnce(show("show", "HEAD:pom.xml"),
      "        <module>yudao-server</module>", "        <module>yudao-module-dlc</module>\n        <module>yudao-server</module>");
    const serverPom = replaceOnce(show("show", "HEAD:yudao-server/pom.xml"), "    <dependencies>", `    <dependencies>
        <dependency>
            <groupId>cn.iocoder.boot</groupId>
            <artifactId>yudao-module-dlc</artifactId>
            <version>\${revision}</version>
        </dependency>
        <dependency>
            <groupId>org.postgresql</groupId>
            <artifactId>postgresql</artifactId>
            <scope>runtime</scope>
        </dependency>`);
    copyModule(path.join(root, "platform", "backend"), path.join(checkout, "yudao-module-dlc"));
    writeFileSync(path.join(checkout, "pom.xml"), rootModules);
    writeFileSync(path.join(checkout, "yudao-server", "pom.xml"), serverPom);
  } else {
    const target = path.join(checkout, "src", "views", "dlc");
    const replacedPolishComponent = path.join(target, "ProposalPolish.vue");
    if (existsSync(replacedPolishComponent)) unlinkSync(replacedPolishComponent);
    copyModule(path.join(root, "platform", "frontend"), target);
    const docx = readFileSync(path.join(root, "demo", "export.js"), "utf8");
    writeFileSync(path.join(target, "docx.js"), docx + "\nexport const download = globalThis.DlcExport.download;\n");
    const staticRouter = "src/router/modules/remaining.ts";
    const routes = replaceOnce(show("show", `HEAD:${staticRouter}`),
      "const remainingRouter: AppRouteRecordRaw[] = [", `const remainingRouter: AppRouteRecordRaw[] = [
  { path: '/dlc/knowledge', name: 'DlcLegacyKnowledge', redirect: to => ({ path: '/dlc-knowledge/library', query: to.query }), meta: { hidden: true } },`);
    writeFileSync(path.join(checkout, staticRouter), replaceOnce(routes, "component: () => import('@/views/Home/Index.vue')",
      "component: () => import('@/views/dlc/Dashboard.vue')"));
    const overlay = (file, edits) => {
      const original = show("show", `HEAD:${file}`);
      writeFileSync(path.join(checkout, file), edits.reduce((content, [before, after]) => replaceOnce(content, before, after), original));
    };
    overlay("src/store/modules/permission.ts", [
      ["import { defineStore } from 'pinia'", `import { defineStore } from 'pinia'
import { adminRoles, brand, orderNavigation } from '@/views/dlc/brand'
import { useUserStore } from './user'`],
      ["      return this.routers", `      const roles = useUserStore().getRoles || []
      const visible = this.routers.filter(route => route.name !== 'DlcAdminRoot' || roles.some(role => adminRoles.includes(role)))
      return orderNavigation(visible, brand.value)`],
      ["        const routerMap: AppRouteRecordRaw[] = generateRoute(res)", `        const routerMap: AppRouteRecordRaw[] = generateRoute(res)
          .filter(route => !['DlcWorkspace','DlcKnowledgeRoot','DlcSalesRoot','DlcOperationsRoot','DlcAdminRoot'].includes(String(route.name)) || route.children?.length)
          .filter(route => route.name !== 'DlcAdminRoot' || useUserStore().getRoles.some(role => adminRoles.includes(role)))`]
    ]);
    overlay("src/utils/routerHelper.ts", [
      ['  if (children[0].children) return getRedirect(path, children[0].children)', '  if (children[0].children?.length) return getRedirect(path, children[0].children)\n  return path']
    ]);
    overlay("src/App.vue", [
      ["import { isDark } from '@/utils/is'", `import { isDark } from '@/utils/is'
import { brand, loadBrand } from '@/views/dlc/brand'
import { getAccessToken, getTenantId, getVisitTenantId } from '@/utils/auth'
import { useUserStore } from '@/store/modules/user'`],
      ["const { wsCache } = useCache()", `const { wsCache } = useCache()
const dlcRoute = useRoute()
const dlcUser = useUserStore()
const KnowledgeAssistant = defineAsyncComponent(() => import('@/views/dlc/KnowledgeAssistant.vue'))
const dlcAssistantKey = ref('')
watch([() => dlcRoute.fullPath, () => dlcUser.getUser.id], () => {
  dlcAssistantKey.value = dlcRoute.path !== '/login' && getAccessToken() && dlcUser.getUser.id
    && (dlcUser.getPermissions.has('dlc:knowledge') || dlcUser.getPermissions.has('*:*:*') || dlcUser.getRoles.includes('super_admin'))
    ? [getVisitTenantId() || getTenantId(), dlcUser.getUser.id].join(':') : ''
}, { immediate: true })
watch(() => dlcRoute.path === '/login', login => {
  void loadBrand(login ? import.meta.env.VITE_APP_DEFAULT_LOGIN_TENANT : undefined, login ? undefined : getTenantId()).catch(() => undefined)
}, { immediate: true })
watch(brand, value => {
  appStore.setTitle(value.name)
  document.documentElement.style.setProperty('--app-content-bg-color', value.background)
  if (dlcRoute.meta.title) document.title = value.name + ' - ' + String(dlcRoute.meta.title)
}, { immediate: true })`],
      ['    <routerSearch />', '    <routerSearch />\n    <KnowledgeAssistant v-if="dlcAssistantKey" :key="dlcAssistantKey" />']
    ]);
    const logoImport = "import dlcDefaultLogo from '@/assets/imgs/logo.png'\nimport { brand as dlcBrand } from '@/views/dlc/brand'\n";
    overlay("src/layout/components/Logo/src/Logo.vue", [
      ['<script lang="ts" setup>', '<script lang="ts" setup>\n' + logoImport],
      ['src="@/assets/imgs/logo.png"', ':src="dlcBrand.logo || dlcDefaultLogo" alt=""']
    ]);
    overlay("src/views/Login/Login.vue", [
      ['const appStore = useAppStore()', logoImport + 'const appStore = useAppStore()'],
      ['const prefixCls = getPrefixCls(\'login\')', `const prefixCls = getPrefixCls('login')\nconst dlcLogo = computed(() => dlcBrand.value.logo || dlcDefaultLogo)`]
    ]);
    const login = path.join(checkout, 'src/views/Login/Login.vue');
    const loginPage = readFileSync(login, 'utf8');
    const logoAnchor = 'src="@/assets/imgs/logo.png"';
    if (loginPage.split(logoAnchor).length !== 3) throw new Error('Upstream login logo anchors changed.');
    writeFileSync(login, loginPage.replaceAll(logoAnchor, ':src="dlcLogo"'));
    overlay("src/views/Login/components/LoginForm.vue", [
      ['const socialList = [', `watch(() => loginData.loginForm.tenantName, name => {
  void loadDlcBrand(name).catch(() => undefined)
})

const socialList = [`],
      ['const LoginRules = {', `import { loadBrand as loadDlcBrand } from '@/views/dlc/brand'
import { parseRouteLocation } from '@/utils/routeParams'

const LoginRules = {`],
      ['await push({ path: redirect.value || permissionStore.addRouters[0].path })', `await push(parseRouteLocation(redirect.value || '/'))`],
      ['const permissionStore = usePermissionStore()', ''],
      ["import { usePermissionStore } from '@/store/modules/permission'", '']
    ]);
    overlay("src/views/pms/kb/document/KnowledgeLibrarySidebar.vue", [
      ['<script lang="ts" setup>', '<script lang="ts" setup>\nimport type { ElTree } from \'element-plus\'']
    ]);
    overlay("build/vite/index.ts", [
      ["          '@/utils/dict': ['DICT_TYPE']", "          '@/utils/dict': ['DICT_TYPE'],\n          'element-plus': ['ElMessage', 'ElMessageBox']"]
    ]);
    const archive = "../../downloads/iconify-json-2.2.470.tgz";
    if (existsSync(path.resolve(checkout, archive))) {
      const lock = show("show", "HEAD:pnpm-lock.yaml");
      const integrity = "sha512-8VgSitlCUvHL1vrFvwvM3L1sHakYHFM8txGDmnTQXQ3rYtkpvdyY3L/5ew/LWPOa2/a4Fvh3O43jhi5qajySrw==";
      const original = `  '@iconify/json@2.2.470':\n    resolution: {integrity: ${integrity}}`;
      const resolved = `  '@iconify/json@2.2.470':\n    resolution: {integrity: ${integrity}, tarball: 'file:${archive}'}`;
      writeFileSync(path.join(checkout, "pnpm-lock.yaml"), replaceOnce(lock, original, resolved));
    }
    writeFileSync(path.join(checkout, ".env.dlc-local"), `VITE_APP_TITLE=AI DLC
VITE_BASE_URL=http://127.0.0.1:48080
VITE_API_URL=/admin-api
VITE_BASE_PATH=/
VITE_PORT=3210
VITE_OPEN=false
VITE_APP_CAPTCHA_ENABLE=false
VITE_APP_API_ENCRYPT_ENABLE=false
VITE_APP_DOCALERT_ENABLE=false
VITE_APP_BAIDU_CODE=
VITE_APP_DEFAULT_LOGIN_TENANT=AI DLC
VITE_APP_DEFAULT_LOGIN_USERNAME=admin
VITE_APP_DEFAULT_LOGIN_PASSWORD=
`);
    writeFileSync(path.join(checkout, ".env.dlc-server"), `VITE_APP_TITLE=AI DLC
VITE_BASE_URL=
VITE_API_URL=/admin-api
VITE_BASE_PATH=/
VITE_OUT_DIR=dist
VITE_SOURCEMAP=false
VITE_DROP_CONSOLE=true
VITE_DROP_DEBUGGER=true
VITE_APP_CAPTCHA_ENABLE=false
VITE_APP_API_ENCRYPT_ENABLE=false
VITE_APP_DOCALERT_ENABLE=false
VITE_APP_DEFAULT_LOGIN_TENANT=AI DLC
VITE_APP_DEFAULT_LOGIN_USERNAME=
VITE_APP_DEFAULT_LOGIN_PASSWORD=
`);
  }
}

const names = process.argv.slice(2);
if (names.some(name => !Object.hasOwn(sources, name))) throw new Error("Select backend or frontend");
mkdirSync(upstream, { recursive: true });
for (const name of names.length ? names : Object.keys(sources)) prepare(name);
