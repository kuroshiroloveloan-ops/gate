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

    // Tự động lấy tên miền thực tế nếu NEXT_PUBLIC_APP_URL chưa nhận
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
    const proto = req.headers.get("x-forwarded-proto") || "https";
    const fallbackOrigin = host ? `${proto}://${host}` : "";
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || fallbackOrigin)
      .trim()
      .replace(/\/+$/, "");

    const approveUrl = `${baseUrl}/boss-approve/${reg.id}?token=${encodeURIComponent(
      reg.approval_token || ""
    )}`;

    const textContent = [
      "【入厂车辆审批 / Phê duyệt xe vào cổng】",
      `车牌 / Biển số: ${reg.plate_number}`,
      `承运单位 / Đơn vị: ${reg.company_name}`,
      `司机 / Tài xế: ${reg.driver_name} (${reg.driver_phone})`,
      `事由 / Mục đích: ${reg.purpose}`,
      `对接部门 / Bộ phận: ${reg.target_department || "-"}`,
      "",
      `👉 点击审批 / Link phê duyệt: ${approveUrl}`,
    ].join("\n");

    const wxRes = await fetch("https://wxpusher.zjiecode.com/api/send/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appToken,
        contentType: 1,
        summary: `审批进厂: ${reg.plate_number} (${reg.company_name})`,
        content: textContent,
        uids,
        url: approveUrl,
      }),
    });

    const wxJson = await wxRes.json();
    if (!wxRes.ok || wxJson.code !== 1000) {
      return NextResponse.json({ error: wxJson.msg || "WxPusher gửi thất bại" }, { status: 500 });
    }

    return NextResponse.json({ ok: true, approveUrl });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
