# 验证记录

直接读取项目 config.yaml（本轮）：

- 环境绑定允许源与目标使用同一 JSON/YAML 文件，要求格式一致、字段路径不相同且不互相包含；同时识别同一物理文件的硬链接，防止覆盖引用源。
- nanfang packaging 直接引用 config.yaml 的 buildEnvironments.dev/prod，写入暂存副本 environment。项目原有 YAML 配置约束保持不变；入口继续调用 readProjectConfig 校验，但不再生成环境 JSON。
- 移除 common/build-environments.json 生成函数、入口调用、监视排除项及已生成的适配文件；同步项目测试和说明。
- uni-pack 完整回归 126 项通过；nanfang app-config 相关 3 项测试通过。新增覆盖同文件 YAML/JSON、生效值及注释保留、源字段变化、字段重叠/格式冲突与硬链接。
- nanfang check 和包装入口 dev dry-run 通过；prod/dev 暂存副本真实运行 compilerAssets，APP_ENV 与 config.yaml 对应字段一致。原始 YAML、common/config.uts、common/environment.uts 比对未改变，无中间 JSON 再生成。
- 未重新构建完整 APK/HAP/IPA；校验范围为配置与资源生成流程。


显式环境引用（本轮）：

- 新增 environmentBinding：按项目显式声明的文件、导出变量和字段读取业务环境值，支持 JSON/JSON5、YAML 和单一静态字面量模块；不维护业务环境名称映射、不执行项目模块。
- 只覆盖暂存配置，归档前核对引用源、目标字段与生成模块；配置失效、越界/符号链接、缺少字段或校验不一致时失败。引用失效在获取构建锁前拦截，失败构建保留原产物。
- check/dry-run 与批次/产物报告包含业务环境和引用信息；新增 YAML 运行依赖并锁定版本。
- 完整 npm test：123 项通过，0 失败。包含显式引用、任意变量/字段名称、多种源格式、暂存隔离、编译钩子不一致拦截、报告与锁清理测试。
- nanfang packaging 已配置现有环境文件的显式引用；全目标 prod check、Android/鸿蒙 prod dry-run 通过。
- 对 nanfang 分别创建 prod/dev 暂存工程，实际运行现有 compilerAssets 资源准备钩子：分别生成 production/testing 的 APP_ENV，与资源元数据及所引用配置一致。原项目 config.yaml、环境入口及环境源文件逐字比对未变。
- 本轮未重新构建完整 APK/HAP/IPA，未验证设备上的最终网络请求；编译后检查针对源配置与生成模块，不等于二进制接口审计。


2026-12-17（通用 iOS 自动准备与模拟器实包）：

- 工具中新增蒸汽模式 iOS SDK 能力解析、同级原生工程生成/复用、管理文件摘要保护；通用实现不包含测试业务名称、AppID 或绝对路径。
- SDK 路径来自机器环境；业务标识、渠道、版本、签名引用来自 packaging/ 与 manifest。资源和原生模块在隔离的暂存副本中构建，不改写共享 SDK。
- dev 默认模拟器 APP；prod 使用手动签名归档并导出 IPA，增加描述文件/证书检查及最终 IPA 信息和动态库依赖校验。
- 修复实测发现的 framework 安装名错误、静态库重复链接和 SDK 启动 AppID 缺失；增加回归保护。
- 在 Xcode 27.3、已有 iOS 18.6 模拟器与本机蒸汽 SDK 上，测试业务完成真实资源导出、自动生成同级工程、模块与主应用编译、产物验证、模拟器安装启动，业务页面显示正常。
- Node.js 24.18.0 与本机 Node.js 20.20.2 均通过 111 项回归测试，其中 15 项新增 iOS 测试；最低版本 20.19.0 继续由 CI 矩阵验证。
- 首版自动集成支持基础模块与常用无额外注册规则模块；未知模块、第三方 UTS 插件、Pods/SPM 和应用扩展需自行集成的原生工程。
- 生产 IPA 尚未实包验收：测试项目未配置 iOS 发布签名。没有提交、推送或发布。

2026-12-15（项目内安装与 GitHub Release 草稿）：

