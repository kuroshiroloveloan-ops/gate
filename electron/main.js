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
const https = require("https");
const net = require("net");
const os = require("os");
const path = require("path");

const APP_ID = "com.gatecontrol.desktop";
const APP_TITLE = "Kiểm Soát Xe Ra Vào Cổng";
const GITHUB_REPO = "kuroshiroloveloan-ops/gate";
const PREFERRED_PORTS = [19527, 19528, 19529, 0];

app.setAppUserModelId(APP_ID);

let mainWindow = null;
let serverProcess = null;
let serverPort = null;
let isQuitting = false;
let activeDownloadAbort = null;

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

function getPrefsFilePath() {
  return path.join(app.getPath("userData"), "user-preferences.json");
}

function readPersistedPrefs() {
  try {
    const filePath = getPrefsFilePath();
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writePersistedPrefs(patch) {
  try {
    const filePath = getPrefsFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const current = readPersistedPrefs();
    const merged = { ...current, ...(patch && typeof patch === "object" ? patch : {}) };
    fs.writeFileSync(filePath, JSON.stringify(merged, null, 2), "utf8");
    return merged;
  } catch {
    return {};
  }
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

function tryListenPort(candidatePort) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(candidatePort, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function findPreferredPort() {
  for (const candidate of PREFERRED_PORTS) {
    try {
      const port = await tryListenPort(candidate);
      if (port > 0) return port;
    } catch {
      // Thử cổng tiếp theo nếu cổng ưu tiên đang bận
    }
  }
  return tryListenPort(0);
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

  const port = await findPreferredPort();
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

// ======================= SELF-UPDATE ENGINE (GITHUB RELEASES) =======================

function normalizeVersion(ver) {
  return String(ver || "0.0.0")
    .trim()
    .replace(/^v/i, "");
}

function compareSemver(verA, verB) {
  const partsA = normalizeVersion(verA)
    .split(/[.-]/)
    .map((n) => parseInt(n, 10) || 0);
  const partsB = normalizeVersion(verB)
    .split(/[.-]/)
    .map((n) => parseInt(n, 10) || 0);
  const maxLen = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < maxLen; i++) {
    const a = partsA[i] || 0;
    const b = partsB[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

function fetchJsonHttps(url, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 6) {
      reject(new Error("Quá nhiều chuyển hướng khi kiểm tra bản cập nhật."));
      return;
    }

    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": "GateControl-Desktop-Updater",
          Accept: "application/vnd.github+json",
          "Cache-Control": "no-cache",
        },
      },
      (res) => {
        if (
          res.statusCode &&
          [301, 302, 303, 307, 308].includes(res.statusCode) &&
          res.headers.location
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          resolve(fetchJsonHttps(nextUrl, redirectCount + 1));
          return;
        }

        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(
              new Error(`Không thể kiểm tra GitHub Releases (HTTP ${res.statusCode || 0}).`)
            );
            return;
          }
          try {
            resolve(JSON.parse(raw));
          } catch (err) {
            reject(new Error("Dữ liệu phản hồi từ GitHub không hợp lệ."));
          }
        });
      }
    );

    req.on("error", (err) => {
      reject(new Error("Lỗi kết nối mạng tới GitHub: " + err.message));
    });

    req.setTimeout(15000, () => {
      req.destroy(new Error("Hết thời gian chờ kết nối tới GitHub."));
    });
  });
}

async function checkLatestRelease() {
  const currentVersion = normalizeVersion(app.getVersion());
  const apiUrl = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const release = await fetchJsonHttps(apiUrl);

  const tagName = String(release?.tag_name || "").trim();
  const latestVersion = normalizeVersion(tagName || currentVersion);
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const exeAsset =
    assets.find(
      (a) =>
        typeof a?.name === "string" &&
        a.name.toLowerCase().endsWith(".exe") &&
        !a.name.toLowerCase().includes("blockmap")
    ) || null;

  if (!exeAsset || !exeAsset.browser_download_url) {
    throw new Error("Bản phát hành mới nhất trên GitHub chưa đính kèm bộ cài đặt .exe.");
  }

  return {
    ok: true,
    currentVersion,
    latestVersion,
    tagName: tagName || `v${latestVersion}`,
    hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
    assetName: exeAsset.name,
    downloadUrl: exeAsset.browser_download_url,
    sizeBytes: Number(exeAsset.size || 0),
    publishedAt: release?.published_at || "",
    releaseName: release?.name || "",
    htmlUrl: release?.html_url || `https://github.com/${GITHUB_REPO}/releases/latest`,
  };
}

function sendUpdateProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("gate:update-progress", payload);
  }
}

