# Claude Chat Viewer · 桌面版

把 Claude Code 存在本地的对话记录（一堆 `.jsonl` 文件）变成一个**能浏览、能搜索、能导出**的桌面应用。

选一个文件夹，它会自动加载里面所有对话、列在侧边栏，并实时监听新产生的对话——你边用 Claude Code，它边更新。

> 这是 **Electron 桌面版**。如果你只想要一个免安装、拖拽文件即用的网页版，见 [Claude Chat Viewer 网页版](https://github.com/Erica-0371/conversion-tools)（功能类似，形态不同）。

## 功能

- 📁 **选目录批量加载** —— 指定对话文件目录，自动扫描所有 `.jsonl` / `.json`
- 🔍 **全文搜索** —— 在所有对话内容里搜关键词（后台 Worker 建索引，不卡界面）
- 🗂 **排序** —— 按最新 / 最早 / 名称排列
- 👀 **阅读友好** —— 消息按角色分色，自动用第一句话作为对话标题
- 🔄 **实时监听** —— 目录里新增 / 修改 / 删除文件，列表自动同步
- 📤 **导出 HTML** —— 把任意一条对话导出成独立网页，方便分享或归档

## 安装与运行

需要先装 [Node.js](https://nodejs.org/) 18+。

```bash
# 1. 克隆仓库
git clone https://github.com/Erica-0371/Claude-Chat-Viewer-Desktop.git
cd Claude-Chat-Viewer-Desktop

# 2. 安装依赖
npm install

# 3. 启动
npm start
```

Windows 用户也可以直接双击 `start.vbs` 静默启动（无命令行窗口）。

## 怎么用

1. 启动后点「选择目录」
2. 选中存放 Claude Code 对话记录的文件夹
   - 通常在用户目录下的 `.claude/projects/<你的项目>/`
   - Windows：`C:\Users\你的用户名\.claude\projects\...`
   - macOS / Linux：`~/.claude/projects/...`
3. 左侧出现对话列表，点任意一条即可阅读
4. 顶部搜索框可全文检索；选中对话后点「导出 HTML」可保存为网页

## 说明

- **纯本地运行**：所有对话文件只在你电脑上读取，不联网、不上传
- 配置（上次打开的目录等）保存在系统的应用数据目录，不写进项目文件夹
- 仅读取 `.jsonl` / `.json` 文件，不会修改你的原始对话记录

## 技术栈

- [Electron](https://www.electronjs.org/) —— 桌面应用框架
- [chokidar](https://github.com/paulmillr/chokidar) —— 文件目录监听

## License

[MIT](LICENSE)
