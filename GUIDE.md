# uni-pack 完整使用手册

适用版本：0.3.0；核对日期：2026-12-14。命令和行为以当前代码为准。

## 1. 工具负责什么

uni-pack 把项目配置、平台、渠道和环境解析成构建目标，在本机调用对应工具编译、签名、校验和归档。它不创建业务项目、不提交云打包或商店上传；配置和输出需遵守项目目录边界。

一次构建的流程：

```text
读取配置 → 解析目标 → 整体预检 → 复制暂存工程 → 本地编译
        → 平台构建与签名 → 校验产物 → 发布到输出目录 → 写报告
```

修改仅注入暂存工程，不回写业务源码和项目 manifest。当前只支持 `dev`、`prod`，不提供 `test` 环境；`npm test` 是自动化测试命令。

三个概念分别管理：

- 平台：android、harmony、web、ios、mp-weixin 等编译目标。
- 渠道：某平台的发行身份，如 android/xiaomi、android/yyb。
- 环境：dev、prod，用于配置和签名选择。dev 是打包模式，不启动热更新服务。

平台和渠道完全由业务项目配置决定；工具仓库没有活动的业务打包配置。`--all` 选择该业务项目所有已启用平台。

## 2. 安装与首次运行

### 2.1 项目内安装预编译工具

默认在业务项目安装固定版本 Release tgz，命令见 [README.md](README.md)。无需克隆工具源码、TypeScript 或全局安装。版本记录在项目依赖和锁文件中，新电脑执行 npm ci --include=dev 恢复；SDK 通过机器环境变量准备。

后续示例中的 uni-pack 指项目安装的本地 CLI，调用方式为 npm exec --no -- uni-pack；SDK 安装辅助入口为 npm exec --no -- uni-pack-setup-android。全局安装仅为兼容方式。

仓库公开且 Release 正式发布后，固定版本 URL 才能匿名下载；草稿和 Source code ZIP 不能替代安装包。安装不会自动创建或覆盖 packaging。

### 2.2 新项目初始化

在目标 uni-app / uni-app x 项目根目录执行：

```sh
uni-pack --version
uni-pack init
uni-pack check
```

已有配置的业务项目不必执行 init；工具仓库不是业务项目，不能在工具根目录直接构建。

`init` 识别根目录或 `src/manifest.json`，生成 `packaging/` 下的打包配置、本机配置和密码示例、目录说明、cert/ 空目录及忽略规则，已有配置会拒绝覆盖。它不自动安装 SDK、申请证书或生成业务代码。

init 只生成 Android/Web 的基本配置。初始化后核对 framework、compilerVersion、平台开关和签名引用；Android dev/prod 的 demo/release 引用放在 Android 平台环境内。新增鸿蒙、iOS 或小程序时按需声明，不生成一批未启用的平台配置。

新 Mac 先恢复业务项目依赖和机器环境，再恢复项目本机签名材料；不要求源码安装或全局注册。

```json
{
  "scripts": {
    "pack": "uni-pack",
    "all:stop": "uni-pack stop",
    "app:dev": "uni-pack build --platform android,harmony --env dev",
    "app:prod": "uni-pack build --platform android,harmony --env prod",
    "android:dev": "uni-pack build --platform android --env dev",
    "android:prod": "uni-pack build --platform android --env prod",
    "harmony:dev": "uni-pack build --platform harmony --env dev",
    "harmony:prod": "uni-pack build --platform harmony --env prod"
  }
}
```

### 2.3 准备平台工具

Android 需要项目声明的 HBuilder 编译器、完整 DCloud 原生 SDK、Android SDK、Gradle 和 JDK。工具从 SDK 自带原生示例读取 compileSdk、Java 语言等级、Gradle wrapper 版本、插件 JAR 和依赖，不再内置 compilerVersion → SDK 版本表。doctor 校验所需 Android API 已安装、编译 JDK 等级足够、环境变量指定的 Gradle 与示例要求一致。

源码复制布局可使用安装入口：

```sh
uni-pack-setup-android
uni-pack doctor --platform android --env dev
```

新项目可执行 `uni-pack-setup-android` 安装共享 Android 工具链，安装器只依赖环境变量，与业务配置无关。Python 3 由当前 PATH 选择。

安装脚本通过 UNIPACK_DCLOUD_ANDROID_ARCHIVE、UNIPACK_GRADLE_ARCHIVE、UNIPACK_ANDROID_COMMANDLINE_TOOLS_ARCHIVE 指定本地 ZIP，并解压到环境变量指定的位置。完整 SDK 的模板、版本目录、插件与依赖均保留；不再选择固定下载地址或裁剪固定 AAR 清单。UNIPACK_ANDROID_PACKAGES 可显式列出 sdkmanager 软件包（空格分隔，例如 platforms;android-36 build-tools;36.0.0 platform-tools）。不提供归档时使用已安装的工具；软件包下载、许可证及 HBuilder 授权须在本机完成。

鸿蒙需要 HBuilder、DevEco Studio、对应 SDK/Hvigor 和签名材料：

```sh
uni-pack doctor --platform harmony --env dev
```

