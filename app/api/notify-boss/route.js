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

    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
    const approveUrl = `${baseUrl}/boss-approve/${reg.id}?token=${encodeURIComponent(reg.approval_token || "")}`;

    const htmlContent = `
      <div>
        <h3>入厂车辆审批 / Phê duyệt xe vào cổng</h3>
        <p><b>车牌 / Biển số:</b> ${reg.plate_number}</p>
        <p><b>承运单位 / Đơn vị vận tải:</b> ${reg.company_name}</p>
        <p><b>司机 / Tài xế:</b> ${reg.driver_name} (${reg.driver_phone})</p>
        <p><b>事由 / Mục đích:</b> ${reg.purpose}</p>
        <p><b>对接部门 / Bộ phận:</b> ${reg.target_department || ""}</p>
        <p><a href="${approveUrl}">👉 点击查看申报单并审批 / Xem tờ khai & Phê duyệt</a></p>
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
        url: approveUrl,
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