- 默认文档改为在业务项目安装固定版本的预编译 Release tgz，通过 npm exec --no 调用；包名、0.3.0 版本和 private: true 保持不变，SDK/packaging 边界不变。
- 新增 macOS CI，Node.js 20.19.0/24 测试矩阵；v* 标签校验包和锁文件版本后打包，独立安装验收通过后才创建草稿并上传 tgz/SHA-256。
- 发布脚本用认证的分页列表识别草稿，拒绝歧义、不同提交和已发布记录；重跑只刷新同一提交的草稿资产，上传前再次确认仍为草稿。API 用模拟请求测试，没有向 GitHub 创建/修改 Release。
- 独立验收真实执行 npm install -D tgz 与离线 npm ci，在两个项目中验证本地 CLI、模板/schema、配置检查、预览、模拟 Web 构建及跨项目停止隔离。测试 PATH 排除全局 uni-pack，安装树不包含 TypeScript 或工具源码；安装和恢复均未改写已有 packaging。
- 官方 Node.js 20.19.0 二进制通过 SHA-256 校验；Node.js 20.19.0 和 24.18.0 均完整通过 96 项回归测试。最终 63 文件分发包完成真实 npm 安装验收，并生成本地 SHA-256 校验文件。
- 工作流 YAML、矩阵、权限边界及 shell 语法检查通过；README/GUIDE shell 示例与本地链接检查通过。
- 未更改仓库可见性、提交推送、推送标签或发布 Release。公开链接和 GitHub Actions 实际运行须在维护者公开仓库并推送后验证；没有执行原生实包构建。

2026-12-14（新电脑安装教程与示例核验）：

- README 改为新 Mac 从获取源码、构建注册 CLI、配置机器环境、准备 SDK 到接入业务项目、开发/生产构建及维护分发的完整教程。
- 明确普通 git diff 不显示未跟踪源码，仓库 .gitignore 也需提交；dist、依赖、SDK 和本机签名材料不提交。
- 核验教程时发现 Android 签名密码变量被工具链前缀规则误拦；改为保留具体 Android 工具路径变量，允许标准 ANDROID_STORE_PASSWORD / ANDROID_KEY_PASSWORD，增加生成模板回归。
- 87 项测试通过。README 全部 shell 示例语法、本地链接及 JSON 配置检查通过；临时业务项目用教程原样配置完成 init/platforms/check 和 dev/prod dry-run。
- 本轮没有克隆远端、提交推送源码、修改用户 shell 配置或执行真实业务构建。

2026-12-14（npm 命令收紧）：

- 手动维护入口仅 build/test；业务操作仍统一使用 uni-pack，SDK 安装使用 uni-pack-setup-android。
- build 移入 scripts/build.mjs，拒绝业务参数；先在临时目录编译，编译失败保留现有 dist，成功后替换以清理旧输出。
- prepack 自动执行完整 npm test；门禁日志走 stderr，npm pack --json 的 stdout 保持可解析。
- package.json 标记 private，禁止发布到 npm registry；本地 tgz 分发保留。没有 prepare/postinstall 自动编译，源码安装需先显式 build/test。
- 分发脚本改为四个 Python 文件的白名单，维护用 build.mjs 不进入运行包。
- 86 项回归测试通过；另验证编译失败保留旧 dist、业务参数拒绝、打包门禁与纯 JSON 输出。分发包仅安装运行依赖且无 TypeScript 时，version/init/check 均通过。

2026-12-14（0.3.0 SDK 通用适配）：

- 删除工具内固定的编译器/SDK 版本表、Android API、Gradle 插件版本、运行时 AAR 清单和入口类；从完整 SDK 的 Groovy 原生示例读取。
- SDK 路径优先 UNIPACK_DCLOUD_ANDROID_SDK；保留旧 VAPOR 路径别名及按项目版本定位目录的约定，不根据目录名判定 SDK 真实版本。
- 自动校验 SDK 声明的 API、Java 和 Gradle 要求；Build Tools 动态选择并用于构建及验包。未知结构、通配符 AAR、歧义示例、缺失依赖和无法识别的原生模块依赖均会报错。
- 自动适配只复制构建资源，不复制 SDK 示例代码/业务 assets；SDK 本身只读。JDK 发现参数写入暂存工程，不再写共享 Gradle 用户配置。
- 安装器改为显式本地归档与 sdkmanager 软件包，不包含固定下载地址或版本；完整保留 SDK 示例和版本目录。
- 构建报告记录 Android 原生工程来源、API/Java/Gradle 要求、运行时清单与模板 SHA-256。
- 86 项自动化测试通过，覆盖两套不同 API/Java/Gradle/编译器版本的模拟 SDK、版本目录、动态 Build Tools、Gradle 版本不匹配和通用归档安装。
- 本机真实 SDK 已识别为 API 36、Java 17、Gradle 9.2.1；SDK 生成工程和正式构建注入脚本通过 Gradle tasks 离线配置检查。检查使用已有镜像仓库缓存；初次仅使用官方仓库时缺少对应缓存，不能据此认定离线依赖齐全。
- 0.3.0 分发包包含 63 个文件；解压迁移后 init/check/Web dry-run 和真实 SDK 工程适配均通过。分发包未包含旧固定 Gradle 模板、下载脚本、本机配置、证书或缓存。
- 未执行完整 APK 编译、真实签名或设备安装；当前自动适配范围为可识别的 Groovy SDK 示例，其余结构使用 nativeProject。

