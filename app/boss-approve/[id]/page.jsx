"use client";

import React, { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { supabase } from "../../../lib/supabase";

const STATUS_INFO = {
  gate_registered: {
    label: "Chờ Nhân sự xác nhận / 待人事确认",
    box: "bg-slate-100 text-slate-800 border-slate-300",
  },
  hr_confirmed: {
    label: "Chờ Bộ phận xác nhận / 待部门确认",
    box: "bg-blue-50 text-blue-800 border-blue-200",
  },
  dept_confirmed: {
    label: "Chờ Nhân sự trình Sếp / 待人事呈报",
    box: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  pending_boss: {
    label: "CHƯA DUYỆT — Đang chờ Sếp xác nhận / 待审批",
    box: "bg-amber-50 text-amber-900 border-amber-300",
  },
  boss_approved: {
    label: "✅ ĐÃ XÁC NHẬN DUYỆT (Được phép vào cổng) / 已批准进厂",
    box: "bg-emerald-50 text-emerald-900 border-emerald-300",
  },
  rejected: {
    label: "❌ ĐÃ TỪ CHỐI / 已拒绝",
    box: "bg-red-50 text-red-900 border-red-300",
  },
  checked_in: {
    label: "✅ ĐÃ XÁC NHẬN DUYỆT & ĐÃ VÀO CỔNG / 已批准且已进厂",
    box: "bg-cyan-50 text-cyan-900 border-cyan-300",
  },
  checked_out: {
    label: "✅ ĐÃ XÁC NHẬN DUYỆT & ĐÃ RỜI CỔNG / 已批准且已出厂",
    box: "bg-gray-100 text-gray-800 border-gray-300",
  },
};

export default function BossApprovePage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params?.id;
  const token = searchParams?.get("token") || "";
  const initialMode = searchParams?.get("mode") || "";

  const [reg, setReg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showRejectBox, setShowRejectBox] = useState(initialMode === "reject");
  const [rejectReason, setRejectReason] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!id) return;
    loadRegistration();
  }, [id]);

  async function loadRegistration() {
    setLoading(true);
    const { data } = await supabase
      .from("vehicle_registrations")
      .select("*")
      .eq("id", id)
      .single();
    setReg(data || null);
    if (data?.reject_reason) setRejectReason(data.reject_reason);
    setLoading(false);
  }

  async function handleApprove() {
    if (!reg) return;
    setSaving(true);
    setMessage("");
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from("vehicle_registrations")
        .update({
          status: "boss_approved",
          reject_reason: null,
          updated_at: nowIso,
        })
        .eq("id", reg.id);
      if (error) throw error;

      await supabase.from("approval_logs").insert({
        registration_id: reg.id,
        step_name: "Bước 5 - Sếp phê duyệt",
        action: "批准进厂 / Xác nhận duyệt cho xe vào cổng",
        actor_name: "Boss",
        actor_role: "boss",
        note: "",
      });

      setShowRejectBox(false);
      setMessage("Đã xác nhận duyệt! Trạng thái đã được lưu lên hệ thống.");
      await loadRegistration();
    } catch (err) {
      setMessage("Lỗi: " + err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleReject(e) {
    e.preventDefault();
    if (!reg) return;
    if (!rejectReason.trim()) {
      setMessage("Vui lòng nhập lý do từ chối / 请输入拒绝原因");
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from("vehicle_registrations")
        .update({
          status: "rejected",
          reject_reason: rejectReason.trim(),
          updated_at: nowIso,
        })
        .eq("id", reg.id);
      if (error) throw error;

      await supabase.from("approval_logs").insert({
        registration_id: reg.id,
        step_name: "Bước 5 - Sếp từ chối",
        action: "拒绝进厂 / Từ chối xe vào cổng",
        actor_name: "Boss",
        actor_role: "boss",
        note: rejectReason.trim(),
      });

      setMessage("Đã lưu trạng thái TỪ CHỐI.");
      await loadRegistration();
    } catch (err) {
      setMessage("Lỗi: " + err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 p-5 flex items-center justify-center text-sm text-slate-600">
        Đang tải thông tin phiếu xe...
      </div>
    );
  }

  if (!reg) {
    return (
      <div className="min-h-screen bg-slate-50 p-5 flex items-center justify-center text-sm text-red-600">
        Không tìm thấy phiếu đăng ký xe / 未找到该单据.
      </div>
    );
  }

  const invalidToken = reg.approval_token && token && reg.approval_token !== token;
  const statusObj = STATUS_INFO[reg.status] || {
    label: reg.status,
    box: "bg-slate-100 text-slate-800 border-slate-300",
  };
  const isAlreadyDecided = ["boss_approved", "checked_in", "checked_out"].includes(reg.status);

  return (
    <div className="min-h-screen bg-slate-50 p-4">
      <div className="max-w-md mx-auto bg-white rounded-2xl border p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-bold text-slate-900">Phê Duyệt Xe Vào Cổng / 车辆审批</h1>
          <button
            onClick={loadRegistration}
            className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg"
          >
            Làm mới
          </button>
        </div>

        {/* Banner trạng thái nổi bật để thoát ra vào lại là nhận biết ngay */}
        <div className={`border rounded-xl p-3 font-bold text-sm text-center ${statusObj.box}`}>
          {statusObj.label}
        </div>

        {reg.updated_at && (
          <p className="text-xs text-slate-500 text-center">
            Cập nhật gần nhất: {new Date(reg.updated_at).toLocaleString("vi-VN")}
          </p>
        )}

        {invalidToken && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-lg">
            Liên kết xác thực không khớp.
          </div>
        )}

        {message && (
          <div className="bg-blue-50 border border-blue-200 text-blue-800 text-xs font-medium p-3 rounded-lg">
            {message}
          </div>
        )}

        <div className="bg-slate-50 rounded-xl p-3.5 border text-sm space-y-1.5">
          <div><b>Mã phiếu / 单号:</b> {reg.ticket_code || "-"}</div>
          <div><b>Biển số / 车牌:</b> <span className="font-bold text-blue-700">{reg.plate_number}</span></div>
          <div><b>Loại xe / 车型:</b> {reg.vehicle_type || "-"}</div>
          <div><b>Đơn vị / 承运单位:</b> {reg.company_name}</div>
          <div><b>Tài xế / 司机:</b> {reg.driver_name} ({reg.driver_phone})</div>
          <div><b>Mục đích / 事由:</b> {reg.purpose}</div>
          <div><b>Bộ phận / 对接部门:</b> {reg.target_department || "-"}</div>
          {reg.reject_reason && (
            <div className="text-red-700 pt-1">
              <b>Lý do từ chối / 拒绝原因:</b> {reg.reject_reason}
            </div>
          )}
        </div>

        {reg.paper_form_url && (
          <div>
            <p className="text-xs font-semibold text-slate-700 mb-1.5">Ảnh tờ khai / 纸质单据:</p>
            <img
              src={reg.paper_form_url}
              alt="Ảnh tờ khai"
              className="w-full rounded-xl border object-contain max-h-72 bg-slate-100"
            />
          </div>
        )}

        {!isAlreadyDecided ? (
          <div className="space-y-2.5 pt-1">
            <button
              onClick={handleApprove}
              disabled={saving}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl text-sm"
            >
              {saving ? "Đang xử lý..." : "✅ XÁC NHẬN DUYỆT / 批准进厂"}
            </button>

            <button
              type="button"
              onClick={() => setShowRejectBox((prev) => !prev)}
              disabled={saving}
              className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-3 rounded-xl text-sm"
            >
              ❌ TỪ CHỐI / 拒绝
            </button>

            {showRejectBox && (
              <form onSubmit={handleReject} className="space-y-2 pt-2 border-t">
                <input
                  type="text"
                  placeholder="Nhập lý do từ chối / 请输入拒绝原因..."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full bg-red-700 text-white font-semibold py-2.5 rounded-lg text-sm"
                >
                  Xác nhận từ chối
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="text-center text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 font-medium">
            Phiếu này đã được xác nhận trên hệ thống. Bạn có thể đóng trang hoặc mở lại bất kỳ lúc nào để kiểm tra.
          </div>
        )}
      </div>
    </div>
  );
}
