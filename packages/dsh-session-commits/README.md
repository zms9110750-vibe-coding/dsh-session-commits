# dsh-session-commits

一个 DeepSeek Harness 插件包。规划行为是在每轮正常结束时把会话当前工作区提交到以 `SessionId` 命名的孤立 Git 备份分支，不切换或修改用户正在使用的分支、`HEAD`、index 与工作区。

当前提交只包含共同包骨架与配置契约：包入口、构建/测试配置、`Config` schema、Host/Client 可编译占位、共享字段/占位/Remote 契约。仓库扫描、提交、失败提示和配置页将分别在后续 Host/Client 任务中实现。

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build
```

构建产物为 `lib/index.mjs` 与 `lib/client.js`；`lib/`、`build-tmp/`、`node_modules/` 不提交。