工具链位置必须通过环境变量指定；示例按 macOS 编写，换电脑需按实际安装位置调整。当前版本未做跨操作系统验收。

## 3. 文件与配置读取

```text
packaging/                  人工维护入口
  README.md                 本目录配置说明
  pack.config.json          可提交的打包配置
  pack.local.example.json   本机配置示例
  pack.local.json           本机签名路径和别名（不提交）
  pack.signing.env.example  密码变量示例
  pack.signing.env          本机密码变量（不提交）
  cert/                     签名材料（不提交）
~/Desktop/tools/uni-pack/  uni-pack Git 仓库根目录
  pack.schema.json          配置格式约束
  src/ / dist/              源码 / CLI 运行入口
  templates/ / scripts/     原生模板 / 工具安装脚本
~/Desktop/tools/sdk/  Android SDK、Gradle、uni-app-x SDK 等共享依赖
```

本机配置、密码和证书不提交。产物在 unpackage，日志和报告在 .pack；共享 SDK、构建工具及缓存位置均由机器环境变量指定。

配置中的相对路径一律相对**业务项目根目录**，不是相对 packaging/。只允许 packaging/ 下的一份 pack.config.json，根目录旧配置会提示迁移。packaging/ 必须是项目内实际目录，配置文件不能通过软链接越界。整个 packaging/ 不进入编译暂存工程。本机签名配置和密码文件也必须放在 packaging/。

命令默认操作当前目录，也可指定：

```sh
uni-pack check --project "/其他项目路径"
```

## 4. 公共打包配置

下面是一份完整的两环境示例。应用名称、包名、AppID 和版本放在业务 manifest.json，打包配置只声明需要覆盖的值。

```json
{
  "schemaVersion": 1,
  "project": "my-app",
  "framework": "uni-app-x",
  "compilerVersion": "5.39.2026120809",
  "outputDir": "unpackage/release/my-app",
  "platforms": {
    "android": {
      "enabled": true,
      "signing": "androidRelease",
      "channels": {
        "alpha": {"enabled": true, "label": "Alpha"},
        "xiaomi": {
          "enabled": true,
          "label": "小米",
          "applicationId": "com.company.myapp.xiaomi",
          "appName": "我的应用小米渠道"
        },
        "yyb": {
          "enabled": true,
          "label": "应用宝",
          "applicationId": "com.company.myapp.yyb",
          "appName": "我的应用应用宝渠道"
        }
      }
    },
    "harmony": {
      "enabled": true,
      "signing": "harmonyRelease",
      "environments": {"dev": {"signing": "harmonyDebug"}},
      "channels": {"appgallery": {"enabled": true}}
    },
    "web": {"enabled": true, "channels": {"default": {"enabled": true}}}
  },
  "environments": {
    "dev": {"vars": {"API_URL": "https://dev.example.com"}},
    "prod": {"vars": {"API_URL": "https://api.example.com"}}
  }
}
```

- project 是报告中的项目标识，文件名前缀使用最终应用名称。
- sourceDir 默认项目根目录，传统 Vite 项目可设为 src。
- enabled 控制平台和渠道是否参与构建。
- applicationId 是完整包名；工具不自动拼接渠道后缀。label 仅描述渠道。
- outputDir 必须位于项目内；同一平台可以有多个共用包名的渠道。

### 4.1 继承与覆盖

每个字段独立按以下优先级取值，从高到低：

```text
平台对应环境 → 公共环境 → 渠道 → 平台 → 打包公共配置 → 项目 manifest
```

可覆盖字段为 appName、applicationId、dcloudAppid、appid、versionName、versionCode、icon、signing、vars、manifest。未声明则继续兜底；显式空值或无效值会报错。

项目字段来源：

- 名称：name；DCloud AppID：顶层 appid；版本：versionName/versionCode。
- Android：app-android.distribute.packagename，兼容 app-plus.distribute.android.packagename。
- iOS：app-ios.distribute.appid，也接受 bundleIdentifier，兼容 app-plus.distribute.ios.appid。
- 鸿蒙：app-harmony.distribute.bundleName。
- 小程序：对应 mp-* 节点的 appid。

项目中的 versionCode 可以是数字字符串；打包覆盖项要求整数。生产包拒绝 com.example 等示例应用标识。其他平台 manifest 字段可放入对应层的 manifest 对象。

### 4.2 环境参数怎样进入业务

vars 是公开客户端参数，不能保存密码、私钥或访问令牌。构建子进程会收到 UNI_PACK_ENV、UNI_PACK_PLATFORM、UNI_PACK_CHANNEL，以及 UNI_PACK_<变量名>。

暂存源码还会生成 config/uni-pack-env.uts（uni-app x）或 .ts（uni-app）：

```ts
import { packEnvironment } from '@/config/uni-pack-env.uts'
```

业务需要显式读取这些值；工具不会替换已有网络请求 URL。该模块仅在暂存工程生成，编辑器可能提示源工程中不存在。若源工程已经有同名文件，工具会拒绝覆盖。


### 显式引用项目环境配置

