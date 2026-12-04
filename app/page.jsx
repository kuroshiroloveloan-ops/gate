"use client";

import React, { useEffect, useState } from "react";
import imageCompression from "browser-image-compression";
import * as XLSX from "xlsx";
import { supabase } from "../lib/supabase";

const STATUS_META = {
  pending_hr: { label: "Chờ Nhân sự kiểm tra", color: "bg-orange-100 text-orange-800" },
  pending_dept: { label: "Chờ Bộ phận xác nhận", color: "bg-blue-100 text-blue-800" },
  dept_confirmed: { label: "Bộ phận đã xác nhận - Chờ Nhân sự trình Sếp", color: "bg-purple-100 text-purple-800" },
  pending_boss: { label: "Chờ Sếp phê duyệt vào cổng", color: "bg-yellow-100 text-yellow-800" },
  boss_approved: { label: "Sếp ĐÃ DUYỆT - Được phép vào cổng", color: "bg-green-100 text-green-800" },
  checked_in: { label: "Đang ở trong công ty", color: "bg-cyan-100 text-cyan-800" },
  checked_out: { label: "Đã rời khỏi công ty", color: "bg-slate-200 text-slate-800" },
  rejected: { label: "Từ chối / Không được vào", color: "bg-red-100 text-red-800" },
};

