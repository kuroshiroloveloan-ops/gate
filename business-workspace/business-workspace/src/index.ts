// Worker: chỉ xử lý /api/*. Các đường dẫn khác do Static Assets (thư mục public/) phục vụ.
export interface Env { DB: any }

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/dashboard') return dashboard(url, env);
    return json({ error: 'Not found' }, 404);
  },
};

async function dashboard(url: URL, env: Env): Promise<Response> {
  try {
    let period = url.searchParams.get('period');
    if (!period) period = (await env.DB.prepare('SELECT MAX(period) p FROM demand').first())?.p;
    if (!period) return json({ period: null, kpi: { usd: 0, pcs: 0, po: 0, fc: 0, do: 0, rate: 0 }, rows: [] });

    const t = await env.DB.prepare(
      'SELECT COALESCE(SUM(revenue_usd),0) usd, COALESCE(SUM(po_qty),0) po, COALESCE(SUM(fc_qty),0) fc, COALESCE(SUM(do_qty),0) do_ FROM demand WHERE period=?'
    ).bind(period).first();

    const { results } = await env.DB.prepare(
      `SELECT d.part_code, c.name customer, d.revenue_usd, d.po_qty, d.fc_qty, d.do_qty, d.stock_qty
       FROM demand d JOIN parts p ON p.code=d.part_code JOIN customers c ON c.id=p.customer_id
       WHERE d.period=? ORDER BY d.revenue_usd DESC LIMIT 10`
    ).bind(period).all();

    // TẠM THỜI: các công thức dưới đây chỉ là giả định, cần thay khi bạn chốt quy tắc PO/FC/DO.
    const rate = (po: number, d: number) => (po > 0 ? Math.min(100, (d / po) * 100) : 0);
    return json({
      period,
      kpi: { usd: t.usd, pcs: t.po + t.fc, po: t.po, fc: t.fc, do: t.do_, rate: rate(t.po, t.do_) },
      rows: results.map((r: any) => ({ ...r, rate: rate(r.po_qty, r.do_qty) })),
    });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
}
