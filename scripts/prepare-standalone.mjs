import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

function buildWindowsIco(sourcePngPath, outIcoPath) {
  fs.mkdirSync(path.dirname(outIcoPath), { recursive: true });

  // Dùng .NET System.Drawing có sẵn trên Windows để tạo icon đa độ phân giải (256, 64, 48, 32, 16) sắc nét chuẩn ICO
  const psScript = `
Add-Type -AssemblyName System.Drawing
$srcPath = '${sourcePngPath.replace(/'/g, "''")}'
$outPath = '${outIcoPath.replace(/'/g, "''")}'
$sizes = @(256, 64, 48, 32, 16)
$srcImg = [System.Drawing.Image]::FromFile($srcPath)
$pngBuffers = @()

foreach ($sz in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap($sz, $sz)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($srcImg, 0, 0, $sz, $sz)
  $g.Dispose()

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngBuffers += ,($ms.ToArray())
  $ms.Dispose()
  $bmp.Dispose()
}
$srcImg.Dispose()

$fs = [System.IO.File]::Open($outPath, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)

# ICONDIR header (6 bytes)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$sizes.Count)

$offset = 6 + (16 * $sizes.Count)
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $buf = $pngBuffers[$i]
  $dimByte = if ($sz -ge 256) { [Byte]0 } else { [Byte]$sz }
  $bw.Write($dimByte)
  $bw.Write($dimByte)
  $bw.Write([Byte]0)
  $bw.Write([Byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$buf.Length)
  $bw.Write([UInt32]$offset)
  $offset += $buf.Length
}

for ($i = 0; $i -lt $sizes.Count; $i++) {
  $bw.Write($pngBuffers[$i])
}

$bw.Flush()
$bw.Close()
$fs.Close()
`;

  execFileSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
    stdio: "inherit",
  });
}

function prepareStandaloneBundle() {
  const nextStandalone = path.join(rootDir, ".next", "standalone");
  const nextStatic = path.join(rootDir, ".next", "static");
  const publicDir = path.join(rootDir, "public");
  const serverRunner = path.join(rootDir, "electron", "server-runner.js");

  if (!fs.existsSync(path.join(nextStandalone, "server.js"))) {
    throw new Error(
      "Chưa tìm thấy .next/standalone/server.js! Hãy chạy `npm run build` trước."
    );
  }

  const iconSrc = path.join(publicDir, "icon-512.png");
  const iconDest = path.join(rootDir, "build", "icon.ico");
  if (fs.existsSync(iconSrc)) {
    console.log("-> Đang tạo biểu tượng Windows build/icon.ico...");
    buildWindowsIco(iconSrc, iconDest);
  }

  const bundleDir = path.join(rootDir, "desktop-bundle", "standalone");
  if (fs.existsSync(bundleDir)) {
    fs.rmSync(bundleDir, { recursive: true, force: true });
  }
  fs.mkdirSync(bundleDir, { recursive: true });

  console.log("-> Đang gom gói Next.js standalone + node_modules + static + public...");
  fs.cpSync(nextStandalone, bundleDir, { recursive: true, force: true });

  if (fs.existsSync(nextStatic)) {
    fs.cpSync(nextStatic, path.join(bundleDir, ".next", "static"), {
      recursive: true,
      force: true,
    });
  }

  if (fs.existsSync(publicDir)) {
    fs.cpSync(publicDir, path.join(bundleDir, "public"), {
      recursive: true,
      force: true,
    });
  }

  fs.copyFileSync(serverRunner, path.join(bundleDir, "server-runner.js"));

  console.log("-> Hoàn tất chuẩn bị gói desktop-bundle/standalone!");
}

prepareStandaloneBundle();
