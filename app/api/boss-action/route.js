import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const action = searchParams.get("action");

    if (!id || action !== "approve") {
      return new NextResponse("Yêu cầu không hợp lệ / 无效请求", { status: 400 });
    }

    const supabaseAdmin = createClient(
      (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim(),
      (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim()
    );

    const { data: reg, error: fetchErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .select("*")
      .eq("id", id)
      .single();

    if (fetchErr || !reg) {
      return new NextResponse("Không tìm thấy phiếu xe / 未找到申请单", { status: 404 });
    }

    if (reg.status === "boss_approved" || reg.status === "checked_in" || reg.status === "checked_out") {
      return new NextResponse(renderResultHtml("该申请单已批准 / Phiếu xe này đã được duyệt trước đó!", reg, true), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    const { error: updateErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .update({
        status: "boss_approved",
        reject_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (updateErr) throw updateErr;

    await supabaseAdmin.from("approval_logs").insert({
      registration_id: id,
      step_name: "Bước 5 - Sếp phê duyệt",
      action: "批准进厂 / Phê duyệt vào cổng (1 chạm)",
      actor_name: "Boss",
      actor_role: "boss",
      note: "",
    });

    return new NextResponse(renderResultHtml("✅ 已批准进厂 / ĐÃ PHÊ DUYỆT CHO XE VÀO CỔNG!", reg, true), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (err) {
    return new NextResponse("Lỗi xử lý / 操作失败: " + err.message, { status: 500 });
  }
}

function renderResultHtml(title, reg, isSuccess) {
  const color = isSuccess ? "#16a34a" : "#dc2626";
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Kết quả phê duyệt</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; background:#f8fafc; padding:20px; margin:0;">
  <div style="max-width:480px; margin:20px auto; background:#fff; border-radius:14px; padding:24px; border:1px solid #e2e8f0; text-align:center;">
    <h2 style="color:${color}; font-size:20px; margin-bottom:16px;">${title}</h2>
    <div style="text-align:left; font-size:15px; line-height:1.7; background:#f1f5f9; padding:14px; border-radius:10px;">
      <div><b>车牌 / Biển số:</b> ${reg.plate_number}</div>
      <div><b>车型 / Loại xe:</b> ${reg.vehicle_type || "-"}</div>
      <div><b>承运单位 / Đơn vị:</b> ${reg.company_name}</div>
      <div><b>司机 / Tài xế:</b> ${reg.driver_name} (${reg.driver_phone})</div>
      <div><b>事由 / Mục đích:</b> ${reg.purpose}</div>
      <div><b>对接部门 / Bộ phận:</b> ${reg.target_department || "-"}</div>
    </div>
    <p style="color:#64748b; font-size:13px; margin-top:16px;">Hệ thống cổng bảo vệ đã tự động cập nhật trạng thái.</p>
  </div>
</body>
</html>`;
}
