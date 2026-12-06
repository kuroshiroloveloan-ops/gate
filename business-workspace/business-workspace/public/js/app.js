// Gọi /api/dashboard và điền số liệu vào giao diện.
// Nếu API lỗi (ví dụ mở file trực tiếp), giữ nguyên số liệu mẫu trong HTML.
const nf = new Intl.NumberFormat('en-US');
const compact = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : String(n));
const setKpi = (k, v) => { const el = document.querySelector(`[data-kpi="${k}"]`); if (el) el.textContent = v; };

async function loadDashboard(period = '') {
  try {
    const res = await fetch('/api/dashboard' + (period ? `?period=${period}` : ''));
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    setKpi('usd', compact(d.kpi.usd));
    setKpi('pcs', nf.format(d.kpi.pcs));
    setKpi('po', nf.format(d.kpi.po));
    setKpi('fc', nf.format(d.kpi.fc));
    setKpi('do', nf.format(d.kpi.do));
    setKpi('rate', d.kpi.rate.toFixed(1) + '%');
    document.getElementById('tbl').innerHTML = d.rows.map((r) => `
      <tr><td>${r.part_code}</td><td>${r.customer}</td><td>${nf.format(r.revenue_usd)}</td>
      <td>${nf.format(r.po_qty)}</td><td>${nf.format(r.fc_qty)}</td><td>${nf.format(r.do_qty)}</td>
      <td>${nf.format(r.stock_qty)}</td><td>${r.rate.toFixed(1)}%</td>
      <td><span class="tag ${r.rate >= 95 ? 'ok' : 'wn'}">${r.rate >= 95 ? 'Đạt' : 'Cảnh báo'}</span></td></tr>`).join('');
  } catch (e) { console.warn('Không tải được dữ liệu, dùng số liệu mẫu', e); }
}
loadDashboard();