`dev/prod` 沿用原有构建和签名规则。项目可以在自己的 `config.yaml` 中统一维护环境约束与打包对应关系；工具通过 `environmentBinding` 读取明确字段，不猜测业务环境名称、不要求生成额外 JSON 文件。例如项目配置：

```yaml
environment: testing
buildEnvironments:
  dev: testing
  prod: production
```

在 `packaging/pack.config.json` 的 `environments.prod` 中配置：

```json
{
  "environmentBinding": {
    "source": {
      "file": "config.yaml",
      "format": "yaml",
      "key": ["buildEnvironments", "prod"]
    },
    "file": "config.yaml",
    "format": "yaml",
    "key": ["environment"],
    "verify": [
      { "file": "common/environment.uts", "export": "APP_ENV" }
    ]
  }
}
```

工具读取项目 YAML 的 `buildEnvironments.prod`，仅写入暂存副本的 `environment`，然后由项目现有编译钩子生成配置和资源。`environments.dev` 的 source.key 改为 `["buildEnvironments", "dev"]`。目录、字段名和业务环境名称均由项目声明，不是工具约定；项目自己的解析器继续负责业务配置约束。

所有路径相对项目根目录。引用源支持 `json`（兼容 JSON5）、`yaml`、`module`。module 只支持包含注释和一个静态字面量 `export const` 的 TS/UTS/JS 文件，需声明 export；不执行项目模块、不解析动态表达式或 import，也不扫描目录。JSON/YAML 来源不配置 export。`source.key` 是字段路径数组，省略或为空表示引用整个字符串值。

目标支持已有 JSON/YAML 字符串字段；YAML 保留注释，JSON 重新格式化。源与目标可以是同一个文件，但必须使用相同的 JSON/YAML 格式，且两个字段路径不能相同或互相包含，防止覆盖引用源。路径不得越界、经过符号链接或指向打包排除目录；YAML 别名不支持。

配置可放在公共、平台、渠道或环境层，沿用既有覆盖顺序；每处声明均需完整填写 source/file/format/key。未声明时保持原有行为。`check` 与 `build --dry-run` 展示引用位置、当前值和生效值，不写项目文件。启用绑定后还传递 `UNI_PACK_BUSINESS_ENV`，vars 不得覆盖 BUSINESS_ENV。

归档前核对暂存源引用、目标字段和 verify 声明模块的字面量导出；缺失或不一致时失败，保留已有产物。verify 模块同样只支持单个静态字面量导出，可由现有编译钩子生成。报告记录业务环境、引用来源和校验结果。该校验针对编译后的源配置，不代表已审计二进制中的实际网络地址。

## 5. 本机路径、证书与密码

pack.local.json 不随项目提交。以下字段为示例路径，应替换为实际文件；本文件只允许 signing，旧 tools 配置必须迁移到机器环境变量。

```json
{
  "signing": {
    "androidRelease": {
      "type": "android",
      "storeFile": "packaging/cert/Android/release.keystore",
      "alias": "release",
      "storePasswordEnv": "ANDROID_STORE_PASSWORD",
      "keyPasswordEnv": "ANDROID_KEY_PASSWORD"
    },
    "harmonyDebug": {
      "type": "harmony",
      "storeFile": "packaging/cert/Harmony/dev/harmony.p12",
      "alias": "harmony",
      "certificate": "packaging/cert/Harmony/dev/harmony.cer",
      "profile": "packaging/cert/Harmony/dev/debug.p7b",
      "storePasswordEnv": "HARMONY_STORE_PASSWORD",
      "keyPasswordEnv": "HARMONY_KEY_PASSWORD"
    },
    "harmonyRelease": {
      "type": "harmony",
      "storeFile": "packaging/cert/Harmony/release/harmony.p12",
      "alias": "harmony",
      "certificate": "packaging/cert/Harmony/release/publish_harmony.cer",
      "profile": "packaging/cert/Harmony/release/release.p7b",
      "storePasswordEnv": "HARMONY_STORE_PASSWORD",
      "keyPasswordEnv": "HARMONY_KEY_PASSWORD"
    }
  }
}
```

本节仅为签名策略示例，证书文件并未随工具提供。实际 dev/prod 是否共用 keystore、是否使用独立密码变量，由业务项目自行决定；鸿蒙 Profile 类型必须匹配环境。

把实际密码写到同目录的 pack.signing.env：

```dotenv
ANDROID_STORE_PASSWORD="Android证书库密码"
ANDROID_KEY_PASSWORD="Android密钥密码"
HARMONY_STORE_PASSWORD="鸿蒙证书库密码"
HARMONY_KEY_PASSWORD="鸿蒙密钥密码"
```

CLI 按项目上下文读取该文件，已经在终端中设置的同名变量优先，不修改进程全局环境。文件仅允许声明 signing 中 *PasswordEnv 引用的密码变量，未知变量或工具链变量会报错；构建子进程会收到对应密码，日志执行脱敏。*PasswordEnv 字段填写变量名，不能把密码直接填在该字段中。

文件权限建议为仅本人可读写：

```sh
chmod 600 packaging/pack.local.json packaging/pack.signing.env
```

