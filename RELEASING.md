# 发布流程

所有发布都在本地完成，不再依赖 GitHub Actions。

## 发布

```bash
scripts/release --check
scripts/release 0.0.33 --dry-run
scripts/release 0.0.33
```

版本来源：`package.json` 与 `package-lock.json`。版本不一致时：

```bash
scripts/release 0.0.33 --bump
```

## 脚本步骤

1. 预检工作区、分支、远端同步、tag 和工具链。
2. 安装依赖。
3. 执行 `npm run verify` 和 picomatch 安全检查。
4. 更新版本文件并提交 `chore(release): vX.Y.Z`。
5. 构建 Chrome/Firefox 扩展，生成 `extension-chrome.zip`、`extension-firefox.zip`。
6. 生成 `latest.json`、`SHA256SUMS`、`release-manifest.json`、`RELEASE_NOTES.md`。
7. 打 tag、推送、创建 draft release、校验资产后正式发布。

## 产物

- `extension-chrome.zip`
- `extension-firefox.zip`
- `latest.json`
- `SHA256SUMS`、`release-manifest.json`、`RELEASE_NOTES.md`

## 常用选项

```bash
scripts/release 0.0.33 --build-only --skip-tests
scripts/release 0.0.33 --resume
```

已发布版本不可覆盖或删除；失败时发新的补丁版本。