2026-12-14（旧配置与多余配置清理）：

- 工具仓库未发现活动业务 pack.config.json、pack.local.json、密码文件或证书；保留 schema、lockfile 和模板作为工具资源。
- 删除旧 Python 转发命令与 adapters/harmony 源码兼容入口；实际 Android 解压安装逻辑独立为 install_android_tools.py。
- 删除未使用的 UNIPACK_PYTHON、UNIPACK_ZIP 配置和重复 keyAlias 字段，签名别名统一为 alias。
- 版本号从 package.json 读取，schema 校验器在进程内复用；编译先清理 dist，避免残留已删除的模块。
- init 只生成 Android/Web，demo/release 默认签名只作用于 Android；跨平台误用字段、iOS 原生路径越界和 project/workspace 同时配置会报错。
- 仅解析所选平台的工具链环境，Web 构建不受 Android/iOS/鸿蒙的无效路径影响。
- 79 项自动化测试全部通过；清理后的 66 文件分发包解压迁移后，init/check/Web dry-run 通过，旧入口和本机配置未混入。
- Python 与环境变量示例语法检查通过。没有下载 SDK 或重跑真实原生安装包，既有实包验证范围仍见下文历史记录。

2026-12-14（0.2.0 配置边界调整）：

- 工具链路径只读机器环境变量，不再读取项目 tools 配置或固定机器目录。
- packaging/ 是唯一配置入口；根目录旧配置明确提示迁移。
- 本机签名 schema 拒绝未知字段、非法类型和密码变量名；密码文件只允许声明签名引用的变量。
- 密码按项目上下文隔离，终端同名变量优先；子进程注入和日志脱敏通过测试。
- 覆盖配置/项目路径越界、符号链接、保留目录、SDK 安装器与 CLI 路径一致性。
- 75 项自动化测试全部通过（在允许本机进程查询的环境运行，包括停止构建与跨项目保护）。
- 0.2.0 分发包包含 71 个文件；解压迁移后，在无 UNIPACK_* 配置的临时项目中通过 init、check 和 Web dry-run，根目录旧配置被拒绝。
- 分发包包含两份 schema、环境变量示例和共享路径解析模块，未混入本机配置、密码文件、证书或 Python 缓存。
- 本轮不下载 SDK、不运行真实原生签名构建，不能据此认定 Android/iOS/鸿蒙实包已验收。

2026-12-09（迁移前业务工程历史记录）：

- 62 项打包回归测试及计时器业务检查通过。
- 已完成代码职责拆分及报告/状态类型整理；62 项原有回归测试和业务检查通过，49 个迁移/基础函数的 JavaScript AST 对比一致。
- 已验证 dev/prod 环境校验、项目配置继承、命名规则、北京时间和覆盖保护。
- 已用真实子进程验证实时日志、静默心跳、分块密码脱敏、超时及同进程组清理。
- all:stop 已验证正常/暂停构建、失效构建与停止锁、PID 复用和跨项目保护、5 秒后强制停止、锁更新保护。
- CLI 的 SIGINT / SIGTERM、准备阶段取消、构建锁释放及旧产物保留通过回归测试。
- Android 及鸿蒙生产配置预检通过；此前已重新构建鸿蒙 dev；Android 证书匹配和鸿蒙 APP 验签仍需实际生产包验收。
- 最近一次鸿蒙 dev HAP 已实际构建并通过 SDK 签名验证，包名 `com.dndc.demo.alpha`，约 65 秒；尚未安装到真机。
- 已修复终端 Node 自动调试注入导致 Hvigor/ArkTS 工作线程停滞；构建子进程隔离 IDE 调试变量，保留内存参数与正常预加载。
- Android/Web/小程序存在历史构建验证，不代表本次已重新构建。
- iOS、传统 uni-app Android 和生产签名包尚未完成实包验收。

本次结构整理未重新构建原生安装包；上面的鸿蒙实包记录来自最近一次修复验证。

具体产物以 `build-report.json` 为准；历史产物不会自动重命名。
