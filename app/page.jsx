"use client";

import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "../lib/supabase";

const VEHICLE_TYPES = ["Xe Tải", "Container", "Xe Con"];

const DEPARTMENTS = [
  "Kinh Doanh",
  "Thu Mua",
  "Công Trình",
  "Sản Xuất",
  "QA/QC",
  "Khách Của Sếp",
];

const STATUS_LABELS = {
  gate_registered: { text: "Chờ Nhân sự xác nhận", color: "bg-slate-100 text-slate-700" },
  hr_confirmed: { text: "Chờ Bộ phận xác nhận", color: "bg-blue-100 text-blue-700" },
  dept_confirmed: { text: "Chờ Nhân sự trình Sếp", color: "bg-indigo-100 text-indigo-700" },
  dept_rejected: { text: "Bộ phận TỪ CHỐI", color: "bg-rose-100 text-rose-800" },
  rework_requested: { text: "Yêu cầu Bảo vệ đăng ký lại", color: "bg-orange-100 text-orange-800" },
  superseded: { text: "Đã gửi xe mới (bỏ qua phiếu cũ)", color: "bg-zinc-200 text-zinc-600" },
  pending_boss: { text: "Chờ Sếp phê duyệt vào cổng", color: "bg-amber-100 text-amber-800" },
  boss_approved: { text: "Sếp ĐÃ DUYỆT - Được phép vào cổng", color: "bg-emerald-100 text-emerald-800" },
  rejected: { text: "Sếp TỪ CHỐI", color: "bg-red-100 text-red-700" },
  checked_in: { text: "Đang ở trong công ty", color: "bg-cyan-100 text-cyan-800" },
  checked_out: { text: "Đã rời khỏi công ty", color: "bg-gray-200 text-gray-700" },
};