### 5.1 配置边界与迁移

- 工具仓库提供 CLI、模板和 schema；不保存项目配置、签名材料或 SDK。
- SDK、JDK、编译器及系统辅助工具路径只来自当前终端环境变量，不再从项目配置或固定机器目录读取。
- packaging/pack.config.json 声明平台、渠道、dev/prod、编译器版本、输出目录及覆盖项；未知字段会报错。
- packaging/pack.local.json 只允许 signing。签名类型、字段名、密码变量名均需符合 pack.local.schema.json；缺少签名材料由 doctor/build 预检报错。
- sourceDir、outputDir 必须使用项目相对路径，不能越界或指向 packaging、.git、.pack、.offline、node_modules 等保留目录；显式 sourceDir 子目录与 outputDir 不能相同或互相包含。配置和路径不能借助软链接越界。
- nativeProject 仅用于 Android/iOS；scheme、workspace、project、resourceDirectory、simulator 仅用于 iOS。无效平台字段会报错，避免配置存在但不生效。iOS project/workspace 二选一，原生工程内路径不能越界。
- vars 是公开业务参数，禁止密码、私钥、访问令牌，以及保留的 ENV、PLATFORM、CHANNEL 构建标识。

旧项目先将根目录 pack.config.json、pack.local.json、pack.signing.env 移入 packaging/，删除旧副本；把 pack.local.json.tools 转换为机器环境变量并删除 tools 字段。保留证书路径相对项目根目录的语义。密码文件删除未被 signing 引用的变量；工具链变量放入机器 shell 配置。

### 5.2 用环境变量配置共享 SDK 和构建工具

需要在多台电脑或多个项目间共享同一套 SDK 和构建工具时，可在当前 shell 的启动配置中设置变量：zsh 通常是 `~/.zshrc`，bash 登录 shell 通常是 `~/.bash_profile`。工具链只读环境变量，不提供机器路径默认值。所有路径必须是非空绝对路径；可使用根目录变量推导 SDK、Gradle 和缓存的子路径。以下是一份机器配置示例，也可复制工具包中的 [templates/toolchain.env.example](templates/toolchain.env.example)：

```sh
export UNIPACK_TOOLS_DIR="$HOME/Desktop/tools/sdk"
export UNIPACK_CACHE_HOME="$HOME/Library/Caches/DCloud/uni-pack"
export UNIPACK_ANDROID_SDK_ROOT="$UNIPACK_TOOLS_DIR/android-sdk"
export UNIPACK_GRADLE_HOME="$UNIPACK_TOOLS_DIR/gradle-9.2.1"
export UNIPACK_GRADLE_USER_HOME="$UNIPACK_CACHE_HOME/gradle"
export UNIPACK_ANDROID_USER_HOME="$UNIPACK_CACHE_HOME/android-user"
export UNIPACK_DCLOUD_ANDROID_SDK="$UNIPACK_TOOLS_DIR/uni-app-x/android/5.39"
export UNIPACK_HBUILDER_CLI="/Applications/HBuilderV.app/Contents/Resources/app/bin/cli"
export UNIPACK_HBUILDER_EXTENSIONS_HOME="$HOME/.hbuilderv/extensions"
export UNIPACK_DEVECO_HOME="/Applications/DevEco-Studio.app/Contents"
export UNIPACK_JAVA_HOME="$UNIPACK_DEVECO_HOME/jbr/Contents/Home"
export UNIPACK_COMPILE_JAVA_HOME="/Library/Java/JavaVirtualMachines/amazon-corretto-17.jdk/Contents/Home"
export UNIPACK_UNZIP="/usr/bin/unzip"
export UNIPACK_OPENSSL="/usr/bin/openssl"
export UNIPACK_PLUTIL="/usr/bin/plutil"
export UNIPACK_CODESIGN="/usr/bin/codesign"
export UNIPACK_XCODEBUILD="/usr/bin/xcodebuild"
export UNIPACK_XCRUN="/usr/bin/xcrun"
```

可按实际安装位置调整变量。常用 Android/Gradle 标准变量也兼容：`ANDROID_SDK_ROOT`/`ANDROID_HOME`、`GRADLE_HOME`、`GRADLE_USER_HOME`、`JAVA_HOME`。`UNIPACK_DCLOUD_ANDROID_SDK` 直接指定完整 DCloud Android SDK；旧 UNIPACK_ANDROID_VAPOR_SDK 仍作为别名。未指定时，从 UNIPACK_UNI_APP_X_SDK_ROOT（或 UNIPACK_TOOLS_DIR/uni-app-x）下按 android/<compilerVersion>、android/<主.次版本> 顺序查找；精确目录优先，不依据目录名判定真实版本。`UNIPACK_GRADLE_BIN` 可直接指定 Gradle 可执行文件，优先于 `UNIPACK_GRADLE_HOME`。

