# uni-pack

本地 uni-app / uni-app x 打包工具，当前版本 **0.3.0**，支持 `dev`、`prod`。业务项目安装预编译 Release 包即可使用，无需克隆工具源码、安装 TypeScript 或注册全局命令。SDK 仍需在本机准备，打包配置仍属于业务项目。

[完整配置与适配规则](GUIDE.md) · [验证记录与验收范围](VERIFICATION.md)

## 1. 三层边界

```text
业务项目/node_modules/@local/uni-pack/  项目安装的工具及模板，不提交 node_modules
本机共享 SDK/Gradle/JDK 目录           通过终端环境变量定位，不随 npm 包分发
业务项目/packaging/                   公共配置及本机签名材料
```

不同项目由各自的依赖和锁文件固定工具版本，共享机器 SDK。工具不回写业务源码和 manifest，构建修改只发生在暂存工程中。

## 2. 在业务项目中安装

### 2.1 运行环境

使用 macOS、Node.js **>= 20.19.0** 和 npm。只有显式运行 SDK 安装辅助命令才需要 Python 3；使用已配置的 SDK 打包不要求 Python 或工具开发依赖。

```sh
node --version
npm --version
cd "/你的业务项目"
```

已有 package.json 时直接安装；没有该文件时，先在业务项目执行一次 npm init -y，不要覆盖已有配置。

### 2.2 安装固定版本的 Release

**下面链接需在仓库公开、对应 Release 从草稿正式发布后才生效。** GitHub 的 Source code ZIP 是源码，不是预编译安装包；请选择 Release 的 tgz 资产。

```sh
npm install -D "https://github.com/troyzqmingming/uni-pack/releases/download/v0.3.0/local-uni-pack-0.3.0.tgz"
npm exec --no -- uni-pack --version
```

-D 安装到当前项目的 devDependencies，不是全局安装；-g 才是全局安装。npm exec 调用项目内的 CLI，--no 表示缺少工具时不自动临时安装，-- 后面的参数交给 uni-pack。

安装只更新 npm 依赖，不创建或改写 packaging，不下载 SDK，也不编译工具源码。Node 运行依赖仍需从当前 npm 源获取，因此不是完全离线的独立程序。不要用源码 Git URL 替代 Release tgz。

提交业务项目更新后的 package.json 和 package-lock.json。新电脑拿到业务项目后：

```sh
npm ci --include=dev
npm exec --no -- uni-pack --version
```

这会恢复项目锁定版本，无需克隆 uni-pack 或全局安装。CI 打包也需包含开发依赖，--omit=dev 不会安装该工具。

升级时安装新版本的固定 URL，并提交锁文件；不要使用 latest 下载地址。全局安装仅为可选兼容方式。

## 3. 准备机器上的 SDK 和构建工具

**CLI 安装成功不代表 SDK 已安装。** 根据业务项目要构建的平台准备工具；只打 Android 不要求安装 DevEco 或 Xcode。

Android 的 uni-app x 自动适配需要：

- HBuilderV 及项目 `compilerVersion` 对应的编译器；完成本机所需的账号授权。
- 完整的 DCloud Android SDK，包含 `SDK/libs/`、`plugins/`、`xvnativeproject/`，不要只复制 AAR。
- Android SDK、对应的 Android API、完整 Build Tools 和安装设备用的 platform-tools。
- 与 SDK 原生示例 `gradle/wrapper/gradle-wrapper.properties` 声明相同版本的 Gradle。
- 能运行该 Gradle 的 JDK，以及包含 `javac`、`jlink`、满足示例 Java 等级的完整编译 JDK；两个 JDK 路径可以相同。

这些内容放在工具仓库之外。`~/Desktop/tools/sdk/` 只是本教程的目录约定，工具没有此机器路径默认值。

### 3.1 保存并加载机器环境变量

在**已安装工具的业务项目根目录**执行，仅首次创建环境文件时复制：

```sh
mkdir -p "$HOME/.config/uni-pack"
cp -n node_modules/@local/uni-pack/templates/toolchain.env.example "$HOME/.config/uni-pack/toolchain.env"
```

用编辑器修改 `~/.config/uni-pack/toolchain.env`。以下是 Android 的配置示例；SDK/Gradle 数字对应示例环境，JDK 路径必须替换成新电脑实际安装位置，不能原样照搬：

