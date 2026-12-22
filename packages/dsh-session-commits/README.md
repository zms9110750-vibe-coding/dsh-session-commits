# dsh-session-commits

DeepSeek Harness 插件。每轮正常对话结束时，把会话工作区的 Git 快照提交到以会话 `SessionId` 命名的孤立备份分支，不切换当前分支，不修改用户正在使用的 `HEAD`、index 或工作区。

## 安装

```sh
npm install
npm run build
```

然后在 DSH 的插件页使用「添加插件」，把 `packages/dsh-session-commits` 目录安装到目标 profile；也可以执行：

```sh
dsh plugin --profile <profile> add <本目录绝对路径>
```

正式 GitHub Release 也附带可直接安装的 tarball。`lib/` 不随仓库提交，因此从源码安装前必须先构建。

## 行为

- 每轮开始时捕获当前工作目录并异步扫描 Git 仓库；正常结束时用轮次开始时捕获的仓库集合提交。
- 支持主会话和子会话；每个会话使用自己的 `SessionId` 分支。
- 仓库发现覆盖祖先仓库子树、向下找到的子仓库、嵌套仓库和子模块；不因 `node_modules` 或隐藏目录跳过（`.git` 元数据目录本身不向下扫描）。
- 每条备份提交以提交时当前使用分支的最新提交树为底，叠加本轮工作区范围；备份分支是孤立分支，第一条提交无父，之后父提交是上一个备份提交。不合并、不变基。
- 第一次备份直接提交；之后先只读检查工作区是否相对上一备份有变化，没有变化则跳过以节省空间。
- 备份失败时通过 `agent.inject` 给模型注入提示；子会话失败还会另外通知活着的父代理。每个会话每轮各自的失败提示最多一条，不合并父子通知。
- 一次备份相对基准的新增 Git 对象超过 5 MB 时，给该会话模型注入体积提示，不阻止备份。第一次备份的基准是当前使用分支最新提交，之后是上一备份提交。
- 不提供模型工具，不自动 push、合并或清理备份分支；查看与恢复使用普通 Git 命令。

## 配置

在 DSH 的插件行配置页填写四个字段：

- **作者名**：留空时使用 `dsh-session-commits`。
- **作者邮箱**：留空时使用 `dsh-session-commits@localhost`。
- **预设提交信息**：留空时使用 `dsh-session-commits: {sessionId} turn {turn}`；支持 `{sessionId}`、`{turn}`、`{branch}`，未知变量按字面保留。
- **Git 程序路径**：留空时使用环境变量 PATH 中的 git。

作者名/邮箱和 Git 程序路径由 Host 校验；非法值在输入框冒红且不会保存。刷新配置页后恢复为上一次成功保存的值。

## Git 程序

优先使用环境变量 PATH 中的可用 git；没有时使用配置页填写的 Git 程序路径。两者都没有可用 git 时插件后台备份功能不生效（不扫描、不提交、不注入提示），配置页仍可使用。不内置 git，不修改 PATH。

## 发版

仓库的 CI 与发布调用组织共享工作流（`zms9110750-vibe-coding/.github` 的 `pipeline.yml`），本仓库按组织 [`workflow-templates`](https://github.com/zms9110750-vibe-coding/.github/tree/main/workflow-templates) 生成 `ci`、`dev`、`pre`、`rc` 四个调用方 workflow。

- `ci`：PR 上由 `compile-check` 与 `test` 检查；PR 合并后运行 `ci` 阶段，上传 Actions artifact（保留 90 天）。
- `dev`：合并带版本作用对象的 PR 后创建 dev 预览 Release。
- `pre`：关闭带版本作用对象且里程碑进度已满的 issue 后创建 pre 预览 Release；由 PR 关闭的 issue 同样通过 issue 关闭事件触发。
- `rc`：关闭里程碑后，按里程碑名字创建 rc 预览 Release 和正式版草稿 Release；正式版只能从草稿手动发布。

版本作用对象是里程碑名字或版本 label 名字，可以是 `SemVer`、`release` 或有效版本字符串（例如 `0.1.0`）。`SemVer` 和 `release` 按项目独立发布，发布前会与已发布 Release 的产物比较，产物相同则不创建 tag 或 Release。完整规则见组织仓库的 [版本](https://github.com/zms9110750-vibe-coding/.github/blob/main/docs/版本.md) 与 [触发与发布](https://github.com/zms9110750-vibe-coding/.github/blob/main/docs/触发与发布.md)。

仓库管理员应把 `compile-check` 设为 PR 的必需检查；`test` 独立运行，是否阻止合并不由共享工作流决定，而取决于仓库规则集。共享工作流无法修改仓库设置。

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build
```

构建产物为 `lib/index.mjs` 与 `lib/client.js`；`lib/`、`build-tmp/`、`node_modules/` 不提交。