Android 安装脚本只读取机器环境，不读取项目配置或自动运行项目 doctor。通用根目录下 Gradle 默认子目录为 gradle，可通过 UNIPACK_GRADLE_HOME 指定任何实际安装目录。UNIPACK_UNZIP 指定原生包读取工具。UNIPACK_XCODEBUILD、UNIPACK_XCRUN、UNIPACK_PLUTIL、UNIPACK_CODESIGN 用于 iOS；UNIPACK_DCLOUD_IOS_SDK 指定 iOS SDK，UNIPACK_SECURITY 和 UNIPACK_IOS_PROFILES_HOME 用于真机签名检查；UNIPACK_OPENSSL 用于鸿蒙 Profile 检查。所有变量见环境示例。check 和 dry-run 不要求工具链安装；doctor/build 仅要求所选平台需要的工具。新终端读取配置：

```sh
source ~/.zshrc   # 使用 zsh 时
# 或 source ~/.bash_profile  # 使用 bash 登录 shell 时
uni-pack doctor --platform android,harmony
```

环境变量负责定位本机工具；安装命令只处理显式提供的归档和软件包，不猜测需要下载的版本。SDK 的 Gradle wrapper 指定构建工具版本，不由工具固定。项目 compilerVersion 约束 HBuilder 编译器，完整 SDK 的编译器版本需由提供者配套；官方归档缺少统一版本元数据时，工具不声称已验证二进制与编译器精确一致，而是验证可读取的构建要求并由实际编译进一步确认。

配置中的本机路径字段也可引用 `${UNIPACK_*}` 环境变量。例如将 iOS `platforms.ios.nativeProject` 配为 `${UNIPACK_IOS_NATIVE_PROJECT}`，再在每台电脑设置其原生工程（含对应 uni-app x iOS SDK）的实际目录。只有 `UNIPACK_` 前缀的 `${...}` 引用会展开；未设置时 doctor/build 会报出缺少的变量名。

### 5.3 Android SDK 自动适配规则

- SDK 必须包含 xvnativeproject/build.gradle、settings.gradle、应用模块和对应版本目录。支持 Groovy build.gradle；其他结构可提供 nativeProject。
- 从应用模块中选择唯一的独立 DCloud 运行时示例：必须声明应用插件、明确的 SDK/libs fileTree include 文件清单，以及完整 DCloud Application/Activity 类名。通配符和不明确的多个候选不会被自动接受。
- 复用 SDK 的根构建脚本、Gradle 版本目录、app 依赖和资源；只保留 app 模块，剔除名称明确标记为 demo/sample/test 的示例 project 依赖和示例代码/业务 assets，不扫描全部 AAR。无法识别的原生模块依赖会报错，避免静默遗漏。
- 应用名、包名、版本、签名、渠道及 MAIN 入口由打包目标注入；入口类和主题从 SDK manifest 读取。SDK 目录只读，改动均写入暂存目录。
- compileSdk 支持数字声明、release(N) DSL 和版本目录引用；读取不到时拒绝自动适配；Java 语言等级或 Gradle wrapper 版本缺失时同样拒绝猜测。自定义 nativeProject 的复杂 Gradle 表达式交给 Gradle 校验。
- Build Tools 优先 UNIPACK_ANDROID_BUILD_TOOLS_VERSION，再读取示例 buildToolsVersion，否则选择已安装的最高完整稳定版本。选择结果同时用于 Gradle 编译和产物校验。缺少 apksigner/aapt2 会报错，不再固定 36.0.0。
- 编译 JDK 语言等级至少满足示例；Gradle 可执行文件版本须匹配 wrapper 声明。离线构建需要与 SDK 仓库匹配的缓存；机器镜像策略可通过 Gradle 用户目录的 init.d 配置。不能识别的 SDK 或可选原生模块集成需求，使用 nativeProject；此入口仍要求 app 模块和 assembleRelease 任务。

## 6. 日常打包流程

推荐顺序是先 check，再 doctor，再 dry-run，最后 build。

```sh
uni-pack check
uni-pack doctor --platform android --env prod
uni-pack build --platform android --env prod --dry-run
uni-pack build --platform android --env prod
```

check 只检查配置。doctor 检查文件、工具路径、密码变量是否提供，以及鸿蒙 Profile 类型/包名/证书是否配套；ready 不等于实际编译或私钥签名已成功。dry-run 不执行 doctor。

### 6.1 常用平台命令

```sh
uni-pack stop                             # 停止当前项目所有平台构建并清理锁
uni-pack build --platform android,harmony --env dev                              # Android 全渠道 + 鸿蒙 dev
uni-pack build --platform android,harmony --env prod                             # Android 全渠道 + 鸿蒙 prod
uni-pack build --platform android --env dev                          # 全渠道 dev
uni-pack build --platform android --env prod                         # 全渠道 prod
uni-pack build --platform android --env prod --channel xiaomi     # 只打小米
uni-pack build --platform android --env prod --channel yyb        # 只打应用宝
uni-pack build --platform harmony --env dev                          # 调试 HAP
uni-pack build --platform harmony --env prod                         # 发布 APP/HAP
uni-pack build --platform web --env dev
uni-pack build --platform web --env prod
```

