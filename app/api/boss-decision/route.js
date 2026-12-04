import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const DECISION_MAP = {
  approve: {
    nextStatus: "boss_approved",
    actionLabel: "Sếp ĐÃ DUYỆT vào cổng",
  },
  reject: {
    nextStatus: "rejected",
    actionLabel: "Sếp TỪ CHỐI vào cổng",
  },
  rework: {
    nextStatus: "rework_requested",
    actionLabel: "Sếp yêu cầu đăng ký lại",
  },
};

export async function POST(req) {
  try {
    const {
      registrationId,
      token,
      decision, // "approve" | "reject" | "rework"
      actorName = "Sếp",
      note = "",
    } = await req.json();

    const mapped = DECISION_MAP[decision];
    if (!mapped || (!registrationId && !token)) {
      return NextResponse.json(
        { error: "Thiếu thông tin quyết định (decision) hoặc mã phiếu/token." },
        { status: 400 }
      );
    }

    let query = supabaseAdmin
      .from("vehicle_registrations")
      .select("id, ticket_code, plate_number, company_name, status, approval_token, updated_at");

    query = registrationId ? query.eq("id", registrationId) : query.eq("approval_token", token);

    const { data: reg, error: fetchErr } = await query.single();
    if (fetchErr || !reg) {
      return NextResponse.json({ error: "Không tìm thấy phiếu xe." }, { status: 404 });
    }

    if (token && reg.approval_token && reg.approval_token !== token) {
      return NextResponse.json({ error: "Token duyệt không hợp lệ." }, { status: 403 });
    }

    // Nếu phiếu không còn ở trạng thái pending_boss -> đã có người xử lý trước đó
    if (reg.status !== "pending_boss") {
      const { data: lastLog } = await supabaseAdmin
        .from("approval_logs")
        .select("actor_name, action, note, created_at")
        .eq("registration_id", reg.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      return NextResponse.json(
        {
          alreadyDecided: true,
          status: reg.status,
          message: `Phiếu xe ${reg.plate_number} đã được ${
            lastLog?.actor_name || "người duyệt trước"
          } xử lý. Không thể duyệt lại.`,
          decidedBy: lastLog?.actor_name || "Người duyệt trước",
          decidedAction: lastLog?.action || reg.status,
          decidedAt: lastLog?.created_at || reg.updated_at,
          note: lastLog?.note || "",
        },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const extraFields =
      decision === "reject"
        ? { reject_reason: note.trim() || "Sếp từ chối qua WxPusher" }
        : decision === "rework"
        ? { rework_note: note.trim() || "Sếp yêu cầu kiểm tra lại và đăng ký lại" }
        : {};

    // Cập nhật có điều kiện .eq("status", "pending_boss") để chống 2 người bấm cùng mili-giây
    const { data: updatedRows, error: updErr } = await supabaseAdmin
      .from("vehicle_registrations")
      .update({
        status: mapped.nextStatus,
        updated_at: nowIso,
        ...extraFields,
      })
      .eq("id", reg.id)
      .eq("status", "pending_boss")
      .select("id, status, updated_at");

    if (updErr) throw updErr;

    if (!updatedRows || updatedRows.length === 0) {
      return NextResponse.json(
        {
          alreadyDecided: true,
          message: `Phiếu xe ${reg.plate_number} vừa được người khác xử lý trước đó.`,
        },
        { status: 409 }
      );
    }

    await supabaseAdmin.from("approval_logs").insert({
      registration_id: reg.id,
      step_name: "Bước 5 - Sếp duyệt qua WxPusher",
      action: `${mapped.actionLabel} (bởi ${actorName})`,
      actor_name: actorName,
      actor_role: "boss",
      note: note.trim(),
    });

    return NextResponse.json({
      ok: true,
      alreadyDecided: false,
      status: mapped.nextStatus,
      message: `Đã ghi nhận "${mapped.actionLabel}" cho xe ${reg.plate_number} bởi ${actorName}.`,
      decidedBy: actorName,
      decidedAction: mapped.actionLabel,
      decidedAt: nowIso,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Lỗi khi ghi nhận quyết định của Sếp." },
      { status: 500 }
    );
  }
}
