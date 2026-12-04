import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const ACTION_MAP = {
  approve: { nextStatus: "boss_approved", label: "Đã duyệt vào cổng" },
  reject: { nextStatus: "rejected", label: "Đã từ chối vào cổng" },
  rework: { nextStatus: "rework_requested", label: "Yêu cầu đăng ký lại" },
};

export async function POST(req) {
  try {
    const { id, action, actorName = "Sếp", note = "" } = await req.json();
    const chosen = ACTION_MAP[action];

    if (!id || !chosen) {
      return NextResponse.json({ error: "Thiếu id hoặc action hợp lệ." }, { status: 400 });
    }

    const { data: reg, error: fetchErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .select("id, plate_number, company_name, status, updated_at")
      .eq("id", id)
      .single();

    if (fetchErr || !reg) {
      return NextResponse.json({ error: "Không tìm thấy phiếu xe." }, { status: 404 });
    }

    // Đã có người duyệt/từ chối trước đó
    if (reg.status !== "pending_boss") {
      const { data: lastLog } = await supabaseAdmin
        .from("approval_logs")
        .select("actor_name, action, note, created_at")
        .eq("registration_id", reg.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      return NextResponse.json({
        ok: false,
        alreadyDecided: true,
        status: reg.status,
        decidedBy: lastLog?.actor_name || "Người đã xử lý trước",
        decidedAction: lastLog?.action || chosen.label,
        decidedAt: lastLog?.created_at || reg.updated_at,
        note: lastLog?.note || "",
        message: `Phiếu xe ${reg.plate_number} đã được xác nhận trước đó bởi ${
          lastLog?.actor_name || "người duyệt trước"
        }. Không thể duyệt lại.`,
      });
    }

    const nowIso = new Date().toISOString();
    const extraFields =
      action === "reject"
        ? { reject_reason: note.trim() || "Từ chối qua WxPusher" }
        : action === "rework"
        ? { rework_note: note.trim() || "Yêu cầu kiểm tra và đăng ký lại" }
        : {};

    // Chỉ cập nhật nếu trạng thái vẫn là pending_boss
    const { data: updated, error: updErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .update({
        status: chosen.nextStatus,
        updated_at: nowIso,
        ...extraFields,
      })
      .eq("id", reg.id)
      .eq("status", "pending_boss")
      .select("id, status, updated_at");

    if (updErr) throw updErr;

    if (!updated || updated.length === 0) {
      return NextResponse.json({
        ok: false,
        alreadyDecided: true,
        message: `Phiếu xe ${reg.plate_number} vừa được người khác xác nhận.`,
      });
    }

    await supabaseAdmin.from("approval_logs").insert({
      registration_id: reg.id,
      step_name: "Bước 5 - Duyệt qua WxPusher",
      action: `${chosen.label} (bởi ${actorName})`,
      actor_name: actorName,
      actor_role: "boss",
      note: note.trim(),
    });

    return NextResponse.json({
      ok: true,
      alreadyDecided: false,
      status: chosen.nextStatus,
      decidedBy: actorName,
      decidedAction: chosen.label,
      decidedAt: nowIso,
      message: `Đã ghi nhận "${chosen.label}" cho xe ${reg.plate_number} bởi ${actorName}.`,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Lỗi xử lý phê duyệt." }, { status: 500 });
  }
}