app:dev / app:prod 在同一批次中打包 Android 和鸿蒙全部启用渠道，不包含 Web。先整体预检，再按 Android、鸿蒙顺序构建，共用批次时间和报告。可追加 --dry-run 或 --overwrite；单渠道构建使用对应平台命令。

上述命令均由 CLI 提供；业务项目可自行配置 npm 别名。工具不提供旧版 android:build、harmony:install 等项目脚本。

### 6.2 实时进度与中断

正常打包默认显示目标序号、平台/渠道/环境、当前步骤和工具实时输出。例如：

```text
[1/4 android/alpha/prod] ▶ 编译 Android APK
[1/4 android/alpha/prod] │ > Task :app:compileAlphaReleaseKotlin
[1/4 android/alpha/prod] ⏱ 编译 Android APK · 已用 1分20秒 · 10秒无新输出
[1/4 android/alpha/prod] ✓ 已完成 · 用时 2分5秒 · 输出路径
```

这是目标数量和步骤进度，不估算完成百分比。心跳表示打包进程仍在等待命令返回；静默时长表示工具多久没有新日志，不能据此断定工具已经卡死。超过 60 秒静默时会提示查看日志。

每条外部命令默认最多运行 1800 秒，无论是否持续输出；每 10 秒提示一次状态。可按本机速度调整：

```sh
uni-pack build --platform android,harmony --env prod --timeout 3600 --heartbeat 5
uni-pack build --platform android,harmony --env prod --quiet --json
```

两个时间参数都接受 1..86400 的整数秒。--quiet 隐藏终端进度，日志和报告照常写入。--json 保持 stdout 为最终 JSON，进度走 stderr；仅需要机器输出时同时使用 --quiet。

开始每个目标时打印 `.pack/logs/` 中的实时日志路径，可用 `tail -f 日志路径` 跟踪。日志在命令执行期间持续落盘并脱敏，密码跨输出分块时也会遮盖。`.pack/reports/` 报告在阶段变化和心跳时更新，记录当前步骤、命令、耗时和退出状态。

Ctrl+C / SIGTERM 会停止当前命令及其同进程组的子进程，保存已收到的日志、记录 cancelled、清理暂存工程和构建锁，并停止后续目标。已成功产物保留，正在构建的目标不会替换原包。退出码分别为 130 / 143。该进程组清理已在 macOS 验证；其他系统仍需验收。

需要从另一个终端停止时，执行 `uni-pack stop` 或 `uni-pack stop --project 项目路径`。它统一停止当前项目各平台/渠道构建，恢复被 Ctrl+Z 暂停的已确认构建进程以便处理停止信号，等待 5 秒后仍未退出则强制停止已确认的构建及子进程，最后清理锁。已失效的锁会直接清理；没有构建时重复执行也可。

该命令不依赖打包配置或证书正确，停止期间会阻止新构建启动。它校验进程身份和项目归属，遇到 PID 被复用、未知持有者或锁已更新时不会误停其他项目进程。作用范围是当前项目，不是全电脑所有项目。

强制 SIGKILL、系统崩溃或断电无法执行原构建的清理；uni-pack stop 可处理遗留锁，但强制结束的原构建不保证完成报告和暂存目录清理。当前项目共用 `.pack/build.lock`；无需逐个平台删除锁。

### 6.3 通用 CLI 和选择规则

```sh
uni-pack --help
uni-pack platforms
uni-pack build --platform android --channel alpha --env dev
uni-pack build --all --env prod
uni-pack build --platform android --env prod --offline-deps
uni-pack build --platform harmony --env dev --overwrite
uni-pack check --project "/其他项目路径" --json
```

- build 必须指定 --env dev|prod；check/doctor 省略环境默认 dev。
- --platform 支持逗号分隔多平台；--channel 仅用于单个平台，省略渠道表示全部启用渠道。
- --all 与 --platform/--channel 互斥，只展开已启用的目标。
- --json 的 stdout 输出机器可读结果，进度和错误写 stderr；失败退出码非零。
- --keep-work 保留允许保留的暂存工程；prod 和鸿蒙签名构建禁用。
- --offline-deps 仅限制 Android Gradle 使用本地依赖缓存，不等于整套流程无需网络或账号授权。

批量构建先整体预检，再逐个执行。任一预检失败时不开始构建；执行中失败会停止后续目标，已成功目标保留，其余在批次报告中标为未执行。

## 7. 产物、命名与旧包

当前输出位置：

```text
<outputDir>/<环境>/<平台>/<渠道>/<版本>/
  <应用名>-<平台>-<渠道>-<环境>-<版本>-<时间>.<扩展名>
  build-report.json
```

例如：DNDCAlpha-android-alpha-dev-1.0.1-20261209153451839.apk。

时间为北京时间 YYYYMMDDHHmmssSSS，同一批次共用开始时间；应用名来自最终解析值，包括渠道覆盖。非法文件名字符替换为下划线。Web/小程序使用同名目录，iOS archive 也遵循相同名称规则。

同版本目录已存在时：

1. 不传 --overwrite：报错，原包不变。
2. 传 --overwrite：新包完成编译、签名和校验后，替换整个版本目录，并删除旧目录。
3. 编译或验签失败：保留原成功包。
4. 目标目录没有匹配的 uni-pack 构建报告：即使传 --overwrite 也拒绝覆盖。

