const fs = require("fs");
const path = require("path");

exports.default = async function afterPack(context) {
  const rootDir = context.packager.projectDir;
  const srcStandalone = path.join(rootDir, "desktop-bundle", "standalone");
  const destStandalone = path.join(context.appOutDir, "resources", "standalone");

  if (!fs.existsSync(path.join(srcStandalone, "server.js"))) {
    throw new Error(
      `Không tìm thấy gói standalone tại ${srcStandalone}. Hãy chạy prepare-standalone trước.`
    );
  }

  console.log(`  • Nhúng toàn bộ Next.js standalone + node_modules vào ${destStandalone}`);
  if (fs.existsSync(destStandalone)) {
    fs.rmSync(destStandalone, { recursive: true, force: true });
  }
  fs.cpSync(srcStandalone, destStandalone, { recursive: true, force: true });
};
