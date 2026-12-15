# 打包配置入口

需要手动维护的打包内容统一放在本目录：

- `pack.config.json`：平台、渠道、dev/prod、编译器版本、输出目录及应用信息覆盖项，可提交。
- `pack.local.example.json`：本机配置参考，可提交；复制为 `pack.local.json`，只填写证书路径、别名和密码变量名，禁止 tools 字段。
- `pack.signing.env.example`：密码变量参考，可提交；复制为 `pack.signing.env`，填写实际密码。
- `cert/`：Android keystore、鸿蒙 dev/prod 证书和 Profile、其他平台签名文件。

`pack.local.json`、`pack.signing.env`、`cert/` 不提交；整个 packaging/ 不进入编译暂存工程和工具分发包。

配置中的相对路径以业务项目根目录为准，例如 `packaging/cert/Android/release.keystore`。`*PasswordEnv` 填变量名，实际密码放在 `pack.signing.env`；终端同名变量优先。

应用名称、包名、AppID 和版本默认读取项目 manifest.json；仅渠道或环境需要差异时在打包配置覆盖。不需要重复声明。

首次配置：复制本机配置与密码示例 → 放入签名材料 → 配置路径和 signing 引用 → 执行 check → 对应平台 doctor → build --dry-run → build。

默认使用项目内的 CLI：npm exec --no -- uni-pack check。无需全局安装，版本由项目锁文件固定，详细用法见工具包 GUIDE.md。

构建默认显示实时日志、当前目标/步骤与每 10 秒状态提示。使用 `--timeout 秒` / `--heartbeat 秒` 调整命令超时与提示间隔；Ctrl+C 会保存日志并清理构建锁。

从其他终端执行 `npm exec --no -- uni-pack stop --project 项目路径`，停止对应项目所有平台构建并清理构建锁。

工具链只通过终端环境变量配置，参考工具包 templates/toolchain.env.example；本目录和密码文件不能配置工具链。密码文件只允许声明 signing 引用的变量，不修改进程全局环境。

本目录是唯一配置入口，项目根目录的旧配置必须迁移并删除。配置字段采用白名单，保留构建标识 ENV/PLATFORM/CHANNEL 不得被 vars 覆盖。sourceDir/outputDir 必须是项目相对路径，不能指向保留目录或通过软链接越界；packaging/ 必须是实际目录，配置文件不能链接到目录外。