**时间戳只区分文件名，当前不自动保存同版本的多次构建历史。** 需要留档时，先将旧版本目录复制到自己的归档位置。旧文件不会自动按新规则改名。

build-report.json 记录目标、版本、签名状态、时间、工具版本、配置摘要和文件哈希。批次报告在 .pack/reports，日志在 .pack/logs。

报告还记录每条命令的阶段、工作目录、开始/结束时间、退出状态、日志路径，以及 Node 版本、工具路径和部分可执行文件 SHA-256。Android 报告还包含 SDK 示例目录、模块、API/Java/Gradle 要求、运行时文件清单及模板 SHA-256，帮助定位换机或升级后的差异；不等于所有 SDK 二进制版本均可自动识别。

可获取 Git 信息时记录提交和工作区是否有修改；非 Git 工程对应字段为 null。`stagedSourceSHA256` 是注入目标配置后、编译开始前的暂存源码快照摘要，不是原始 Git 提交哈希，也不包含链接的 node_modules。

## 8. 鸿蒙 APP、HAP 与设备安装

- .hap 是安装运行的模块包；当前 dev 输出带 debug 标记和调试签名的 HAP。
- .app 是 App Pack，用于上传发布；当前 prod 流程输出发布签名 APP/HAP。
- 本地真机调试需要调试证书和绑定该设备 UDID 的调试 Profile。
- 当前 app_gallery 发布材料不能替代调试材料直接用于本地真机安装；鸿蒙 APP 文件本身也不能作为本地安装包。

