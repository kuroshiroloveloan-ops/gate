"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { supabase } from "../../../lib/supabase";

function BossApproveContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params?.id;
  const token = searchParams?.get("token") || "";

  const [reg, setReg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [doneMessage, setDoneMessage] = useState("");

  useEffect(() => {
    async function fetchReg() {
      if (!id) return;
      const { data } = await supabase
        .from("vehicle_registrations")
        .select("*")
        .eq("id", id)
        .single();
      setReg(data || null);
      setLoading(false);
    }
    fetchReg();
  }, [id]);

  async function handleDecision(approved) {
    if (!reg) return;
    let reason = "";
    if (!approved) {
      reason = prompt("请输入拒绝原因 / Nhập lý do từ chối:") || "";
      if (!reason.trim()) return;
    }

    setSubmitting(true);
    try {
      const nextStatus = approved ? "boss_approved" : "rejected";
      const { error } = await supabase
        .from("vehicle_registrations")
        .update({
          status: nextStatus,
          reject_reason: approved ? null : reason.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", reg.id);
      if (error) throw error;

      await supabase.from("approval_logs").insert({
        registration_id: reg.id,
        step_name: "Bước 5 - Sếp phê duyệt",
        action: approved ? "批准进厂 / Phê duyệt vào cổng" : "拒绝 / Từ chối",
        actor_name: "Boss",
        actor_role: "boss",
        note: reason.trim(),
      });

      setReg({ ...reg, status: nextStatus, reject_reason: approved ? null : reason.trim() });
      setDoneMessage(
        approved
          ? "已批准进厂 / Đã phê duyệt cho xe vào cổng!"
          : "已拒绝该申请 / Đã từ chối phiếu xe!"
      );
    } catch (err) {
      alert("操作失败 / Lỗi xử lý: " + err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <div className="max-w-xl mx-auto p-6 text-center">加载中 / Đang tải thông tin...</div>;
  }

  if (!reg) {
    return <div className="max-w-xl mx-auto p-6 text-center text-red-600">未找到申请单 / Không tìm thấy phiếu xe.</div>;
  }

  const invalidToken = reg.approval_token && token && reg.approval_token !== token;

  return (
    <div className="max-w-xl mx-auto p-4 space-y-4">
      <div className="bg-white p-5 rounded-xl border space-y-3">
        <h1 className="text-lg font-bold">入厂车辆审批 / Phê duyệt xe vào cổng</h1>
        {invalidToken && (
          <p className="text-xs text-amber-700 bg-amber-50 p-2 rounded">
            Mã xác thực liên kết không khớp, vui lòng kiểm tra lại đường dẫn.
          </p>
        )}
        <p className="text-sm"><b>车牌 / Biển số:</b> {reg.plate_number}</p>
        <p className="text-sm"><b>车型 / Loại xe:</b> {reg.vehicle_type}</p>
        <p className="text-sm"><b>承运单位 / Đơn vị vận tải:</b> {reg.company_name}</p>
        <p className="text-sm"><b>司机 / Tài xế:</b> {reg.driver_name} ({reg.driver_phone})</p>
        <p className="text-sm"><b>事由 / Mục đích:</b> {reg.purpose}</p>
        <p className="text-sm"><b>对接部门 / Bộ phận:</b> {reg.target_department || "-"}</p>

        {reg.paper_form_url && (
          <div className="pt-2">
            <p className="text-sm font-medium mb-1">申报单照片 / Ảnh tờ khai:</p>
            <img src={reg.paper_form_url} alt="Tờ khai" className="w-full rounded-lg border object-contain max-h-96" />
          </div>
        )}

        {doneMessage && (
          <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 text-sm font-medium">{doneMessage}</div>
        )}

        <div className="flex gap-3 pt-3">
          <button
            disabled={submitting}
            onClick={() => handleDecision(true)}
            className="flex-1 bg-green-600 text-white py-2.5 rounded-lg font-semibold"
          >
            批准进厂 / Duyệt
          </button>
          <button
            disabled={submitting}
            onClick={() => handleDecision(false)}
            className="flex-1 bg-red-600 text-white py-2.5 rounded-lg font-semibold"
          >
            拒绝 / Từ chối
          </button>
        </div>
      </div>
    </div>
  );
}

export default function BossApprovePage() {
  return (
    <Suspense fallback={<div className="max-w-xl mx-auto p-6 text-center">加载中 / Đang tải...</div>}>
      <BossApproveContent />
    </Suspense>
  );
}
