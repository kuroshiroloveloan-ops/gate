import "./globals.css";

export const metadata = {
  title: "Kiểm Soát Xe Ra Vào Cổng",
  description: "Hệ thống quản lý xe ra vào cổng phê duyệt 6 bước & thông báo WeChat",
  manifest: "/manifest.json",
};

export default function RootLayout({ children }) {
  return (
    <html lang="vi">
      <body className="bg-slate-50 text-slate-900 min-h-screen">{children}</body>
    </html>
  );
}
