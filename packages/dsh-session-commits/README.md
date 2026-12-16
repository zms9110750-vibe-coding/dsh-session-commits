# dsh-session-commits

一个 DeepSeek Harness 插件包。规划行为是在每轮正常结束时把会话当前工作区提交到以 `SessionId` 命名的孤立 Git 备份分支，不切换或修改用户正在使用的分支、`HEAD`、index 与工作区。

Host 侧已包含轮次生命周期、仓库发现、孤立备份提交、体积统计、失败/体积提示和 `sessionCommitsConfig` 验证 Remote；客户端配置页仍为占位，将在后续 Client 任务实现。共享字段、占位与 Remote 契约位于 `src/shared/config.ts`。

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build
```

构建产物为 `lib/index.mjs` 与 `lib/client.js`；`lib/`、`build-tmp/`、`node_modules/` 不提交。