function downloadInstallerWithProgress(url, destFilePath, expectedSize = 0) {
  return new Promise((resolve, reject) => {
    const partPath = `${destFilePath}.part`;
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore
    }

    let cancelled = false;
    let currentReq = null;
    let fileStream = null;

    activeDownloadAbort = () => {
      cancelled = true;
      if (currentReq) {
        try {
          currentReq.destroy();
        } catch {
          // ignore
        }
      }
      if (fileStream) {
        try {
          fileStream.close();
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
      reject(new Error("Đã hủy tải bản cập nhật."));
    };

    const startRequest = (targetUrl, redirects = 0) => {
      if (cancelled) return;
      if (redirects > 8) {
        reject(new Error("Quá nhiều chuyển hướng khi tải bộ cài đặt .exe."));
        return;
      }

      const client = targetUrl.startsWith("http://") ? http : https;
      currentReq = client.get(
        targetUrl,
        {
          headers: {
            "User-Agent": "GateControl-Desktop-Updater",
            Accept: "application/octet-stream,*/*",
          },
        },
        (res) => {
          if (
            res.statusCode &&
            [301, 302, 303, 307, 308].includes(res.statusCode) &&
            res.headers.location
          ) {
            res.resume();
            const redirectedUrl = new URL(res.headers.location, targetUrl).toString();
            startRequest(redirectedUrl, redirects + 1);
            return;
          }

          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            res.resume();
            reject(
              new Error(`Không thể tải bộ cài từ GitHub (HTTP ${res.statusCode || 0}).`)
            );
            return;
          }

          const totalBytes =
            Number(res.headers["content-length"] || 0) || Number(expectedSize || 0);
          let transferredBytes = 0;
          let lastEmitMs = 0;

          fileStream = fs.createWriteStream(partPath);

          res.on("data", (chunk) => {
            if (cancelled) return;
            transferredBytes += chunk.length;
            const now = Date.now();
            if (now - lastEmitMs >= 120 || (totalBytes > 0 && transferredBytes >= totalBytes)) {
              lastEmitMs = now;
              const percent =
                totalBytes > 0
                  ? Math.min(99, Math.round((transferredBytes / totalBytes) * 100))
                  : 50;
              sendUpdateProgress({
                phase: "downloading",
                percent,
                transferredBytes,
                totalBytes,
              });
            }
          });

          res.pipe(fileStream);

          fileStream.on("finish", () => {
            fileStream.close(() => {
              if (cancelled) return;
              try {
                const stat = fs.statSync(partPath);
                if (stat.size < 10 * 1024 * 1024) {
                  throw new Error("Tệp cài đặt tải về bị thiếu dung lượng.");
                }
                if (expectedSize > 0 && stat.size !== expectedSize) {
                  throw new Error(
                    `Dung lượng tải về không khớp (${stat.size}/${expectedSize} bytes).`
                  );
                }

                // Kiểm tra chữ ký thực thi Windows PE ('MZ')
                const fd = fs.openSync(partPath, "r");
                const header = Buffer.alloc(2);
                fs.readSync(fd, header, 0, 2, 0);
                fs.closeSync(fd);
                if (header[0] !== 0x4d || header[1] !== 0x5a) {
                  throw new Error("Tệp tải về không phải bộ cài Windows .exe hợp lệ.");
                }

                if (fs.existsSync(destFilePath)) {
                  fs.unlinkSync(destFilePath);
                }
                fs.renameSync(partPath, destFilePath);
                activeDownloadAbort = null;
                resolve(destFilePath);
              } catch (err) {
                activeDownloadAbort = null;
                try {
                  if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
                } catch {
                  // ignore
                }
                reject(err);
              }
            });
          });

          fileStream.on("error", (err) => {
            if (cancelled) return;
            activeDownloadAbort = null;
            reject(new Error("Lỗi ghi tệp cập nhật: " + err.message));
          });
        }
      );

      currentReq.on("error", (err) => {
        if (cancelled) return;
        activeDownloadAbort = null;
        reject(new Error("Lỗi mạng khi tải bản cập nhật: " + err.message));
      });
    };

    startRequest(url);
  });
}