```sh
export UNIPACK_TOOLS_DIR="$HOME/Desktop/tools/sdk"
export UNIPACK_CACHE_HOME="$HOME/Library/Caches/DCloud/uni-pack"
export UNIPACK_ANDROID_SDK_ROOT="$UNIPACK_TOOLS_DIR/android-sdk"
export UNIPACK_DCLOUD_ANDROID_SDK="$UNIPACK_TOOLS_DIR/uni-app-x/android/5.39"
export UNIPACK_GRADLE_HOME="$UNIPACK_TOOLS_DIR/gradle-9.2.1"
export UNIPACK_GRADLE_USER_HOME="$UNIPACK_CACHE_HOME/gradle"
export UNIPACK_ANDROID_USER_HOME="$UNIPACK_CACHE_HOME/android-user"
export UNIPACK_HBUILDER_CLI="/Applications/HBuilderV.app/Contents/Resources/app/bin/cli"
export UNIPACK_HBUILDER_EXTENSIONS_HOME="$HOME/.hbuilderv/extensions"
export UNIPACK_JAVA_HOME="/你的Gradle运行JDK/Contents/Home"
export UNIPACK_COMPILE_JAVA_HOME="/你的完整编译JDK/Contents/Home"
export UNIPACK_UNZIP="/usr/bin/unzip"
```

所有已配置的工具路径必须是非空绝对路径；shell 中的 `$HOME` 会在加载文件时展开。`UNIPACK_JAVA_HOME` 不必指向 DevEco，可以指向独立 JDK。

环境变量优先于兼容的标准变量。SDK 直接路径优先使用 `UNIPACK_DCLOUD_ANDROID_SDK`；旧 `UNIPACK_ANDROID_VAPOR_SDK` 仍作为别名。完整变量清单见 [环境变量示例](templates/toolchain.env.example)。工具不会自动读取这个环境文件，也不会从项目 `pack.local.json` 读取 SDK 路径。

在当前终端加载：

```sh
source "$HOME/.config/uni-pack/toolchain.env"
```

要让新终端也生效，在 shell 启动文件中添加下面这一行。zsh 通常是 `~/.zshrc`，bash 登录 shell 通常是 `~/.bash_profile`：

```sh
[ -f "$HOME/.config/uni-pack/toolchain.env" ] && source "$HOME/.config/uni-pack/toolchain.env"
```

机器环境文件放在工具仓库和业务项目之外，不提交。签名密码另放在业务项目的 `packaging/pack.signing.env`。

### 3.2 可选：用归档安装共享工具

如果 SDK 和 Gradle 已按环境变量安装，跳过本节。安装器不会自行选择版本，也不包含固定下载地址；先取得对应的官方 ZIP，再指定实际文件：

```sh
# 安装目标位置沿用前面已加载的环境变量
export UNIPACK_DCLOUD_ANDROID_ARCHIVE="$HOME/Downloads/dcloud-android-sdk.zip"
export UNIPACK_GRADLE_ARCHIVE="$HOME/Downloads/gradle-bin.zip"
export UNIPACK_ANDROID_COMMANDLINE_TOOLS_ARCHIVE="$HOME/Downloads/commandlinetools.zip"

# 仅为示例，按所选 SDK 的实际 API/Build Tools 要求调整
export UNIPACK_ANDROID_PACKAGES="platforms;android-36 build-tools;36.0.0 platform-tools"
npm exec --no -- uni-pack-setup-android
```

只设置确实需要安装的归档变量；已有工具无需重新解压。归档应完整保留 SDK 原生示例和版本目录。软件包通过本机 sdkmanager 安装，网络访问及 SDK 许可证需在本机完成。

安装器不安装 Node、Python、HBuilder、DevEco、Xcode 或 JDK。安装成功后仍需进入业务项目执行 `doctor`。

## 4. 接入业务项目

接下来切换到**业务项目根目录**，不要在 uni-pack 工具仓库执行 `init/build`：

```sh
cd "/你的业务项目"
```

先按业务项目自身的说明安装它的依赖。这里的依赖独立于工具仓库；传统 uni-app 的 Web/小程序构建还要求项目自己的官方 Vite 编译器依赖版本与 `compilerVersion` 一致。

### 4.1 已有 packaging 配置的项目

已有 `packaging/pack.config.json` 时，不重复执行 `init`。保留可提交的公共配置，从旧电脑或项目维护者处单独恢复：