以上对应[华为发布 FAQ](https://developer.huawei.com/consumer/cn/doc/App/agc-help-releasefaq-0000001110342644/)。Android 的签名 APK 可以独立分发，参见 [Android 发布说明](https://developer.android.com/studio/publish)；这和当前鸿蒙发布流程不同。

安装命令要求明确指定设备：

```sh
uni-pack install --artifact "/包路径/应用.apk" --device Android设备序列号
uni-pack install --artifact "/包路径/调试包.hap" --device 鸿蒙设备标识
uni-pack install --artifact "/包路径/模拟器应用.app" --device iOS模拟器UDID
```

APK 只安装；鸿蒙 HAP 安装后会启动主 Ability；iOS APP 目录安装到指定模拟器。不支持用此入口安装 IPA 或鸿蒙 APP 发行文件。

## 9. 其他平台接入条件

- 传统 uni-app Android：配置已集成相应 SDK 的 nativeProject。当前适配器要求 app 模块和 release 构建入口；自定义多 flavor 工程需提供只构建目标变体的模板。
- 原生 UTS 插件：Android 导出发现生成的 Kotlin 插件时会阻止构建，避免遗漏，当前未自动集成。
- iOS：uni-app x 蒸汽模式默认自动生成或复用业务项目同级 `<目录名>-ios`；dev 默认模拟器，prod 需要已安装的发布签名和描述文件。`nativeProject` 可指定自行集成的原生工程，scheme/project/workspace/resourceDirectory 在多候选时显式配置。详见 README 的 iOS 自动生成章节。
- 小程序：设置对应平台 AppID 并启用平台。uni-app x 当前 CLI 适配只开放微信；传统 uni-app 使用项目中已安装且锁定版本的官方 Vite 编译器。
- Web：输出静态目录，不自动部署。
- 顶层 icon 自动注入目前只适用于 Android/鸿蒙 PNG；iOS 使用原生 asset catalog，小程序图标在平台后台管理。

平台“已注册”“框架支持”“当前启用”“本机就绪”是不同状态，分别通过 platforms、配置开关和 doctor 判断。

## 10. 常见问题

### 找不到配置或出现两份配置

确认命令位于业务项目根目录，或传 --project。新布局使用 packaging/pack.config.json；检查 packaging/ 和根目录，不可同时保留多份 pack.config.json。

### SDK、Gradle、Java 或编译器缺失

先运行对应 doctor，按缺失项补齐工具或修正机器环境变量。不要只修改 compilerVersion 而不更换匹配 SDK。当前安装脚本不负责所有平台工具。

### 缺少签名或密码变量

确认目标最终 signing 指向 pack.local.json 中存在的同名项。密码放在 pack.signing.env，字段 *PasswordEnv 只填变量名；确认没有终端同名旧变量覆盖文件值。

### 鸿蒙 Profile 类型或包名不符

dev 使用 debug Profile，prod 使用 release Profile；bundle-name 必须匹配目标包名。修改证书、设备或包名后应使用与新配置配套的材料。调试 Profile 至少登记一台设备。

### 同版本产物已存在

需要保留旧包时先归档；确认允许替换后再传 --overwrite。仅增加文件名时间戳不会绕过目录级覆盖保护。

### 有构建锁

同一项目不能并行运行两个构建。执行 `uni-pack stop` 统一停止当前项目构建并清理锁；它也会处理已退出停止操作遗留的 `.pack/stop.lock`。无需手动查 PID 或逐个平台删除锁。

### 鸿蒙停在 CompileArkTS，终端显示 Debugger attached

HBuilder / VS Code 终端的 Node 自动调试会通过 NODE_OPTIONS 中的 js-debug bootloader 和 VSCODE_INSPECTOR_OPTIONS 传给 Hvigor，可能让 ArkTS 工作线程等待调试器。工具现在默认在构建子进程中移除 IDE 自动调试注入和 inspect 等待参数，保留内存限制及其他正常预加载；不会修改当前终端的环境设置。

升级工具后，先执行 `uni-pack stop` 停止旧构建，再执行 `uni-pack build --platform harmony --env dev`。同版本产物已存在时使用 `uni-pack build --platform harmony --env dev --overwrite`。迁移前曾验证鸿蒙 dev 编译、签名和 SDK 验签；不代表当前机器或新版配置已重新验收。若仍停滞，按报告中的阶段和日志继续定位；静默不一定由调试器引起。

### doctor 通过但 build 失败

查看最后一份 .pack/reports 和对应日志。doctor 不执行完整编译、不验证实际私钥签名；依赖缓存、源码、原生模块、真实密码等问题会在构建时暴露。

## 11. 工具维护与跨项目复用

源码仓库只保留两个手动 npm 维护入口：

- npm run build：编译 TypeScript，并生成 dist/cli.js；不接受额外参数。编译在临时目录进行，编译失败不替换现有 dist。
- npm test：先构建工具，再执行全部回归测试。

npm pack 自动通过 prepack 执行 npm test，只有成功才生成 tgz；门禁日志写入 stderr，保持 npm pack --json 的 stdout 可直接解析。不单独提供 pack/release/publish 或平台构建脚本。package.json 标记 private，禁止向 npm registry 发布，但允许本地 tgz 分发。SDK 安装使用 uni-pack-setup-android，业务操作使用 uni-pack。

npm ci 只安装开发依赖，不自动生成 dist；从源码注册全局命令前必须先运行 build 或 test。dist 不提交 Git。tgz 已包含运行产物，安装它不需要 TypeScript 或自动编译，也不应在安装目录运行维护脚本。Python 安装脚本按文件白名单分发，维护用 build.mjs 不进入运行包。

```sh
npm --prefix "$HOME/Desktop/tools/uni-pack" run build
npm --prefix "$HOME/Desktop/tools/uni-pack" test
```

### 源码职责

```text
src/
  cli.ts                    参数与命令入口
  core.ts                   配置读取、继承解析及公共基础函数
  types.ts                  配置、目标和公共类型
  build.ts                  批次预检、调度、进度和清理
  build/
    lock.ts                 构建锁及持有者信息
    reports.ts              原子保存实时报告
    provenance.ts           源码摘要与工具链追溯
    artifacts.ts            产物归档、校验摘要与安全替换
    types.ts                批次、目标状态和产物报告类型
  preflight.ts              平台工具链与签名预检
  toolchain.ts              环境变量与 SDK 目录定位
  android-sdk.ts            SDK 原生示例发现、要求校验与工程适配
  workspace.ts              工程暂存、过滤与配置注入
  platforms/
    index.ts                平台构建分发
    shared.ts               共享环境、资源导出和原生工程复制
    android.ts              Android APK 构建与验证
    harmony.ts              鸿蒙 HAP/APP 构建与验证
    ios.ts                  iOS 模拟器及发布构建
    web-mini.ts             Web 和小程序发行
  signing/harmony.ts        鸿蒙 Profile 校验与签名
  validation.ts             安装包元数据和证书指纹校验
  runtime.ts                子进程、日志、心跳、超时与取消
  stop.ts                   进程识别、停止与锁清理
  install.ts                设备安装和启动
```

修改平台构建逻辑进入 platforms/；批次调度进入 build.ts；报告与产物操作进入 build/。代码直接导入职责模块；旧 adapters.ts、harmony.ts 转发模块及 uni-pack-offline-* Python 兼容命令已移除，统一使用 uni-pack build/install。packaging/ 是唯一配置入口。

源码采用统一排版；TypeScript 在 strict 基础上检查未使用的局部变量和参数。JSON5 配置仍在读取边界解析，批次状态、报告、锁信息和鸿蒙签名数据使用明确类型。

源码维护保留 src、scripts、templates、schema、package 文件、tsconfig、测试和文档；dist 由构建生成，不提交 Git。消费端安装预编译 Release tgz，packaging/ 独立维护，不随工具分发。

默认升级方式是在业务项目安装新的固定版本 Release URL 并提交锁文件。标签触发测试、打包和独立安装验收，只创建草稿；维护者检查后手动发布，已发布资产不可覆盖。公开仓库和发布流程见 README 第 8 节。当前没有自动迁移配置的 upgrade 命令。

当前已完成打包回归测试，鸿蒙 dev HAP 有实际构建和 SDK 验签记录。iOS 生产签名包、传统 uni-app Android 及其他生产签名包尚未完成实包验收；安装和命令检查不能替代实际构建结果。验证详情见 [VERIFICATION.md](VERIFICATION.md)。
