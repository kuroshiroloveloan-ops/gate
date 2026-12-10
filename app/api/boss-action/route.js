import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../lib/supabase";
import { sendPushToTargets } from "../../../lib/server-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTION_MAP = {
  approve: {
    nextStatus: "boss_approved",
    label: "Đã duyệt vào cổng",
    bilingualTitle: "已批准进厂 / ĐÃ PHÊ DUYỆT VÀO CỔNG",
    themeColor: "#059669",
    themeBg: "#ecfdf5",
    themeBorder: "#a7f3d0",
  },
  reject: {
    nextStatus: "rejected",
    label: "Đã từ chối vào cổng",
    bilingualTitle: "已拒绝进厂 / ĐÃ TỪ CHỐI VÀO CỔNG",
    themeColor: "#dc2626",
    themeBg: "#fef2f2",
    themeBorder: "#fecaca",
  },
  rework: {
    nextStatus: "rework_requested",
    label: "Yêu cầu đăng ký lại",
    bilingualTitle: "已退回重填 / ĐÃ YÊU CẦU ĐĂNG KÝ LẠI",
    themeColor: "#d97706",
    themeBg: "#fffbeb",
    themeBorder: "#fde68a",
  },
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtmlResultPage({ title, subtitle, reg, detailUrl, color, bg, border, isError = false }) {
  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f1f5f9; color: #0f172a; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box; }
    .card { width: 100%; max-width: 440px; background: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.08); padding: 24px; }
    .banner { background: ${bg}; border: 1px solid ${border}; color: ${color}; border-radius: 14px; padding: 16px; text-align: center; font-weight: 700; font-size: 16px; line-height: 1.5; margin-bottom: 16px; }
    .sub { font-size: 13px; color: #475569; text-align: center; margin-bottom: 18px; line-height: 1.5; }
    .info { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; font-size: 14px; line-height: 1.75; margin-bottom: 18px; }
    .plate { color: #1d4ed8; font-weight: 800; font-size: 16px; }
    .btn { display: block; width: 100%; box-sizing: border-box; text-align: center; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 13px 16px; border-radius: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="banner">${escapeHtml(title)}</div>
    <div class="sub">${escapeHtml(subtitle)}</div>
    ${
      reg
        ? `<div class="info">
            <div><b>单号 / Mã phiếu:</b> ${escapeHtml(reg.ticket_code || "#" + reg.id)}</div>
            <div><b>车牌 / Biển số:</b> <span class="plate">${escapeHtml(reg.plate_number)}</span></div>
            <div><b>承运单位 / Đơn vị:</b> ${escapeHtml(reg.company_name || "-")}</div>
            <div><b>司机 / Tài xế:</b> ${escapeHtml(reg.driver_name || "-")} (${escapeHtml(
            reg.driver_phone || "-"
          )})</div>
            <div><b>对接部门 / Bộ phận:</b> ${escapeHtml(reg.target_department || "-")}</div>
          </div>`
        : ""
    }
    ${
      detailUrl && !isError
        ? `<a class="btn" href="${escapeHtml(detailUrl)}">查看单据详情 / Xem trang chi tiết phiếu xe</a>`
        : ""
    }
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: isError ? 400 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function processBossDecision({ id, action, token = "", actorName = "Sếp", note = "", requireToken = false }) {
  const chosen = ACTION_MAP[action];
  if (!id || !chosen) {
    return { httpStatus: 400, payload: { ok: false, error: "Thiếu id hoặc action hợp lệ." } };
  }

  const supabaseAdmin = getSupabaseAdmin();
  const { data: reg, error: fetchErr } = await supabaseAdmin
    .from("vehicle_registrations")
    .select(
      "id, ticket_code, plate_number, vehicle_type, company_name, driver_name, driver_phone, target_department, purpose, status, approval_token, updated_at"
    )
    .eq("id", id)
    .single();

  if (fetchErr || !reg) {
    return { httpStatus: 404, payload: { ok: false, error: "Không tìm thấy phiếu xe." } };
  }

  // Kiểm tra token bảo mật nếu phiếu có approval_token
  if (reg.approval_token) {
    if (requireToken && token !== reg.approval_token) {
      return {
        httpStatus: 403,
        reg,
        payload: { ok: false, error: "Liên kết xác thực không hợp lệ hoặc thiếu mã bảo mật." },
      };
    }
    if (!requireToken && token && token !== reg.approval_token) {
      return {
        httpStatus: 403,
        reg,
        payload: { ok: false, error: "Liên kết xác thực không khớp." },
      };
    }
  }

  const approvableStatuses = ["pending_boss", "dept_confirmed"];
  if (!approvableStatuses.includes(reg.status)) {
    const { data: lastLog } = await supabaseAdmin
      .from("approval_logs")
      .select("actor_name, action, note, created_at")
      .eq("registration_id", reg.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return {
      httpStatus: 200,
      reg,
      payload: {
        ok: false,
        alreadyDecided: true,
        status: reg.status,
        decidedBy: lastLog?.actor_name || "Người xử lý trước",
        decidedAction: lastLog?.action || reg.status,
        decidedAt: lastLog?.created_at || reg.updated_at,
        note: lastLog?.note || "",
        message: `Phiếu xe ${reg.plate_number} đã được xử lý trước đó (${
          lastLog?.action || reg.status
        }). Không thể thao tác lại.`,
      },
    };
  }

  const nowIso = new Date().toISOString();
  const cleanNote = String(note || "").trim();
  const extraFields =
    action === "reject"
      ? { reject_reason: cleanNote || "Sếp từ chối phê duyệt", rework_note: null }
      : action === "rework"
      ? { rework_note: cleanNote || "Sếp yêu cầu kiểm tra và đăng ký lại", reject_reason: null }
      : { reject_reason: null, rework_note: null };

  const { data: updated, error: updErr } = await supabaseAdmin
    .from("vehicle_registrations")
    .update({
      status: chosen.nextStatus,
      updated_at: nowIso,
      ...extraFields,
    })
    .eq("id", reg.id)
    .in("status", approvableStatuses)
    .select("id, status, updated_at");

  if (updErr) throw updErr;

  if (!updated || updated.length === 0) {
    return {
      httpStatus: 200,
      reg,
      payload: {
        ok: false,
        alreadyDecided: true,
        status: reg.status,
        message: `Phiếu xe ${reg.plate_number} vừa được người khác xác nhận.`,
      },
    };
  }

  await supabaseAdmin.from("approval_logs").insert({
    registration_id: reg.id,
    step_name: "Bước 5 - Sếp phê duyệt",
    action: `${chosen.label} (bởi ${actorName})`,
    actor_name: actorName,
    actor_role: "boss",
    note: cleanNote,
  });

  // Gửi Web Push tức thì về điện thoại Bảo vệ / Nhân sự
  try {
    if (action === "approve") {
      await Promise.allSettled([
        sendPushToTargets({
          title: "Sếp ĐÃ DUYỆT cho xe vào cổng",
          body: `Biển số ${reg.plate_number} (${reg.company_name}) được phép vào cổng`,
          roleKey: "gatekeeper",
        }),
        sendPushToTargets({
          title: "Sếp đã duyệt phiếu xe",
          body: `Biển số ${reg.plate_number} (${reg.company_name}) đã được phê duyệt`,
          roleKey: "hr",
        }),
      ]);
    } else if (action === "reject") {
      await Promise.allSettled([
        sendPushToTargets({
          title: "Sếp TỪ CHỐI phiếu xe",
          body: `Biển số ${reg.plate_number}: ${extraFields.reject_reason}`,
          roleKey: "hr",
        }),
        sendPushToTargets({
          title: "Phiếu xe bị Sếp từ chối",
          body: `Biển số ${reg.plate_number}: ${extraFields.reject_reason}`,
          roleKey: "gatekeeper",
        }),
      ]);
    } else if (action === "rework") {
      await sendPushToTargets({
        title: "Sếp yêu cầu kiểm tra & đăng ký lại",
        body: `Biển số ${reg.plate_number}: ${extraFields.rework_note}`,
        roleKey: "gatekeeper",
      });
    }
  } catch {
    // Không chặn phản hồi chính nếu push gặp sự cố tạm thời
  }

  return {
    httpStatus: 200,
    reg,
    chosen,
    payload: {
      ok: true,
      alreadyDecided: false,
      status: chosen.nextStatus,
      decidedBy: actorName,
      decidedAction: chosen.label,
      decidedAt: nowIso,
      message: `Đã ghi nhận "${chosen.label}" cho xe ${reg.plate_number}.`,
    },
  };
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id") || "";
    const action = searchParams.get("action") || "approve";
    const token = searchParams.get("token") || "";
    const note = searchParams.get("note") || "";

    const result = await processBossDecision({
      id,
      action,
      token,
      actorName: "Sếp (WxPusher)",
      note,
      requireToken: false,
    });

    const detailToken = token || result.reg?.approval_token || "";
    const detailUrl = result.reg
      ? `/boss-approve/${result.reg.id}?token=${encodeURIComponent(detailToken)}`
      : "/";

    if (result.httpStatus !== 200) {
      return renderHtmlResultPage({
        title: "操作失败 / Không thể xử lý yêu cầu",
        subtitle: result.payload.error || "Dữ liệu không hợp lệ.",
        reg: result.reg || null,
        detailUrl,
        color: "#dc2626",
        bg: "#fef2f2",
        border: "#fecaca",
        isError: true,
      });
    }

    if (result.payload.alreadyDecided) {
      return renderHtmlResultPage({
        title: "单据已处理 / PHIẾU ĐÃ ĐƯỢC XỬ LÝ TRƯỚC ĐÓ",
        subtitle: result.payload.message,
        reg: result.reg,
        detailUrl,
        color: "#b45309",
        bg: "#fffbeb",
        border: "#fde68a",
      });
    }

    const chosen = result.chosen || ACTION_MAP.approve;
    return renderHtmlResultPage({
      title: chosen.bilingualTitle,
      subtitle: `${result.payload.message} Bảo vệ cổng đã nhận được thông báo.`,
      reg: result.reg,
      detailUrl,
      color: chosen.themeColor,
      bg: chosen.themeBg,
      border: chosen.themeBorder,
    });
  } catch (err) {
    return renderHtmlResultPage({
      title: "系统错误 / Lỗi hệ thống",
      subtitle: err.message || "Lỗi xử lý phê duyệt.",
      reg: null,
      detailUrl: "/",
      color: "#dc2626",
      bg: "#fef2f2",
      border: "#fecaca",
      isError: true,
    });
  }
}

export async function POST(req) {
  try {
    const { id, action, token = "", actorName = "Sếp", note = "" } = await req.json();
    const result = await processBossDecision({
      id,
      action,
      token,
      actorName,
      note,
      requireToken: true,
    });
    return NextResponse.json(result.payload, { status: result.httpStatus });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Lỗi xử lý phê duyệt." }, { status: 500 });
  }
}
