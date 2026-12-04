export default function manifest() {
  return {
    name: "Kiểm Soát Xe Ra Vào Cổng",
    short_name: "Quản Lý Xe",
    description: "Ứng dụng đăng ký và phê duyệt xe ra vào cổng cho các bộ phận",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#2563eb",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
