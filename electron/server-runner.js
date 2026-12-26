const path = require("path");

// Tự động thoát ngay lập tức nếu tiến trình cha (cửa sổ Electron) đóng hoặc bị tắt từ Task Manager
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

const standaloneDir = __dirname;
process.chdir(standaloneDir);

require(path.join(standaloneDir, "server.js"));