- `packaging/pack.local.json`：签名文件引用、别名、密码变量名。
- `packaging/pack.signing.env`：实际密码。
- `packaging/cert/`：keystore、证书、Profile 等本机材料。

检查文件路径和环境变量是否适合新电脑。**只克隆 Git 不会恢复这些未提交的签名材料。** dev 是否需要真实证书，以现有项目的 signing 配置为准。

旧项目根目录的 `pack.config.json`、`pack.local.json`、`pack.signing.env` 必须迁移到 `packaging/` 并删除旧副本；`pack.local.json.tools` 必须改为机器环境变量。相对证书路径仍以业务项目根目录为基准，移动证书后同步修正引用。

### 4.2 首次接入的新项目

业务工程应已有根目录或 `src/manifest.json`，再执行：

```sh
npm exec --no -- uni-pack init
```

生成目录：

```text
packaging/
  pack.config.json          公共打包配置，可提交
  pack.local.example.json   签名配置示例，可提交
  pack.signing.env.example  密码变量示例，可提交
  README.md                 配置说明，可提交
  cert/                     放签名材料，不提交
```

`init` 只生成草稿，不创建业务代码，也不生成活动的 `pack.local.json` 或真实证书。必须修改 `pack.config.json` 中的 `SET_COMPILER_VERSION`，核对 framework、平台和渠道；源码在 `src/` 时还需保留 `sourceDir: "src"`。

下面是一份 Android/Web 最小示例。编译器版本仅为示例，请填写项目实际使用并已在本机安装的版本：

```json
{
  "schemaVersion": 1,
  "project": "my-app",
  "framework": "uni-app-x",
  "compilerVersion": "5.39.2026120809",
  "outputDir": "unpackage/release",
  "platforms": {
    "android": {
      "enabled": true,
      "channels": { "xiaomi": { "enabled": true } },
      "environments": {
        "dev": { "signing": "demo" },
        "prod": { "signing": "release" }
      }
    },
    "web": {
      "enabled": true,
      "channels": { "default": { "enabled": true } }
    }
  },
  "environments": {
    "dev": { "vars": {} },
    "prod": { "vars": {} }
  }
}
```

应用名称、DCloud AppID、平台包名和版本默认读取项目 manifest；例如 Android 使用 `app-android.distribute.packagename`，兼容传统 `app-plus.distribute.android.packagename`。缺少有效值时会报错。生产包不接受 `com.example` 等示例应用标识。

仅需差异时才在打包配置覆盖这些值。优先级为：平台环境 → 公共环境 → 渠道 → 平台 → 公共配置 → manifest。`vars` 是公开客户端参数，不放密码或令牌。