export default function GateControlPage() {
  const [vehicles, setVehicles] = useState([]);
  const [role, setRole] = useState("gatekeeper");
  const [deptName, setDeptName] = useState("Thu mua");
  const [form, setForm] = useState({
    plate_number: "",
    vehicle_type: "Xe tải",
    driver_name: "",
    driver_phone: "",
    company_name: "",
    purpose: "",
  });
  const [photoFile, setPhotoFile] = useState(null);
  const [wxToken, setWxToken] = useState("");
  const [wxUid, setWxUid] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadVehicles() {
    const { data } = await supabase
      .from("vehicle_registrations")
      .select("*")
      .order("created_at", { ascending: false });
    if (data) setVehicles(data);
  }

  async function loadSettings() {
    const { data } = await supabase.from("app_settings").select("*");
    if (data) {
      setWxToken(data.find((s) => s.key === "WXPUSHER_APP_TOKEN")?.value || "");
      setWxUid(data.find((s) => s.key === "WXPUSHER_BOSS_UID")?.value || "");
    }
  }

  useEffect(() => {
    loadVehicles();
    loadSettings();

    const channel = supabase
      .channel("vehicles-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "vehicle_registrations" }, () => {
        loadVehicles();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  async function addLog(registrationId, stepName, action, actorName, note = "") {
    await supabase.from("approval_logs").insert({
      registration_id: registrationId,
      step_name: stepName,
      action,
      actor_name: actorName,
      actor_role: role,
      note,
    });
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (!photoFile) return alert("Vui lòng chụp hoặc chọn ảnh tờ khai!");
    setLoading(true);
    try {
      let fileToUpload = photoFile;
      try {
        fileToUpload = await imageCompression(photoFile, {
          maxSizeMB: 0.4,
          maxWidthOrHeight: 1600,
          useWebWorker: false,
        });
      } catch {
        fileToUpload = photoFile;
      }

      const code = `XE-${Date.now()}`;
      const filePath = `${code}.jpg`;
      const { error: uploadErr } = await supabase.storage
        .from("declaration-forms")
        .upload(filePath, fileToUpload, {
          contentType: fileToUpload.type || "image/jpeg",
          upsert: true,
        });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from("declaration-forms")
        .getPublicUrl(filePath);

      const { data: created, error: insErr } = await supabase
        .from("vehicle_registrations")
        .insert({
          ticket_code: code,
          ...form,
          plate_number: form.plate_number.toUpperCase().trim(),
          paper_form_url: urlData.publicUrl,
          status: "pending_hr",
        })
        .select()
        .single();
      if (insErr) throw insErr;

      await addLog(created.id, "Bước 1 - Tại cổng", "Tạo phiếu & tải ảnh tờ khai", "Bảo vệ cổng");
      setForm({
        plate_number: "",
        vehicle_type: "Xe tải",
        driver_name: "",
        driver_phone: "",
        company_name: "",
        purpose: "",
      });
      setPhotoFile(null);
      await loadVehicles();
      alert("Đã gửi phiếu cho Nhân sự!");
    } catch (err) {
      alert("Lỗi tạo phiếu: " + err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleHrTransfer(id, targetDept) {
    if (!targetDept) return alert("Chọn bộ phận tiếp nhận!");
    await supabase
      .from("vehicle_registrations")
      .update({ status: "pending_dept", target_department: targetDept, updated_at: new Date().toISOString() })
      .eq("id", id);
    await addLog(id, "Bước 2 - Nhân sự", `Chuyển bộ phận: ${targetDept}`, "Nhân sự");
    loadVehicles();
  }

  async function handleDeptConfirm(id) {
    await supabase
      .from("vehicle_registrations")
      .update({ status: "dept_confirmed", updated_at: new Date().toISOString() })
      .eq("id", id);
    await addLog(id, "Bước 3 - Bộ phận", "Xác nhận đúng thông tin xe", `Bộ phận ${deptName}`);
    loadVehicles();
  }

  async function handleHrSubmitBoss(id) {
    await supabase
      .from("vehicle_registrations")
      .update({ status: "pending_boss", updated_at: new Date().toISOString() })
      .eq("id", id);
    await addLog(id, "Bước 4 - Nhân sự", "Trình Sếp phê duyệt (gửi WeChat)", "Nhân sự");
    const res = await fetch("/api/notify-boss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registrationId: id }),
    });
    const out = await res.json();
    alert(res.ok ? "Đã gửi thông báo WeChat cho Sếp!" : "Lỗi gửi WeChat: " + (out.error || ""));
    loadVehicles();
  }

  async function handleReject(id) {
    const reason = prompt("Nhập lý do từ chối:");
    if (!reason) return;
    await supabase
      .from("vehicle_registrations")
      .update({ status: "rejected", reject_reason: reason, updated_at: new Date().toISOString() })
      .eq("id", id);
    await addLog(id, "Từ chối", "Từ chối phiếu xe", role, reason);
    loadVehicles();
  }

  async function handleCheckIn(id) {
    await supabase
      .from("vehicle_registrations")
      .update({ status: "checked_in", checked_in_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", id);
    await addLog(id, "Bước 6 - Vào cổng", "Xác nhận xe vào cổng", "Bảo vệ cổng");
    loadVehicles();
  }

  async function handleCheckOut(id) {
    await supabase
      .from("vehicle_registrations")
      .update({ status: "checked_out", checked_out_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", id);
    await addLog(id, "Bước 6 - Ra cổng", "Xác nhận xe rời công ty", "Bảo vệ cổng");
    loadVehicles();
  }

  async function handleAdminDelete(id, plate) {
    if (!confirm(`Xoá vĩnh viễn phiếu xe ${plate}?`)) return;
    const { error } = await supabase.from("vehicle_registrations").delete().eq("id", id);
    if (error) return alert("Lỗi xoá: " + error.message);
    setVehicles((prev) => prev.filter((v) => v.id !== id));
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    await supabase.from("app_settings").upsert([
      { key: "WXPUSHER_APP_TOKEN", value: wxToken.trim(), updated_at: new Date().toISOString() },
      { key: "WXPUSHER_BOSS_UID", value: wxUid.trim(), updated_at: new Date().toISOString() },
    ]);
    alert("Đã lưu cấu hình WeChat WxPusher!");
  }

  function exportExcel() {
    const rows = vehicles.map((v) => ({
      "Mã phiếu": v.ticket_code,
      "Biển số": v.plate_number,
      "Loại xe": v.vehicle_type,
      "Tài xế": v.driver_name,
      "SĐT": v.driver_phone,
      "Đơn vị vận tải": v.company_name,
      "Mục đích": v.purpose,
      "Bộ phận": v.target_department || "",
      "Trạng thái": STATUS_META[v.status]?.label || v.status,
      "Giờ vào": v.checked_in_at || "",
      "Giờ ra": v.checked_out_at || "",
      "Ảnh tờ khai": v.paper_form_url,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "DanhSachXe");
    XLSX.writeFile(wb, "BaoCaoXeRaVao.xlsx");
  }

  return (
    <div className="max-w-6xl mx-auto p-4 space-y-6">
      <div className="bg-white p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Kiểm Soát Xe Ra Vào Cổng</h1>
          <p className="text-sm text-slate-500">Quy trình phê duyệt 6 bước & đồng bộ realtime</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={role} onChange={(e) => setRole(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
            <option value="gatekeeper">Vai trò: Bảo vệ cổng</option>
            <option value="hr">Vai trò: Nhân sự</option>
            <option value="department">Vai trò: Bộ phận tiếp nhận</option>
            <option value="admin">Vai trò: Admin</option>
          </select>
          {role === "department" && (
            <select value={deptName} onChange={(e) => setDeptName(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
              <option value="Thu mua">Thu mua</option>
              <option value="Kinh doanh">Kinh doanh</option>
              <option value="Sản xuất">Sản xuất</option>
              <option value="Kho">Kho</option>
              <option value="Kỹ thuật">Kỹ thuật</option>
            </select>
          )}
          <button onClick={exportExcel} className="bg-emerald-600 text-white px-3 py-2 rounded-lg text-sm font-medium">
            Xuất Excel (.xlsx)
          </button>
        </div>
      </div>

      {role === "gatekeeper" && (
        <form onSubmit={handleCreate} className="bg-white p-4 rounded-xl border grid grid-cols-1 md:grid-cols-3 gap-3">
          <h2 className="md:col-span-3 font-semibold text-base">Bước 1: Đăng ký xe tại cổng</h2>
          <input required placeholder="Biển số xe (VD: 99C-123.45)" value={form.plate_number} onChange={(e) => setForm({ ...form, plate_number: e.target.value })} className="border rounded-lg px-3 py-2" />
          <input required placeholder="Loại xe" value={form.vehicle_type} onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })} className="border rounded-lg px-3 py-2" />
          <input required placeholder="Tên tài xế" value={form.driver_name} onChange={(e) => setForm({ ...form, driver_name: e.target.value })} className="border rounded-lg px-3 py-2" />
          <input required placeholder="SĐT tài xế" value={form.driver_phone} onChange={(e) => setForm({ ...form, driver_phone: e.target.value })} className="border rounded-lg px-3 py-2" />
          <input required placeholder="Công ty / Đơn vị vận tải" value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} className="border rounded-lg px-3 py-2" />
          <input required placeholder="Mục đích vào cổng" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className="border rounded-lg px-3 py-2" />
          <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-3">
            <input type="file" accept="image/*" capture="environment" onChange={(e) => setPhotoFile(e.target.files?.[0] || null)} className="text-sm" />
            <button disabled={loading} className="bg-blue-600 text-white px-5 py-2.5 rounded-lg font-medium">
              {loading ? "Đang nén & gửi..." : "Gửi đăng ký"}
            </button>
          </div>
        </form>
      )}

      {role === "admin" && (
        <form onSubmit={handleSaveSettings} className="bg-white p-4 rounded-xl border space-y-3">
          <h2 className="font-semibold text-base">Cấu hình thông báo WeChat (WxPusher)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input placeholder="WXPUSHER_APP_TOKEN (AT_...)" value={wxToken} onChange={(e) => setWxToken(e.target.value)} className="border rounded-lg px-3 py-2" />
            <input placeholder="WXPUSHER_BOSS_UID (UID_..., cách nhau dấu phẩy)" value={wxUid} onChange={(e) => setWxUid(e.target.value)} className="border rounded-lg px-3 py-2" />
          </div>
          <button className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-medium">Lưu cấu hình</button>
        </form>
      )}

      <div className="space-y-3">
        {vehicles.map((v) => {
          const badge = STATUS_META[v.status] || { label: v.status, color: "bg-slate-100 text-slate-800" };
          return (
            <div key={v.id} className="bg-white p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-lg text-blue-700">{v.plate_number}</span>
                  <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${badge.color}`}>{badge.label}</span>
                  {v.target_department && <span className="text-xs bg-slate-100 px-2 py-1 rounded">BP: {v.target_department}</span>}
                </div>
                <p className="text-sm"><b>Công ty:</b> {v.company_name} | <b>Tài xế:</b> {v.driver_name} ({v.driver_phone})</p>
                <p className="text-sm text-slate-600"><b>Mục đích:</b> {v.purpose}</p>
                {v.reject_reason && <p className="text-sm text-red-600"><b>Lý do từ chối:</b> {v.reject_reason}</p>}
                {v.paper_form_url && (
                  <a href={v.paper_form_url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 underline inline-block mt-1">
                    Xem ảnh tờ khai
                  </a>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {role === "hr" && v.status === "pending_hr" && (
                  <>
                    <button onClick={() => handleHrTransfer(v.id, "Thu mua")} className="bg-blue-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Chuyển Thu mua</button>
                    <button onClick={() => handleHrTransfer(v.id, "Kho")} className="bg-blue-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Chuyển Kho</button>
                    <button onClick={() => handleHrTransfer(v.id, "Sản xuất")} className="bg-blue-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Chuyển Sản xuất</button>
                    <button onClick={() => handleReject(v.id)} className="bg-red-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Từ chối</button>
                  </>
                )}

                {role === "department" && v.status === "pending_dept" && v.target_department === deptName && (
                  <>
                    <button onClick={() => handleDeptConfirm(v.id)} className="bg-indigo-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Xác nhận đúng thông tin xe</button>
                    <button onClick={() => handleReject(v.id)} className="bg-red-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Từ chối</button>
                  </>
                )}

                {role === "hr" && v.status === "dept_confirmed" && (
                  <button onClick={() => handleHrSubmitBoss(v.id)} className="bg-purple-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Trình Sếp phê duyệt</button>
                )}

                {role === "gatekeeper" && v.status === "boss_approved" && (
                  <button onClick={() => handleCheckIn(v.id)} className="bg-green-600 text-white px-4 py-2 rounded-lg text-xs font-bold">Cho xe vào cổng</button>
                )}

                {role === "gatekeeper" && v.status === "checked_in" && (
                  <button onClick={() => handleCheckOut(v.id)} className="bg-slate-800 text-white px-4 py-2 rounded-lg text-xs font-bold">Xác nhận xe ra</button>
                )}

                {role === "admin" && (
                  <button onClick={() => handleAdminDelete(v.id, v.plate_number)} className="bg-red-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Xoá phiếu</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
