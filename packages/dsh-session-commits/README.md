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

仓库使用 GitHub Actions 的 `ci`、`dev`、`pre`、`rc` 四个工作流；版本号来自 GitHub milestone 标题，格式必须为 `X.Y.Z`。

| 阶段 | 触发条件 | 发布 tag | GitHub 产物 |
|---|---|---|---|
| CI | push 到 `master`、PR | 无 | Actions artifact `dsh-session-commits-ci-<run_number>`，保留 30 天 |
| dev | 带 milestone 的 PR 合并 | `vX.Y.Z-dev.N` | prerelease + dev tarball |
| pre | issue 关闭且其 milestone 全部完成 | `vX.Y.Z-pre.N` | prerelease + pre tarball |
| rc | milestone 关闭 | `vX.Y.Z-rc.N` | rc prerelease + 正式版草稿 Release `vX.Y.Z` |

- 发布工作流只做构建和打包，测试由 CI 负责。
- 草稿 Release 会自动维护变更说明和附件；确认后手动发布该草稿，才会生成正式 tag `vX.Y.Z`。
- 草稿 tarball 使用 `package.json` 当前声明的版本；`package.json` 版本与 milestone 不一致时 rc 流程会给出 warning。正式发布前请把 `package.json` 版本改成对应的 `X.Y.Z`。
- 同一个 commit 重复触发会跳过；发布工作流按仓库串行。

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build
```

构建产物为 `lib/index.mjs` 与 `lib/client.js`；`lib/`、`build-tmp/`、`node_modules/` 不提交。