function spawnDetachedSilentUpdater(installerExePath) {
  const updaterDir = path.dirname(installerExePath);
  const psScriptPath = path.join(updaterDir, "apply-gate-update.ps1");
  const electronPid = process.pid;
  const childServerPid = serverProcess?.pid || 0;
  const currentExePath = process.execPath;

  const psContent = `param(
  [int]$ElectronPid,
  [int]$ServerPid,
  [string]$InstallerPath,
  [string]$CurrentExePath
)
$ErrorActionPreference = "SilentlyContinue"

for ($i = 0; $i -lt 50; $i++) {
  $p1 = Get-Process -Id $ElectronPid -ErrorAction SilentlyContinue
  $p2 = if ($ServerPid -gt 0) { Get-Process -Id $ServerPid -ErrorAction SilentlyContinue } else { $null }
  if (-not $p1 -and -not $p2) { break }
  Start-Sleep -Milliseconds 250
}

if (Get-Process -Id $ElectronPid -ErrorAction SilentlyContinue) {
  Stop-Process -Id $ElectronPid -Force -ErrorAction SilentlyContinue
}
if ($ServerPid -gt 0 -and (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) {
  Stop-Process -Id $ServerPid -Force -ErrorAction SilentlyContinue
}

Start-Sleep -Milliseconds 700

# Chạy bộ cài đặt NSIS ngầm (/S) để nâng cấp giữ nguyên cấu hình người dùng
Start-Process -FilePath $InstallerPath -ArgumentList "/S" -Wait

Start-Sleep -Milliseconds 600

$currentDir = Split-Path -Parent $CurrentExePath
$defaultInstallDir = Join-Path $env:LOCALAPPDATA "Programs\\gate-control"
$candidates = @()

if (Test-Path -LiteralPath $CurrentExePath) {
  $candidates += $CurrentExePath
}
foreach ($dir in @($currentDir, $defaultInstallDir)) {
  if ($dir -and (Test-Path -LiteralPath $dir)) {
    $found = Get-ChildItem -LiteralPath $dir -Filter "*.exe" |
      Where-Object { $_.Name -notmatch "^(Uninstall|unins|elevate)" } |
      Select-Object -First 1
    if ($found) {
      $candidates += $found.FullName
    }
  }
}

$targetExe = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($targetExe) {
  Start-Process -FilePath $targetExe
}

Start-Sleep -Seconds 2
Remove-Item -LiteralPath $InstallerPath -Force -ErrorAction SilentlyContinue
`;

  // Ghi UTF-8 có BOM để Windows PowerShell 5.1 đọc đúng đường dẫn tiếng Việt có dấu
  const utf8Bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const bodyBuf = Buffer.from(psContent, "utf8");
  fs.writeFileSync(psScriptPath, Buffer.concat([utf8Bom, bodyBuf]));

  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      psScriptPath,
      "-ElectronPid",
      String(electronPid),
      "-ServerPid",
      String(childServerPid),
      "-InstallerPath",
      installerExePath,
      "-CurrentExePath",
      currentExePath,
    ],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }
  );
  child.unref();
}

// ======================= MENU & WINDOW MANAGEMENT =======================

function setupMenu() {
  const template = [
    {
      label: "Hệ thống",
      submenu: [
        {
          label: "Kiểm tra & Cập nhật bản mới...",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("gate:trigger-update-check");
            }
          },
        },
        { type: "separator" },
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
    title: `${APP_TITLE} (v${app.getVersion()})`,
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

  mainWindow.on("focus", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.focus();
    }
  });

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

ipcMain.handle("gate:load-prefs", () => readPersistedPrefs());

ipcMain.handle("gate:save-prefs", (_event, prefs) => writePersistedPrefs(prefs));

ipcMain.handle("gate:check-update", async () => {
  try {
    return await checkLatestRelease();
  } catch (err) {
    return {
      ok: false,
      currentVersion: normalizeVersion(app.getVersion()),
      error: err.message || "Không thể kiểm tra bản cập nhật.",
    };
  }
});

ipcMain.handle("gate:cancel-update", () => {
  if (activeDownloadAbort) {
    activeDownloadAbort();
    activeDownloadAbort = null;
    return { ok: true };
  }
  return { ok: false };
});

ipcMain.handle("gate:download-and-install-update", async (_event, passedInfo = null) => {
  try {
    const info =
      passedInfo && passedInfo.downloadUrl ? passedInfo : await checkLatestRelease();

    const updaterDir = path.join(os.tmpdir(), "gate-control-updater");
    fs.mkdirSync(updaterDir, { recursive: true });
    const safeVer = normalizeVersion(info.latestVersion || "latest").replace(
      /[^a-zA-Z0-9._-]/g,
      "_"
    );
    const destExePath = path.join(updaterDir, `GateControl-Setup-${safeVer}.exe`);

    sendUpdateProgress({
      phase: "downloading",
      percent: 1,
      transferredBytes: 0,
      totalBytes: Number(info.sizeBytes || 0),
      latestVersion: info.latestVersion,
    });

    await downloadInstallerWithProgress(
      info.downloadUrl,
      destExePath,
      Number(info.sizeBytes || 0)
    );

    sendUpdateProgress({
      phase: "installing",
      percent: 100,
      transferredBytes: Number(info.sizeBytes || 0),
      totalBytes: Number(info.sizeBytes || 0),
      latestVersion: info.latestVersion,
    });

    spawnDetachedSilentUpdater(destExePath);

    setTimeout(() => {
      isQuitting = true;
      stopEmbeddedNextServer();
      app.exit(0);
    }, 650);

    return { ok: true, installing: true, latestVersion: info.latestVersion };
  } catch (err) {
    return {
      ok: false,
      error: err.message || "Không thể tải và cài đặt bản cập nhật.",
    };
  }
});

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