export default function HomePage() {
  const [role, setRole] = useState("gatekeeper"); // gatekeeper | hr | department | admin
  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(true);

  // Form Bước 1: Bảo vệ cổng
  const [plateNumber, setPlateNumber] = useState("");
  const [vehicleType, setVehicleType] = useState("Xe Tải");
  const [targetDepartment, setTargetDepartment] = useState("Kinh Doanh");
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [paperFile, setPaperFile] = useState(null);
  const [resubmitFromId, setResubmitFromId] = useState(null);
  const [reworkFeedbackBanner, setReworkFeedbackBanner] = useState("");
  const [handledReworkIds, setHandledReworkIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  // Bộ phận từ chối kèm lý do
  const [rejectingId, setRejectingId] = useState(null);
  const [deptRejectReason, setDeptRejectReason] = useState("");

  // Nhân sự trả lại / yêu cầu Bảo vệ đăng ký lại kèm ghi chú
  const [returningId, setReturningId] = useState(null);
  const [hrReworkNote, setHrReworkNote] = useState("");

  // Cấu hình Admin (WxPusher)
  const [appToken, setAppToken] = useState("");
  const [bossUid, setBossUid] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    fetchRegistrations();
    fetchSettings();

    const channel = supabase
      .channel("vehicle_registrations_realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "vehicle_registrations" },
        () => {
          fetchRegistrations();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const savedVehicles = useMemo(() => {
    const visited = registrations.filter(
      (r) => r.status === "checked_in" || r.status === "checked_out" || Boolean(r.check_in_time)
    );
    const sourceList = visited.length > 0 ? visited : registrations;

    const mapByPlate = new Map();
    for (const item of sourceList) {
      const key = (item.plate_number || "").trim().toUpperCase();
      if (!key) continue;
      if (!mapByPlate.has(key)) {
        mapByPlate.set(key, item);
      }
    }
    return Array.from(mapByPlate.values());
  }, [registrations]);

  function applyVehiclePreset(record, options = {}) {
    if (!record) return;
    setPlateNumber((record.plate_number || "").toUpperCase());
    if (record.vehicle_type && VEHICLE_TYPES.includes(record.vehicle_type)) {
      setVehicleType(record.vehicle_type);
    }
    if (record.target_department && DEPARTMENTS.includes(record.target_department)) {
      setTargetDepartment(record.target_department);
    }
    setDriverName(record.driver_name || "");
    setDriverPhone(record.driver_phone || "");
    setCompanyName(record.company_name || "");
    setPurpose(record.purpose || "");

    if (options.isRework) {
      setResubmitFromId(record.id);
      setHandledReworkIds((prev) => (prev.includes(record.id) ? prev : [...prev, record.id]));
      const reasonParts = [
        record.reject_reason ? `Lý do từ chối: ${record.reject_reason}` : "",
        record.rework_note ? `Yêu cầu sửa/đăng ký lại: ${record.rework_note}` : "",
      ].filter(Boolean);
      setReworkFeedbackBanner(
        reasonParts.join(" | ") || "Vui lòng kiểm tra lại thông tin với lái xe và đăng ký lại."
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function handlePlateChange(value) {
    const upper = value.toUpperCase();
    setPlateNumber(upper);

    const matched = savedVehicles.find(
      (v) => (v.plate_number || "").trim().toUpperCase() === upper.trim()
    );
    if (matched) {
      if (matched.vehicle_type && VEHICLE_TYPES.includes(matched.vehicle_type)) {
        setVehicleType(matched.vehicle_type);
      }
      if (matched.target_department && DEPARTMENTS.includes(matched.target_department)) {
        setTargetDepartment(matched.target_department);
      }
      setDriverName(matched.driver_name || "");
      setDriverPhone(matched.driver_phone || "");
      setCompanyName(matched.company_name || "");
      setPurpose(matched.purpose || "");
    }
  }

  async function fetchRegistrations() {
    const { data } = await supabase
      .from("vehicle_registrations")
      .select("*")
      .order("created_at", { ascending: false });
    setRegistrations(data || []);
    setLoading(false);
  }

  async function fetchSettings() {
    const { data } = await supabase.from("app_settings").select("*");
    if (data) {
      setAppToken(data.find((s) => s.key === "WXPUSHER_APP_TOKEN")?.value || "");
      setBossUid(data.find((s) => s.key === "WXPUSHER_BOSS_UID")?.value || "");
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await supabase.from("app_settings").upsert([
        { key: "WXPUSHER_APP_TOKEN", value: appToken.trim() },
        { key: "WXPUSHER_BOSS_UID", value: bossUid.trim() },
      ]);
      alert("Đã lưu cấu hình WxPusher thành công!");
    } catch (err) {
      alert("Lỗi lưu cấu hình: " + err.message);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCreateRegistration(e) {
    e.preventDefault();
    if (!plateNumber.trim() || !driverName.trim() || !companyName.trim()) {
      alert("Vui lòng nhập đầy đủ Biển số xe, Tên tài xế và Công ty!");
      return;
    }

    setSubmitting(true);
    try {
      let paperFormUrl = null;
      if (paperFile) {
        const ext = paperFile.name.split(".").pop();
        const fileName = `${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from("paper-forms")
          .upload(fileName, paperFile);
        if (uploadErr) throw uploadErr;

        const { data: pubData } = supabase.storage
          .from("paper-forms")
          .getPublicUrl(fileName);
        paperFormUrl = pubData.publicUrl;
      }

      const approvalToken = Math.random().toString(36).slice(2) + Date.now().toString(36);
      const ticketCode = `XE-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;

      const { data: inserted, error: insertErr } = await supabase
        .from("vehicle_registrations")
        .insert({
          ticket_code: ticketCode,
          plate_number: plateNumber.trim().toUpperCase(),
          vehicle_type: vehicleType,
          target_department: targetDepartment,
          driver_name: driverName.trim(),
          driver_phone: driverPhone.trim(),
          company_name: companyName.trim(),
          purpose: purpose.trim(),
          paper_form_url: paperFormUrl,
          status: "gate_registered",
          approval_token: approvalToken,
        })
        .select()
        .single();

      if (insertErr) throw insertErr;

      await supabase.from("approval_logs").insert({
        registration_id: inserted.id,
        step_name: resubmitFromId ? "Bước 1 - Đăng ký lại tại cổng" : "Bước 1 - Đăng ký tại cổng",
        action: resubmitFromId
          ? `Đăng ký phiếu xe mới (${ticketCode}) thay cho phiếu #${resubmitFromId}`
          : "Tạo phiếu đăng ký xe",
        actor_name: "Bảo vệ cổng",
        actor_role: "gatekeeper",
        note: reworkFeedbackBanner || "",
      });

      // Đánh dấu phiếu cũ đã được thay thế bằng phiếu mới (bỏ qua phiếu cũ)
      if (resubmitFromId) {
        await supabase
          .from("vehicle_registrations")
          .update({
            status: "superseded",
            updated_at: new Date().toISOString(),
          })
          .eq("id", resubmitFromId);

        await supabase.from("approval_logs").insert({
          registration_id: resubmitFromId,
          step_name: "Bỏ qua phiếu cũ",
          action: `Đã gửi xe mới (${ticketCode}) thay thế`,
          actor_name: "Bảo vệ cổng",
          actor_role: "gatekeeper",
          note: "",
        });
      }

      setPlateNumber("");
      setVehicleType("Xe Tải");
      setTargetDepartment("Kinh Doanh");
      setDriverName("");
      setDriverPhone("");
      setCompanyName("");
      setPurpose("");
      setPaperFile(null);
      setResubmitFromId(null);
      setReworkFeedbackBanner("");
      fetchRegistrations();
      alert(`Đăng ký xe thành công! Mã phiếu: ${ticketCode}`);
    } catch (err) {
      alert("Lỗi đăng ký: " + err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function updateStep(
    reg,
    nextStatus,
    stepName,
    actionText,
    actorRole,
    actorName,
    extraUpdates = {},
    logNote = ""
  ) {
    try {
      const updates = {
        status: nextStatus,
        updated_at: new Date().toISOString(),
        ...extraUpdates,
      };
      if (nextStatus === "checked_in") updates.check_in_time = new Date().toISOString();
      if (nextStatus === "checked_out") updates.check_out_time = new Date().toISOString();

      const { error } = await supabase
        .from("vehicle_registrations")
        .update(updates)
        .eq("id", reg.id);
      if (error) throw error;

      await supabase.from("approval_logs").insert({
        registration_id: reg.id,
        step_name: stepName,
        action: actionText,
        actor_name: actorName,
        actor_role: actorRole,
        note: logNote,
      });

      fetchRegistrations();
    } catch (err) {
      alert("Lỗi cập nhật: " + err.message);
    }
  }

  async function handleDepartmentReject(e, reg) {
    e.preventDefault();
    if (!deptRejectReason.trim()) {
      alert("Vui lòng nhập lý do từ chối!");
      return;
    }

    const reasonText = deptRejectReason.trim();
    const deptName = reg.target_department || "Bộ phận tiếp nhận";

    await updateStep(
      reg,
      "dept_rejected",
      "Bước 3 - Bộ phận từ chối",
      `Bộ phận (${deptName}) từ chối tiếp nhận`,
      "department",
      deptName,
      { reject_reason: reasonText, rework_note: null },
      reasonText
    );

    setRejectingId(null);
    setDeptRejectReason("");
  }

  async function handleHrReturnToGate(e, reg) {
    e.preventDefault();
    const noteText =
      hrReworkNote.trim() ||
      "Yêu cầu Bảo vệ xác nhận lại thông tin với lái xe và đăng ký lại";

    await updateStep(
      reg,
      "rework_requested",
      "Nhân sự trả lại Bảo vệ",
      "Yêu cầu Bảo vệ xác nhận lại với lái xe & đăng ký lại",
      "hr",
      "Nhân sự",
      { rework_note: noteText },
      noteText
    );

    setReturningId(null);
    setHrReworkNote("");
  }

  async function handleDeleteRegistration(reg) {
    const ok = confirm(
      `Bạn có chắc muốn xóa phiếu xe biển số ${reg.plate_number} không? Thao tác này sẽ xóa cả lịch sử duyệt liên quan.`
    );
    if (!ok) return;

    try {
      await supabase.from("approval_logs").delete().eq("registration_id", reg.id);
      const { error } = await supabase
        .from("vehicle_registrations")
        .delete()
        .eq("id", reg.id);
      if (error) throw error;

      fetchRegistrations();
    } catch (err) {
      alert("Lỗi xóa phiếu: " + err.message);
    }
  }

  async function handleNotifyBoss(reg) {
    try {
      await updateStep(
        reg,
        "pending_boss",
        "Bước 4 - Nhân sự trình Sếp",
        "Gửi yêu cầu phê duyệt tới Sếp",
        "hr",
        "Nhân sự"
      );

      const res = await fetch("/api/notify-boss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationId: reg.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert("Lỗi gửi WxPusher: " + (json.error || "Không xác định"));
        return;
      }
      alert("Đã gửi thông báo WeChat / WxPusher (3 nút duyệt) cho Sếp!");
    } catch (err) {
      alert("Lỗi kết nối: " + err.message);
    }
  }

  function handleExportExcel() {
    const rows = registrations.map((r, idx) => ({
      STT: idx + 1,
      "Mã phiếu": r.ticket_code || "",
      "Biển số xe": r.plate_number,
      "Loại xe": r.vehicle_type,
      "Bộ phận cần gặp": r.target_department || "",
      "Công ty / Đơn vị": r.company_name,
      "Tên tài xế": r.driver_name,
      "SĐT tài xế": r.driver_phone,
      "Mục đích": r.purpose,
      "Trạng thái": STATUS_LABELS[r.status]?.text || r.status,
      "Lý do từ chối": r.reject_reason || "",
      "Yêu cầu đăng ký lại": r.rework_note || "",
      "Giờ vào cổng": r.check_in_time ? new Date(r.check_in_time).toLocaleString("vi-VN") : "",
      "Giờ ra cổng": r.check_out_time ? new Date(r.check_out_time).toLocaleString("vi-VN") : "",
      "Link ảnh tờ khai": r.paper_form_url || "",
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "XeRaVao");
    XLSX.writeFile(wb, "BaoCaoXeRaVao.xlsx");
  }

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Header */}
        <div className="bg-white p-4 rounded-xl border flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Kiểm Soát Xe Ra Vào Cổng</h1>
            <p className="text-xs text-slate-500">Quy trình phê duyệt 6 bước &amp; đồng bộ realtime</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                setRejectingId(null);
                setDeptRejectReason("");
                setReturningId(null);
                setHrReworkNote("");
              }}
              className="border rounded-lg px-3 py-2 text-sm font-medium bg-white"
            >
              <option value="gatekeeper">Vai trò: Bảo vệ cổng</option>
              <option value="hr">Vai trò: Nhân sự</option>
              <option value="department">Vai trò: Bộ phận tiếp nhận</option>
              <option value="admin">Vai trò: Admin</option>
            </select>
            <button
              onClick={handleExportExcel}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold px-3.5 py-2 rounded-lg"
            >
              Xuất Excel (.xlsx)
            </button>
          </div>
        </div>

        {/* Form Bước 1: Bảo vệ cổng */}
        {role === "gatekeeper" && (
          <form onSubmit={handleCreateRegistration} className="bg-white p-4 rounded-xl border space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <h2 className="font-semibold text-slate-800">
                {resubmitFromId ? "Bước 1: Đăng ký lại xe (sau phản hồi)" : "Bước 1: Đăng ký xe tại cổng"}
              </h2>

              {savedVehicles.length > 0 && (
                <select
                  aria-label="Chọn nhanh xe cũ đã từng vào"
                  defaultValue=""
                  onChange={(e) => {
                    const found = savedVehicles.find((v) => String(v.id) === e.target.value);
                    if (found) applyVehiclePreset(found);
                  }}
                  className="border border-blue-200 bg-blue-50 text-blue-900 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="">-- Đề xuất nhanh xe cũ đã vào ({savedVehicles.length} xe) --</option>
                  {savedVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate_number} - {v.company_name} ({v.driver_name || "Không tên"})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {reworkFeedbackBanner && (
              <div className="bg-orange-50 border border-orange-300 text-orange-900 rounded-xl p-3 text-xs flex items-start justify-between gap-2">
                <div>
                  <b>Nội dung yêu cầu sửa / đăng ký lại:</b> {reworkFeedbackBanner}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResubmitFromId(null);
                    setReworkFeedbackBanner("");
                  }}
                  className="text-orange-700 underline shrink-0"
                >
                  Bỏ ghi chú
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                list="saved-plates-list"
                placeholder="Biển số xe (VD: 99G01279)"
                value={plateNumber}
                onChange={(e) => handlePlateChange(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm bg-white"
              />
              <datalist id="saved-plates-list">
                {savedVehicles.map((v) => (
                  <option
                    key={v.id}
                    value={v.plate_number}
                    label={`${v.company_name} - ${v.driver_name || ""} (${v.purpose || ""})`}
                  />
                ))}
              </datalist>

              <select
                aria-label="Loại xe"
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm bg-white"
              >
                {VEHICLE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>

              <select
                aria-label="Bộ phận cần gặp"
                value={targetDepartment}
                onChange={(e) => setTargetDepartment(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm bg-white"
              >
                {DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    BP: {dept}
                  </option>
                ))}
              </select>

              <input
                type="text"
                placeholder="Tên tài xế"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm bg-white"
              />

              <input
                type="text"
                placeholder="SĐT tài xế"
                value={driverPhone}
                onChange={(e) => setDriverPhone(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm bg-white"
              />

              <input
                type="text"
                placeholder="Công ty / Đơn vị vận tải"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm bg-white"
              />
            </div>

            <div>
              <input
                type="text"
                placeholder="Mục đích vào cổng"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm bg-white"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setPaperFile(e.target.files?.[0] || null)}
                className="text-sm text-slate-600"
              />
              <button
                type="submit"
                disabled={submitting}
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2 rounded-lg text-sm"
              >
                {submitting ? "Đang gửi..." : resubmitFromId ? "Gửi đăng ký lại" : "Gửi đăng ký"}
              </button>
            </div>
          </form>
        )}

        {/* Cấu hình Admin */}
        {role === "admin" && (
          <form onSubmit={handleSaveSettings} className="bg-white p-4 rounded-xl border space-y-3">
            <h2 className="font-semibold text-slate-800">Cấu hình thông báo WxPusher</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">WXPUSHER_APP_TOKEN</label>
                <input
                  type="text"
                  placeholder="AT_..."
                  value={appToken}
                  onChange={(e) => setAppToken(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">WXPUSHER_BOSS_UID</label>
                <input
                  type="text"
                  placeholder="UID_..."
                  value={bossUid}
                  onChange={(e) => setBossUid(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="bg-slate-900 text-white text-sm font-semibold px-4 py-2 rounded-lg"
            >
              {savingSettings ? "Đang lưu..." : "Lưu cấu hình"}
            </button>
          </form>
        )}

        {/* Danh sách phiếu xe */}
        <div className="space-y-3">
          {loading ? (
            <div className="bg-white p-6 rounded-xl border text-center text-sm text-slate-500">
              Đang tải dữ liệu...
            </div>
          ) : registrations.length === 0 ? (
            <div className="bg-white p-6 rounded-xl border text-center text-sm text-slate-500">
              Chưa có phiếu đăng ký xe nào.
            </div>
          ) : (
            registrations.map((reg) => {
              const badge = STATUS_LABELS[reg.status] || { text: reg.status, color: "bg-slate-100 text-slate-700" };
              const isRejectingThis = rejectingId === reg.id;
              const isReturningThis = returningId === reg.id;
              const canHrSendBackToGate =
                role === "hr" && ["dept_rejected", "rejected"].includes(reg.status);
              const showReworkButton =
                role === "gatekeeper" &&
                ["dept_rejected", "rejected", "rework_requested"].includes(reg.status) &&
                !handledReworkIds.includes(reg.id) &&
                resubmitFromId !== reg.id;

              return (
                <div key={reg.id} className="bg-white p-4 rounded-xl border space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                    <div className="space-y-1 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-blue-700">{reg.plate_number}</span>
                        {reg.ticket_code && (
                          <span className="text-xs font-mono bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                            {reg.ticket_code}
                          </span>
                        )}
                        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${badge.color}`}>
                          {badge.text}
                        </span>
                        <span className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                          {reg.vehicle_type}
                        </span>
                        {reg.target_department && (
                          <span className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                            BP: {reg.target_department}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-700">
                        <b>Công ty:</b> {reg.company_name} | <b>Tài xế:</b> {reg.driver_name} ({reg.driver_phone})
                      </p>
                      <p className="text-slate-700">
                        <b>Mục đích:</b> {reg.purpose}
                      </p>
                      {reg.reject_reason && (
                        <p className="text-red-600 font-medium">
                          <b>Lý do từ chối:</b> {reg.reject_reason}
                        </p>
                      )}
                      {reg.rework_note && (
                        <p className="text-orange-700 font-medium">
                          <b>Yêu cầu đăng ký lại:</b> {reg.rework_note}
                        </p>
                      )}
                      {reg.paper_form_url && (
                        <a
                          href={reg.paper_form_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-xs text-blue-600 underline"
                        >
                          Xem ảnh tờ khai
                        </a>
                      )}
                    </div>

                    {/* Nút hành động theo từng vai trò */}
                    <div className="flex flex-wrap gap-2">
                      {role === "hr" && reg.status === "gate_registered" && (
                        <button
                          onClick={() =>
                            updateStep(reg, "hr_confirmed", "Bước 2 - Nhân sự kiểm tra", "Xác nhận thông tin hợp lệ", "hr", "Nhân sự")
                          }
                          className="bg-blue-600 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Nhân sự xác nhận
                        </button>
                      )}

                      {role === "department" && reg.status === "hr_confirmed" && (
                        <>
                          <button
                            onClick={() => {
                              setRejectingId(null);
                              setDeptRejectReason("");
                              updateStep(
                                reg,
                                "dept_confirmed",
                                "Bước 3 - Bộ phận xác nhận",
                                "Bộ phận đồng ý tiếp nhận",
                                "department",
                                reg.target_department || "Bộ phận",
                                { reject_reason: null, rework_note: null }
                              );
                            }}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                          >
                            Bộ phận xác nhận
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (isRejectingThis) {
                                setRejectingId(null);
                                setDeptRejectReason("");
                              } else {
                                setRejectingId(reg.id);
                                setDeptRejectReason(reg.reject_reason || "");
                              }
                            }}
                            className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                          >
                            Từ chối
                          </button>
                        </>
                      )}

                      {canHrSendBackToGate && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isReturningThis) {
                              setReturningId(null);
                              setHrReworkNote("");
                            } else {
                              setReturningId(reg.id);
                              setHrReworkNote(
                                reg.rework_note ||
                                  `Yêu cầu Bảo vệ kiểm tra lại (${reg.reject_reason || "thông tin xe/lái xe"}) và đăng ký lại`
                              );
                            }
                          }}
                          className="bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Yêu cầu Bảo vệ đăng ký lại
                        </button>
                      )}

                      {showReworkButton && (
                        <button
                          type="button"
                          onClick={() => applyVehiclePreset(reg, { isRework: true })}
                          className="bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Sửa &amp; đăng ký lại
                        </button>
                      )}

                      {role === "hr" && reg.status === "dept_confirmed" && (
                        <button
                          onClick={() => handleNotifyBoss(reg)}
                          className="bg-amber-600 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Trình Sếp phê duyệt
                        </button>
                      )}

                      {role === "gatekeeper" && reg.status === "boss_approved" && (
                        <button
                          onClick={() =>
                            updateStep(reg, "checked_in", "Bước 6 - Bảo vệ cho xe vào", "Xác nhận xe vào cổng", "gatekeeper", "Bảo vệ cổng")
                          }
                          className="bg-emerald-600 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Cho xe vào cổng
                        </button>
                      )}

                      {role === "gatekeeper" && reg.status === "checked_in" && (
                        <button
                          onClick={() =>
                            updateStep(reg, "checked_out", "Bước 6 - Bảo vệ xác nhận xe ra", "Xác nhận xe rời cổng", "gatekeeper", "Bảo vệ cổng")
                          }
                          className="bg-slate-800 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Xác nhận xe ra
                        </button>
                      )}

                      {role === "admin" && (
                        <button
                          onClick={() => handleDeleteRegistration(reg)}
                          className="bg-red-600 hover:bg-red-700 text-white text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Xóa phiếu
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Form nhập lý do khi Bộ phận bấm Từ chối */}
                  {role === "department" && reg.status === "hr_confirmed" && isRejectingThis && (
                    <form
                      onSubmit={(e) => handleDepartmentReject(e, reg)}
                      className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        type="text"
                        placeholder="Nhập lý do bộ phận từ chối (bắt buộc)..."
                        value={deptRejectReason}
                        onChange={(e) => setDeptRejectReason(e.target.value)}
                        className="flex-1 border border-rose-300 bg-white rounded-lg px-3 py-2 text-sm"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold px-4 py-2 rounded-lg"
                        >
                          Xác nhận từ chối
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setDeptRejectReason("");
                          }}
                          className="bg-white border text-slate-700 text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Form Nhân sự phản hồi / yêu cầu Bảo vệ xác nhận lại với lái xe & đăng ký lại */}
                  {canHrSendBackToGate && isReturningThis && (
                    <form
                      onSubmit={(e) => handleHrReturnToGate(e, reg)}
                      className="bg-orange-50 border border-orange-200 rounded-xl p-3 flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        type="text"
                        placeholder="Nhập yêu cầu cho Bảo vệ (VD: Kiểm tra lại biển số/tên lái xe với lái xe rồi đăng ký mới)..."
                        value={hrReworkNote}
                        onChange={(e) => setHrReworkNote(e.target.value)}
                        className="flex-1 border border-orange-300 bg-white rounded-lg px-3 py-2 text-sm"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="bg-orange-700 hover:bg-orange-800 text-white text-xs font-semibold px-4 py-2 rounded-lg"
                        >
                          Gửi yêu cầu cho Bảo vệ
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReturningId(null);
                            setHrReworkNote("");
                          }}
                          className="bg-white border text-slate-700 text-xs font-semibold px-3 py-2 rounded-lg"
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
