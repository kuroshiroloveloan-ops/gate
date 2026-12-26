const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  dialog,
  ipcMain,
  shell,
} = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

const APP_ID = "com.gatecontrol.desktop";
const APP_TITLE = "Kiểm Soát Xe Ra Vào Cổng";

app.setAppUserModelId(APP_ID);

let mainWindow = null;
let serverProcess = null;
let serverPort = null;
let isQuitting = false;

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function getIconPath() {
  const candidates = [
    path.join(process.resourcesPath || "", "standalone", "public", "icon-512.png"),
    path.join(__dirname, "..", "build", "icon.ico"),
    path.join(__dirname, "..", "public", "icon-512.png"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || undefined;
}

function resolveStandaloneDir() {
  const candidates = [
    path.join(process.resourcesPath || "", "standalone"),
    path.join(__dirname, "..", "desktop-bundle", "standalone"),
    path.join(__dirname, "..", ".next", "standalone"),
  ];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "server.js"))) {
      return dir;
    }
  }
  return null;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function waitForServerReady(url, timeoutMs = 25000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`Server trả về mã HTTP ${res.statusCode}`));
        } else {
          setTimeout(check, 120);
        }
      });

      req.on("error", () => {
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error("Quá thời gian chờ khởi động máy chủ nội bộ."));
        } else {
          setTimeout(check, 120);
        }
      });

      req.setTimeout(1500, () => {
        req.destroy();
      });
    };

    check();
  });
}

async function startEmbeddedNextServer() {
  const standaloneDir = resolveStandaloneDir();
  if (!standaloneDir) {
    throw new Error(
      "Không tìm thấy gói giao diện standalone (server.js). Vui lòng đóng gói lại ứng dụng."
    );
  }

  const port = await findFreePort();
  serverPort = port;

  const runnerCandidates = [
    path.join(standaloneDir, "server-runner.js"),
    path.join(__dirname, "server-runner.js"),
    path.join(standaloneDir, "server.js"),
  ];
  const entryScript = runnerCandidates.find((p) => fs.existsSync(p));

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_APP_URL:
      process.env.NEXT_PUBLIC_APP_URL || "https://gate-kappa-two.vercel.app",
  };

  let stderrLogs = "";
  serverProcess = spawn(process.execPath, [entryScript], {
    cwd: standaloneDir,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });

  serverProcess.stderr.on("data", (chunk) => {
    stderrLogs += chunk.toString();
    if (stderrLogs.length > 4000) {
      stderrLogs = stderrLogs.slice(-4000);
    }
  });

  serverProcess.on("exit", (code) => {
    if (!isQuitting && code !== 0 && code !== null) {
      console.error("Embedded Next.js server exited unexpectedly:", code, stderrLogs);
    }
  });

  const localUrl = `http://127.0.0.1:${port}`;
  await waitForServerReady(localUrl);
  return localUrl;
}

function stopEmbeddedNextServer() {
  if (!serverProcess) return;
  try {
    if (serverProcess.stdin && !serverProcess.stdin.destroyed) {
      serverProcess.stdin.end();
    }
    serverProcess.kill();
  } catch {
    // ignore
  }
  serverProcess = null;
}

function setupMenu() {
  const template = [
    {
      label: "Hệ thống",
      submenu: [
        {
          label: "Làm mới dữ liệu (F5)",
          accelerator: "F5",
          click: () => {
            if (mainWindow) mainWindow.webContents.reload();
          },
        },
        {
          label: "Tải lại trang (Ctrl+R)",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            if (mainWindow) mainWindow.webContents.reload();
          },
        },
        { type: "separator" },
        {
          label: "Phóng to chữ",
          accelerator: "CmdOrCtrl+Plus",
          role: "zoomIn",
        },
        {
          label: "Thu nhỏ chữ",
          accelerator: "CmdOrCtrl+-",
          role: "zoomOut",
        },
        {
          label: "Cỡ chữ mặc định",
          accelerator: "CmdOrCtrl+0",
          role: "resetZoom",
        },
        {
          label: "Toàn màn hình (F11)",
          accelerator: "F11",
          role: "togglefullscreen",
        },
        { type: "separator" },
        {
          label: "Công cụ kiểm tra (DevTools)",
          accelerator: "CmdOrCtrl+Shift+I",
          role: "toggleDevTools",
        },
        { type: "separator" },
        {
          label: "Thoát phần mềm",
          accelerator: "Alt+F4",
          role: "quit",
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    width: 1340,
    height: 860,
    minWidth: 380,
    minHeight: 600,
    backgroundColor: "#0f172a",
    icon: getIconPath(),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow) return;
    mainWindow.maximize();
    mainWindow.show();
  });

  // Đảm bảo focus bàn phím luôn hoạt động mượt trên các ô nhập liệu sau khi đóng hộp thoại
  mainWindow.on("focus", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.focus();
    }
  });

  // Mở liên kết ngoài (ảnh gốc Supabase, tel:, v.v.) bằng trình duyệt mặc định của Windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (serverPort && url.startsWith(`http://127.0.0.1:${serverPort}`)) {
      return { action: "allow" };
    }
    shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(__dirname, "splash.html"));
  return mainWindow;
}

ipcMain.handle("gate:version", () => app.getVersion());

ipcMain.handle("gate:notify", (_event, payload = {}) => {
  try {
    if (Notification.isSupported()) {
      const notif = new Notification({
        title: payload.title || APP_TITLE,
        body: payload.body || "Có cập nhật phiếu xe mới cần xử lý.",
        icon: getIconPath(),
      });
      notif.on("click", () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });
      notif.show();
    }
    if (mainWindow && !mainWindow.isFocused()) {
      mainWindow.flashFrame(true);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

if (gotTheLock) {
  app.whenReady().then(async () => {
    setupMenu();
    const win = createMainWindow();

    try {
      const localUrl = await startEmbeddedNextServer();
      if (win && !win.isDestroyed()) {
        await win.loadURL(localUrl);
      }
    } catch (err) {
      dialog.showErrorBox(
        "Không thể khởi động phần mềm",
        `Đã xảy ra lỗi khi khởi tạo máy chủ nội bộ:\n${err.message}`
      );
      app.quit();
    }
  });

  app.on("before-quit", () => {
    isQuitting = true;
    stopEmbeddedNextServer();
  });

  app.on("window-all-closed", () => {
    isQuitting = true;
    stopEmbeddedNextServer();
    app.quit();
  });
}
