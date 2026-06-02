const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

let CONFIG_PATH;
let mainWindow;
let watcher;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'Chat Viewer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile('index.html');
  mainWindow.setMenuBarVisibility(false);
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

function writeConfig(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
}

function extractMetaFromFile(filePath) {
  const stat = fs.statSync(filePath);
  const fileName = path.basename(filePath, path.extname(filePath));
  let title = fileName;
  let firstTimestamp = null;

  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(8192);
    const bytesRead = fs.readSync(fd, buf, 0, 8192, 0);
    fs.closeSync(fd);

    const chunk = buf.toString('utf-8', 0, bytesRead);
    const lines = chunk.split('\n');

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed);
        if (entry.timestamp && !firstTimestamp) {
          firstTimestamp = entry.timestamp;
        }
        if (entry.type === 'user' && entry.message?.content) {
          const content = entry.message.content;
          let text = '';
          if (typeof content === 'string') {
            text = content.trim();
          } else if (Array.isArray(content)) {
            for (const block of content) {
              if (block.type === 'text' && block.text) {
                const t = block.text.trim();
                if (t && !t.startsWith('<local-command') && !t.startsWith('<ide_') && !t.startsWith('<system-reminder')) {
                  text = t;
                  break;
                }
              }
            }
          }
          if (text) {
            title = text.length > 60 ? text.substring(0, 57) + '...' : text;
            break;
          }
        }
      } catch {}
    }
  } catch {}

  return {
    filePath,
    fileName,
    title,
    size: stat.size,
    mtime: stat.mtimeMs,
    rawTs: firstTimestamp ? new Date(firstTimestamp).getTime() : stat.mtimeMs
  };
}

function scanDirectory(dirPath) {
  const results = [];
  try {
    const files = fs.readdirSync(dirPath);
    for (const file of files) {
      if (!file.endsWith('.jsonl') && !file.endsWith('.json')) continue;
      const fullPath = path.join(dirPath, file);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size < 50) continue;
      results.push(extractMetaFromFile(fullPath));
    }
  } catch (err) {
    console.error('Scan error:', err);
  }
  return results;
}

function startWatching(dirPath) {
  if (watcher) {
    watcher.close();
    watcher = null;
  }

  try {
    const chokidar = require('chokidar');
    watcher = chokidar.watch(path.join(dirPath, '*.jsonl'), {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 1000 }
    });

    watcher.on('add', filePath => {
      const meta = extractMetaFromFile(filePath);
      mainWindow?.webContents.send('file-added', meta);
    });
    watcher.on('change', filePath => {
      const meta = extractMetaFromFile(filePath);
      mainWindow?.webContents.send('file-changed', meta);
    });
    watcher.on('unlink', filePath => {
      mainWindow?.webContents.send('file-removed', filePath);
    });
  } catch (err) {
    console.warn('File watching not available:', err.message);
  }
}

function registerIpcHandlers() {
  ipcMain.handle('get-config', () => readConfig());

  ipcMain.handle('set-config', (_, config) => {
    writeConfig(config);
  });

  ipcMain.handle('select-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: '选择对话文件目录'
    });
    if (result.canceled) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('scan-directory', (_, dirPath) => {
    const files = scanDirectory(dirPath);
    startWatching(dirPath);
    return files;
  });

  ipcMain.handle('load-conversation', (_, filePath) => {
    return fs.readFileSync(filePath, 'utf-8');
  });

  ipcMain.handle('save-file', async (_, { content, defaultName }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: defaultName,
      filters: [{ name: 'HTML', extensions: ['html'] }]
    });
    if (result.canceled) return false;
    fs.writeFileSync(result.filePath, content, 'utf-8');
    return true;
  });
}

app.whenReady().then(() => {
  CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');
  registerIpcHandlers();
  createWindow();
});

app.on('window-all-closed', () => {
  if (watcher) watcher.close();
  app.quit();
});
