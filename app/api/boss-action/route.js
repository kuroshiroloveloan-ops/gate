import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const STATUS_VI_ZH = {
  gate_registered: "Chờ Nhân sự xác nhận / 待人事确认",
  hr_confirmed: "Chờ Bộ phận xác nhận / 待部门确认",
  dept_confirmed: "Chờ Nhân sự trình Sếp / 待人事呈报审批",
  pending_boss: "Chờ Sếp phê duyệt / 待审批",
  boss_approved: "ĐÃ XÁC NHẬN DUYỆT (Được vào cổng) / 已批准进厂",
  rejected: "ĐÃ TỪ CHỐI / 已拒绝",
  checked_in: "ĐÃ XÁC NHẬN DUYỆT & ĐÃ VÀO CỔNG / 已批准且已进厂",
  checked_out: "ĐÃ XÁC NHẬN DUYỆT & ĐÃ RỜI CỔNG / 已批准且已出厂",
};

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

    const alreadyApproved = [
      "boss_approved",
      "checked_in",
      "checked_out",
    ].includes(reg.status);

    if (alreadyApproved) {
      return new NextResponse(
        renderResultHtml(
          "🔒 PHIẾU NÀY ĐÃ ĐƯỢC XÁC NHẬN TRƯỚC ĐÓ / 该单据已审批",
          "Trạng thái hiện tại được lưu trực tiếp trên hệ thống, không cần duyệt lại.",
          reg,
          true
        ),
        { headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }

    const nowIso = new Date().toISOString();

    const { error: updateErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .update({
        status: "boss_approved",
        reject_reason: null,
        updated_at: nowIso,
      })
      .eq("id", id);

    if (updateErr) throw updateErr;

    await supabaseAdmin.from("approval_logs").insert({
      registration_id: id,
      step_name: "Bước 5 - Sếp phê duyệt",
      action: "批准进厂 / Xác nhận duyệt cho xe vào cổng (1 chạm)",
      actor_name: "Boss",
      actor_role: "boss",
      note: "",
    });

    return new NextResponse(
      renderResultHtml(
        "✅ ĐÃ XÁC NHẬN DUYỆT CHO XE VÀO CỔNG / 已批准进厂",
        "Hệ thống đã ghi nhận xác nhận. Khi thoát ra mở lại phiếu, trạng thái sẽ luôn hiển thị ĐÃ DUYỆT.",
        { ...reg, status: "boss_approved", updated_at: nowIso },
        true
      ),
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  } catch (err) {
    return new NextResponse("Lỗi xử lý / 操作失败: " + err.message, { status: 500 });
  }
}

function renderResultHtml(title, subNote, reg, isSuccess) {
  const color = isSuccess ? "#15803d" : "#b91c1c";
  const bgBadge = isSuccess ? "#dcfce7" : "#fee2e2";
  const statusText = STATUS_VI_ZH[reg.status] || reg.status;
  const updatedTime = reg.updated_at
    ? new Date(reg.updated_at).toLocaleString("vi-VN")
    : "";

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Trạng thái phê duyệt xe</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; background:#f8fafc; padding:20px; margin:0; color:#0f172a;">
  <div style="max-width:480px; margin:16px auto; background:#fff; border-radius:14px; padding:22px; border:1px solid #e2e8f0;">
    <div style="background:${bgBadge}; color:${color}; padding:12px 14px; border-radius:10px; font-weight:700; font-size:16px; text-align:center;">
      ${title}
    </div>
    <p style="color:#475569; font-size:13px; text-align:center; margin:10px 0 16px 0;">
      ${subNote}
    </p>

    <div style="font-size:14px; line-height:1.75; background:#f8fafc; padding:14px; border-radius:10px; border:1px solid #e2e8f0;">
      <div><b>Trạng thái / 状态:</b> <span style="color:${color}; font-weight:700;">${statusText}</span></div>
      ${updatedTime ? `<div><b>Cập nhật lúc / 更新时间:</b> ${updatedTime}</div>` : ""}
      <hr style="border:none; border-top:1px solid #e2e8f0; margin:8px 0;" />
      <div><b>Mã phiếu / 单号:</b> ${reg.ticket_code || "-"}</div>
      <div><b>Biển số / 车牌:</b> ${reg.plate_number}</div>
      <div><b>Loại xe / 车型:</b> ${reg.vehicle_type || "-"}</div>
      <div><b>Đơn vị / 承运单位:</b> ${reg.company_name}</div>
      <div><b>Tài xế / 司机:</b> ${reg.driver_name} (${reg.driver_phone})</div>
      <div><b>Mục đích / 事由:</b> ${reg.purpose}</div>
      <div><b>Bộ phận / 对接部门:</b> ${reg.target_department || "-"}</div>
    </div>
  </div>
</body>
</html>`;
}
