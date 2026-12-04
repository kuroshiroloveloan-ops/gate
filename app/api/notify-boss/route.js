import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(req) {
  try {
    const { registrationId } = await req.json();
    if (!registrationId) {
      return NextResponse.json({ error: "Thiếu registrationId" }, { status: 400 });
    }

    const supabaseAdmin = createClient(
      (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim(),
      (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim()
    );

    const { data: settings } = await supabaseAdmin.from("app_settings").select("*");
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
    const fallbackOrigin = host ? `${proto}://${host}` : "";
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || fallbackOrigin)
      .trim()
      .replace(/\/+$/, "");

    const viewUrl = `${baseUrl}/boss-approve/${reg.id}?token=${encodeURIComponent(
      reg.approval_token || ""
    )}`;
    const approveDirectUrl = `${baseUrl}/api/boss-action?id=${reg.id}&action=approve`;
    const rejectUrl = `${baseUrl}/boss-approve/${reg.id}?token=${encodeURIComponent(
      reg.approval_token || ""
    )}&mode=reject`;

    const htmlContent = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; line-height: 1.6; color: #1e293b;">
        <h3 style="margin: 0 0 10px 0; color: #0f172a;">【入厂车辆审批 / Phê duyệt xe vào cổng】</h3>
        <div style="background: #f8fafc; padding: 12px; border-radius: 8px; border: 1px solid #e2e8f0; margin-bottom: 16px;">
          <div><b>车牌 / Biển số:</b> ${reg.plate_number}</div>
          <div><b>车型 / Loại xe:</b> ${reg.vehicle_type || "-"}</div>
          <div><b>承运单位 / Đơn vị:</b> ${reg.company_name}</div>
          <div><b>司机 / Tài xế:</b> ${reg.driver_name} (${reg.driver_phone})</div>
          <div><b>事由 / Mục đích:</b> ${reg.purpose}</div>
          <div><b>对接部门 / Bộ phận:</b> ${reg.target_department || "-"}</div>
        </div>

        <div style="margin-top: 14px;">
          <a href="${viewUrl}" style="display: block; text-align: center; background: #2563eb; color: #ffffff; text-decoration: none; padding: 12px 16px; border-radius: 8px; font-weight: bold; margin-bottom: 10px;">
            📋 查看登记单 / Xem thông tin phiếu đăng ký
          </a>
          <a href="${approveDirectUrl}" style="display: block; text-align: center; background: #16a34a; color: #ffffff; text-decoration: none; padding: 12px 16px; border-radius: 8px; font-weight: bold; margin-bottom: 10px;">
            ✅ 批准进厂 / Xác nhận duyệt
          </a>
          <a href="${rejectUrl}" style="display: block; text-align: center; background: #dc2626; color: #ffffff; text-decoration: none; padding: 12px 16px; border-radius: 8px; font-weight: bold;">
            ❌ 拒绝 / Từ chối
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
