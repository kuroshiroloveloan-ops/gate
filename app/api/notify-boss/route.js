import { NextResponse } from "next/server";
import { DEFAULT_PUBLIC_APP_URL, getSupabaseAdmin } from "../../../lib/supabase";

export const dynamic = "force-dynamic";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function POST(req) {
  try {
    const { registrationId } = await req.json();
    if (!registrationId) {
      return NextResponse.json({ error: "Thiếu registrationId" }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    const { data: settings } = await supabaseAdmin
      .from("app_settings")
      .select("key, value")
      .in("key", ["WXPUSHER_APP_TOKEN", "WXPUSHER_BOSS_UID"]);

    const appToken = settings?.find((s) => s.key === "WXPUSHER_APP_TOKEN")?.value?.trim();
    const rawUid = settings?.find((s) => s.key === "WXPUSHER_BOSS_UID")?.value || "";
    const uids = rawUid
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);

    if (!appToken || uids.length === 0) {
      return NextResponse.json(
        { error: "Chưa cấu hình WXPUSHER_APP_TOKEN hoặc WXPUSHER_BOSS_UID trong mục Admin" },
        { status: 400 }
      );
    }

    const { data: reg, error: regErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .select("*")
      .eq("id", registrationId)
      .single();

    if (regErr || !reg) {
      return NextResponse.json({ error: "Không tìm thấy phiếu xe" }, { status: 404 });
    }

    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
    const proto = req.headers.get("x-forwarded-proto") || "https";
    const isLocalHost =
      !host || host.startsWith("127.0.0.1") || host.startsWith("localhost");
    const fallbackOrigin = isLocalHost ? DEFAULT_PUBLIC_APP_URL : `${proto}://${host}`;
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || fallbackOrigin)
      .trim()
      .replace(/\/+$/, "");

    const encodedToken = encodeURIComponent(reg.approval_token || "");
    const viewUrl = `${baseUrl}/boss-approve/${reg.id}?token=${encodedToken}`;
    const approveDirectUrl = `${baseUrl}/api/boss-action?id=${encodeURIComponent(
      reg.id
    )}&action=approve&token=${encodedToken}`;
    const rejectUrl = `${baseUrl}/boss-approve/${reg.id}?token=${encodedToken}&mode=reject`;

    const paperSection = reg.paper_form_url
      ? `<div style="margin-top: 8px;"><a href="${escapeHtml(
          reg.paper_form_url
        )}" style="color: #2563eb; text-decoration: underline; font-size: 13px;">查看纸质登记单照片 / Xem ảnh tờ khai đính kèm</a></div>`
      : "";

    const htmlContent = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.65; color: #0f172a; max-width: 480px; margin: 0 auto;">
        <div style="background: linear-gradient(135deg, #1e40af, #2563eb); color: #ffffff; padding: 14px 16px; border-radius: 12px 12px 0 0;">
          <div style="font-size: 12px; opacity: 0.9;">单号 / Mã phiếu: ${escapeHtml(
            reg.ticket_code || "#" + reg.id
          )}</div>
          <h3 style="margin: 4px 0 0 0; font-size: 17px;">入厂车辆审批 / Phê duyệt xe vào cổng</h3>
        </div>
        <div style="background: #f8fafc; padding: 14px 16px; border-radius: 0 0 12px 12px; border: 1px solid #e2e8f0; border-top: none; margin-bottom: 16px; font-size: 14px;">
          <div><b>车牌 / Biển số:</b> <span style="color: #1d4ed8; font-weight: 700; font-size: 16px;">${escapeHtml(
            reg.plate_number
          )}</span></div>
          <div><b>车型 / Loại xe:</b> ${escapeHtml(reg.vehicle_type || "-")}</div>
          <div><b>承运单位 / Đơn vị:</b> ${escapeHtml(reg.company_name)}</div>
          <div><b>司机 / Tài xế:</b> ${escapeHtml(reg.driver_name)} (${escapeHtml(
            reg.driver_phone || "-"
          )})</div>
          <div><b>事由 / Mục đích:</b> ${escapeHtml(reg.purpose || "-")}</div>
          <div><b>对接部门 / Bộ phận:</b> ${escapeHtml(reg.target_department || "-")}</div>
          ${paperSection}
        </div>

        <div style="margin-top: 14px;">
          <a href="${approveDirectUrl}" style="display: block; text-align: center; background: #059669; color: #ffffff; text-decoration: none; padding: 13px 16px; border-radius: 10px; font-weight: 700; margin-bottom: 10px;">
            批准进厂 / Xác nhận duyệt ngay (1 chạm)
          </a>
          <a href="${viewUrl}" style="display: block; text-align: center; background: #2563eb; color: #ffffff; text-decoration: none; padding: 12px 16px; border-radius: 10px; font-weight: 600; margin-bottom: 10px;">
            查看登记单详情 / Xem chi tiết phiếu đăng ký
          </a>
          <a href="${rejectUrl}" style="display: block; text-align: center; background: #dc2626; color: #ffffff; text-decoration: none; padding: 12px 16px; border-radius: 10px; font-weight: 600;">
            拒绝或退回 / Từ chối hoặc yêu cầu sửa
          </a>
        </div>
      </div>
    `;

    const wxRes = await fetch("https://wxpusher.zjiecode.com/api/send/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appToken,
        contentType: 2,
        summary: `审批进厂: ${reg.plate_number} (${reg.company_name})`,
        content: htmlContent,
        uids,
        url: viewUrl,
      }),
    });

    const wxJson = await wxRes.json();
    if (!wxRes.ok || wxJson.code !== 1000) {
      return NextResponse.json({ error: wxJson.msg || "WxPusher gửi thất bại" }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