已有业务环境配置可通过 `environmentBinding` 显式引用 JSON/YAML 字段或 TS/UTS/JS 静态导出，在暂存工程应用并于归档前校验；不自动猜测环境名称。项目已有 config.yaml 时可直接读取其环境字段并覆盖同一暂存 YAML 的其他字段，无需额外生成环境 JSON。配置示例见 [GUIDE.md](GUIDE.md#显式引用项目环境配置)。

## 5. 检查并构建第一个开发包

以下命令在**业务项目根目录**执行。渠道按自己的配置替换：

```sh
npm exec --no -- uni-pack platforms
npm exec --no -- uni-pack check --platform android --env dev
npm exec --no -- uni-pack build --platform android --channel xiaomi --env dev --dry-run
npm exec --no -- uni-pack doctor --platform android --env dev
npm exec --no -- uni-pack build --platform android --channel xiaomi --env dev
```

各步含义：

1. `platforms`：查看当前项目启用的平台、渠道及支持情况。
2. `check`：验证配置和最终应用信息，不检查真实工具链。
3. `--dry-run`：预览目标和文件名，不编译，不要求 SDK 已安装。
4. `doctor`：检查工具、SDK 示例要求、签名材料和密码是否齐全。
5. `build`：编译、签名、验包并归档；示例 dev 使用 Demo 签名，不用于上架。

首个真实构建需要允许依赖下载，不要直接加 `--offline-deps`。已有缓存也需要与 SDK 使用的仓库一致；机器镜像策略可通过 Gradle 用户目录的 `init.d` 配置。

省略 `--channel` 会构建该平台所有已启用渠道。`--all` 包含所有已启用平台，不能再与 `--platform/--channel` 混用。构建必须明确指定 `--env dev|prod`。

产物和记录在业务项目中：

```text
<outputDir>/dev/android/xiaomi/<版本>/
  应用名-android-xiaomi-dev-版本-北京时间.apk
  build-report.json
.pack/logs/                  实时日志
.pack/reports/                批次报告
```

已有同版本目录时，确认要替换后加 `--overwrite`；新产物验证失败会保留旧包。终止构建可按 Ctrl+C，或在另一个终端执行：

```sh
npm exec --no -- uni-pack stop --project "/你的业务项目"
```

安装到已连接的设备：

```sh
npm exec --no -- uni-pack install --artifact "/实际产物路径/app.apk" --device "设备序列号"
```

## 6. 配置生产签名

生产构建前，把项目自己的 keystore 放入 `packaging/cert/Android/`。不要重新生成一个密钥来代替已有应用的发布证书。

参考 init 生成的 example 文件创建本机配置。以下为仅 Android 的示例内容；已有项目应修改自己的文件，保留正在使用的签名引用。

`packaging/pack.local.json`：

```json
{
  "signing": {
    "release": {
      "type": "android",
      "storeFile": "packaging/cert/Android/release.keystore",
      "alias": "实际证书别名",
      "storePasswordEnv": "ANDROID_STORE_PASSWORD",
      "keyPasswordEnv": "ANDROID_KEY_PASSWORD"
    }
  }
}
```

`packaging/pack.signing.env`：

```dotenv
ANDROID_STORE_PASSWORD="填写实际证书库密码"
ANDROID_KEY_PASSWORD="填写实际密钥密码"
```

`release` 对应公共配置中 prod 的 signing 名称；`alias` 必须匹配实际 keystore。密码文件只允许声明 `signing` 中 `*PasswordEnv` 引用的变量，删除未使用的平台配置时也同步删除其密码变量；终端已设置的同名密码优先。

```sh
chmod 600 packaging/pack.local.json packaging/pack.signing.env
npm exec --no -- uni-pack check --platform android --env prod
npm exec --no -- uni-pack doctor --platform android --env prod
npm exec --no -- uni-pack build --platform android --channel xiaomi --env prod --dry-run
npm exec --no -- uni-pack build --platform android --channel xiaomi --env prod
```

`pack.local.json`、`pack.signing.env` 和 `packaging/cert/` 都不提交。init 会补充业务项目的忽略规则；已有项目也应确认这些规则存在。公共配置、示例和业务源码可以提交，`.pack/`、`unpackage/`、`node_modules/` 不提交。

## 7. 其他平台需要补什么

- **鸿蒙**：安装并配置 DevEco、对应 SDK 和 HBuilder 编译器；机器环境增加 `UNIPACK_DEVECO_HOME`、`UNIPACK_OPENSSL`。在 `pack.config.json` 声明并启用 harmony，按 dev/prod 分别配置签名引用，在本机配置恢复对应 p12、cer、p7b 和密码。dev 真机包需要绑定设备的 debug Profile，prod 使用 release Profile。完整示例见 [GUIDE.md 第 4、5 节](GUIDE.md)。
- **Web**：启用 web；uni-app x 使用 HBuilder，传统 uni-app 使用业务项目的 Vite 编译器依赖。Web 不需要 Android SDK 或 Android 签名。
- **iOS**：uni-app x 蒸汽模式支持自动准备同级原生工程，dev 默认模拟器 APP、prod 默认 App Store/TestFlight IPA。SDK、Xcode 路径读取机器环境，业务参数读取 `packaging/`。具体步骤见下方。
- **传统 uni-app Android**：需要显式配置已集成 SDK 的 `nativeProject`；自动 SDK 示例适配主线用于 uni-app x。

每个平台先单独预检和构建，成功后再组合：

```sh
npm exec --no -- uni-pack doctor --platform harmony --env dev
npm exec --no -- uni-pack build --platform harmony --env dev
npm exec --no -- uni-pack build --platform web --env dev
npm exec --no -- uni-pack build --platform android,harmony --env prod
```

### iOS：自动生成与复用原生工程

安装完整的 uni-app x 蒸汽模式 iOS SDK，并安装与项目 `compilerVersion` 匹配的 HBuilder 编译器。Xcode 必须已经完成首次启动与许可配置。将工具包 `templates/toolchain.env.example` 的 iOS 部分加入本机环境文件，然后在终端加载：

```sh
export UNIPACK_XCODEBUILD="/usr/bin/xcodebuild"
export UNIPACK_XCRUN="/usr/bin/xcrun"
export UNIPACK_PLUTIL="/usr/bin/plutil"
export UNIPACK_CODESIGN="/usr/bin/codesign"
export UNIPACK_SECURITY="/usr/bin/security"
# 共用已有 UNIPACK_UNI_APP_X_SDK_ROOT，查找 ios/<完整编译器版本>、ios/<主次版本>。
# 也可显式指定：export UNIPACK_DCLOUD_IOS_SDK="/本机/完整的iOS SDK目录"
export UNIPACK_IOS_PROFILES_HOME="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
```

模拟器构建不要求签名或描述文件目录存在。真机构建需要有效的钥匙串证书及私钥、已安装的描述文件；部分 Xcode 使用 `$HOME/Library/MobileDevice/Provisioning Profiles`，按实际安装位置配置。工具检查 Team ID、Bundle ID、描述文件有效期、用途和绑定证书。

在现有 `packaging/pack.config.json` 的 `platforms` 中增加：

```json
"ios": {
  "enabled": true,
  "channels": { "appstore": { "enabled": true } },
  "environments": { "prod": { "signing": "iosRelease" } }
}
```

业务项目 `package.json` 的 `scripts` 增加：

```json
"ios:dev": "uni-pack build --platform ios --env dev",
"ios:prod": "uni-pack build --platform ios --env prod"
```

```sh
npm exec --no -- uni-pack check --platform ios --env dev
npm exec --no -- uni-pack doctor --platform ios --env dev
npm run ios:dev
# 同版本重新构建时显式允许替换已验证的旧包：
npm run ios:dev -- --overwrite
npm run ios:prod
```

未配置 `nativeProject` 时，工具查找业务项目根目录同级的 `<目录名>-ios`：例如 `my-app/` 对应 `my-app-ios/`，与显示名称和配置中的 project 标识无关。缺失时原子生成，已有时校验复用。它是业务项目的原生打包配套工程；通用模板、模块解析和构建逻辑属于 uni-pack。没有手工定制时可删除后重新生成，无需建立远程仓库。需要保留原生定制时，可单独纳入自己的版本管理。

`.uni-pack-ios.json` 记录工具管理文件的摘要。工具升级只更新未被修改的管理文件；用户修改会得到冲突提示。`build/`、`DerivedData/` 和工具暂存内容不提交。资源导出、模块编译、渠道参数及签名均在独立暂存副本中处理，同级工程底座不保留业务编译资源或 SDK。它不是一个脱离 uni-pack 环境即可直接在 Xcode 构建的完整工程副本。

已有自行维护的工程可通过 `nativeProject` 指定，并用 `scheme`、`project`/`workspace`、`resourceDirectory` 消除多候选歧义；它必须已集成 SDK 和所需模块。此模式只操作暂存副本，不改写原生源工程。`simulator: false` 可将 dev 改为需要开发签名的真机包，prod 始终使用真机签名。

自动生成首版支持基础模块，以及无需额外注册规则的常用模块，例如 vibrate、network、getNetworkType、websocket、clipboard、getBatteryInfo 等；以本次导出资源清单和本机 SDK 的源文件、库及架构为准。第三方 UTS 插件、Pods/SPM、应用扩展及未支持模块会明确报错，可改用已完成集成的原生工程。不会静默遗漏依赖或将 SDK 示例测试插件带入业务包。

根目录 `Info.plist` 和 `UTS.entitlements` 可提供业务原生配置，在暂存工程中同步；隐私授权状态由业务应用处理，工具不默认同意用户隐私政策。iOS 图标仍使用原生 asset catalog，需要定制时使用自行维护的原生工程。

`check` 和 `--dry-run` 不生成工程；doctor 只读检查并报告将生成/复用的位置。工具不会下载 SDK、创建 Apple 证书、注册 App ID、上传 TestFlight 或发布 App Store。离线打包指本机编译，SDK/编译器初次安装和签名准备可能需要联网。

## 8. 维护者：源码、CI 和 Release 草稿

普通使用者无需执行本节。维护者准备 Git、Node.js、Python 3（当前测试会调用 /usr/bin/python3）和开发依赖：

```sh
git clone git@github.com:troyzqmingming/uni-pack.git
cd uni-pack
npm ci --include=dev
npm test
```

手动 npm 维护入口只有 build/test，独立安装验收在 pack 之后执行，避免生命周期递归：

```sh
npm run build
npm test
npm pack
node scripts/verify-package.mjs "/实际路径/local-uni-pack-0.3.0.tgz"
```

build 拒绝业务参数，编译失败保留现有 dist。prepack 自动执行完整测试，日志走 stderr，npm pack --json 的 stdout 保持可解析。private: true 只禁止 npm registry 发布，不影响 GitHub Release 分发。

运行包包含 dist、schema、模板和 Python 安装辅助脚本，不包含 src、test、SDK、证书、密码、缓存或维护脚本。可选全局兼容安装方式为 npm install -g "/实际路径/local-uni-pack-0.3.0.tgz"，不影响项目的本地依赖。

### 8.1 将仓库改为公开

在 GitHub 仓库页面进入 Settings → General → Danger Zone → Change repository visibility → Change visibility，选择 Public 并按提示确认，需要管理员权限。

公开后源码、提交历史和已有 Actions 历史/日志会对外可见，先确认没有密码或证书。工具和工作流不会更改仓库可见性。[GitHub 官方说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility)

### 8.2 生成 Release 草稿

先检查并提交、推送完整源码、工作流和忽略规则。普通 git diff 不显示未跟踪文件，使用 git status --short --untracked-files=all 检查；若全局规则忽略 .gitignore，执行 git add -f .gitignore 后一并提交。

dist、node_modules、tgz、SDK、缓存和本机材料不提交。当前首发版本是 0.3.0，确认 package.json 和锁文件版本一致后，手动推送标签：

```sh
git tag v0.3.0
git push origin v0.3.0
```

工作流 .github/workflows/release.yml 将依次执行：

1. macOS 下 Node.js 20.19.0 和 24 的回归测试。
2. 标签触发时校验 v<版本> 与包版本一致，用 Node.js 24 打包。
3. 在两个临时业务项目真实安装 tgz、按锁文件离线恢复，验证本地 CLI、模拟 Web 构建及停止隔离。
4. 生成 SHA-256 文件，上传 tgz 和校验文件到 Release 草稿。

只使用仓库自带 GITHUB_TOKEN，不需要 npm 发布账号。测试任务权限为 contents: read，草稿任务为 contents: write。普通分支/PR 只测试，不创建 Release。

### 8.3 检查并发布

等待 Actions 全部完成，打开仓库 Releases 中的草稿，检查版本、tgz 和 .sha256 文件，再点击 Publish release。草稿未发布前，公开安装链接不可用。

草稿允许重跑更新，但必须属于相同标签和提交；已正式发布的同版本资产禁止覆盖。后续变更须更新 package.json 和锁文件版本，再推送新标签。

首次正式发布后，在没有 GitHub 登录凭据的终端按第 2 节安装，验证公开下载。工作流准备和本地验收不会替你公开仓库、提交推送或发布草稿。

## 9. 常见问题与完成标准

- **链接 404**：确认仓库已公开、草稿已正式发布，核对标签和 tgz 文件名；不要下载 Source code ZIP。
- **缺少本地 uni-pack**：在业务项目安装固定版本 tgz，或 npm ci --include=dev；使用 npm exec --no 调用。
- **旧配置或 tools 字段不允许**：配置统一放在 packaging/，SDK 路径改为机器环境变量。
- **缺少环境变量**：修改机器环境文件并重新 source，不要往 pack.local.json 添加 tools。
- **SDK 或版本不匹配**：核对完整 SDK、原生示例要求及 Gradle/JDK/API；无法识别的结构使用 nativeProject。
- **缺少密码/签名**：恢复项目本机材料，核对 signing、alias 和密码变量，不把密码写进公共配置。

完成顺序：**本地 CLI 可运行 → 配置检查通过 → 平台 doctor 通过 → 真实构建通过 → 按需要验签和设备安装**。doctor、dry-run 和模拟 Web 构建不能代替原生实包验收。

回归及安装包验收记录见 [VERIFICATION.md](VERIFICATION.md)，完整规则见 [GUIDE.md](GUIDE.md)。
