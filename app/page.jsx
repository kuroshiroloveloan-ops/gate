"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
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

const ROLE_PASSWORDS = {
  gatekeeper: "Baove",
  hr: "Nhansu",
  admin: "Tranthienyuu123@",
};

const DEPARTMENT_PASSWORDS = {
  "Kinh Doanh": "Kinhdoanh",
  "Thu Mua": "Thumua",
  "Công Trình": "Congtrinh",
  "Sản Xuất": "Sanxuat",
  "QA/QC": "Qaqc",
  "Khách Của Sếp": "Khachcuasep",
};

const ROLE_LABELS = {
  gatekeeper: "Bảo vệ cổng",
  hr: "Nhân sự",
  department: "Bộ phận tiếp nhận",
  admin: "Admin",
};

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

function getAccessKey(targetRole, deptName = "") {
  if (targetRole === "department") {
    return deptName ? `dept:${deptName}` : "";
  }
  return `role:${targetRole}`;
}

function getExpectedPassword(targetRole, deptName = "") {
  if (targetRole === "department") {
    return DEPARTMENT_PASSWORDS[deptName] || "";
  }
  return ROLE_PASSWORDS[targetRole] || "";
}

function getAccessDisplayName(targetRole, deptName = "") {
  if (targetRole === "department") {
    return deptName ? `Bộ phận ${deptName}` : "Chưa chọn bộ phận";
  }
  return ROLE_LABELS[targetRole] || targetRole;
}

function isEligibleForRole(reg, currentRole, currentDept = "") {
  if (!reg) return false;
  if (currentRole === "admin") return true;
  if (currentRole === "hr") {
    return reg.status === "gate_registered" || reg.status === "dept_confirmed";
  }
  if (currentRole === "department") {
    if (!currentDept) return false;
    return reg.status === "hr_confirmed" && (reg.target_department || "").trim() === currentDept;
  }
  if (currentRole === "gatekeeper") {
    return reg.status === "boss_approved" || reg.status === "checked_in";
  }
  return false;
}

function isNewItem(reg, nowMs) {
  const timeStr = reg.updated_at || reg.created_at;
  if (!timeStr || !nowMs) return false;
  const diffMs = nowMs - new Date(timeStr).getTime();
  return diffMs >= 0 && diffMs <= 5 * 60 * 1000;
}

function playAlertBeep() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.16);
  } catch {
    // Bỏ qua nếu trình duyệt chặn âm thanh tự động
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

async function triggerPushAlert({ title, body, roleKey = null, departmentName = null }) {
  try {
    await fetch("/api/send-push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, body, url: "/", roleKey, departmentName }),
    });
  } catch {
    // Không làm gián đoạn luồng chính nếu gửi push gặp lỗi mạng tạm thời
  }
}

export default function HomePage() {
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [role, setRole] = useState("gatekeeper");
  const [activeDepartment, setActiveDepartment] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("ALL");

  const [unlockedKeys, setUnlockedKeys] = useState([]);
  const [storageReady, setStorageReady] = useState(false);

  const [authModal, setAuthModal] = useState(null);
  const [passwordInput, setPasswordInput] = useState("");
  const [passwordError, setPasswordError] = useState("");

  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkProcessing, setBulkProcessing] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [alertBanner, setAlertBanner] = useState("");
  const [bellOpen, setBellOpen] = useState(false);
  const [subscribingPush, setSubscribingPush] = useState(false);
  const prevSnapshotsRef = useRef(null);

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

  const [rejectingId, setRejectingId] = useState(null);
  const [deptRejectReason, setDeptRejectReason] = useState("");

  const [returningId, setReturningId] = useState(null);
  const [hrReworkNote, setHrReworkNote] = useState("");

  const [appToken, setAppToken] = useState("");
  const [bossUid, setBossUid] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    try {
      const saved = window.sessionStorage.getItem("gate_unlocked_access_keys");
      const parsed = saved ? JSON.parse(saved) : [];
      if (Array.isArray(parsed)) {
        setUnlockedKeys(parsed);
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn storage
    } finally {
      setStorageReady(true);
    }
  }, []);

  useEffect(() => {
    if (!storageReady || typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem("gate_unlocked_access_keys", JSON.stringify(unlockedKeys));
    } catch {
      // Bỏ qua nếu trình duyệt chặn storage
    }
  }, [unlockedKeys, storageReady]);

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

  const currentAccessKey = useMemo(
    () => getAccessKey(role, activeDepartment),
    [role, activeDepartment]
  );

  const isCurrentUnlocked = useMemo(() => {
    if (!currentAccessKey) return false;
    return unlockedKeys.includes(currentAccessKey);
  }, [currentAccessKey, unlockedKeys]);

  const pendingNotifications = useMemo(
    () => registrations.filter((r) => isEligibleForRole(r, role, activeDepartment)),
    [registrations, role, activeDepartment]
  );

  async function handleEnableWebPush() {
    if (typeof window === "undefined") return;
    if (role === "department" && !activeDepartment) {
      alert("Vui lòng chọn bộ phận trước khi bật thông báo đẩy.");
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      alert("Thiết bị hoặc trình duyệt này không hỗ trợ Web Push.");
      return;
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) {
      alert("Chưa cấu hình biến môi trường NEXT_PUBLIC_VAPID_PUBLIC_KEY trên Vercel.");
      return;
    }

    setSubscribingPush(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        alert("Bạn chưa cấp quyền nhận thông báo trên thiết bị.");
        return;
      }

      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });

      const subJson = sub.toJSON();
      const deptVal = role === "department" ? activeDepartment : "";

      const { error } = await supabase.from("push_subscriptions").upsert(
        {
          endpoint: subJson.endpoint,
          subscription: subJson,
          role_key: role,
          department_name: deptVal,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" }
      );

      if (error) throw error;

      const label = getAccessDisplayName(role, activeDepartment);
      alert(`Đã bật thông báo đẩy Web Push cho ${label}!`);
    } catch (err) {
      alert("Lỗi bật thông báo đẩy: " + err.message);
    } finally {
      setSubscribingPush(false);
    }
  }

  function resetInteractionStates() {
    setSelectedIds([]);
    setRejectingId(null);
    setDeptRejectReason("");
    setReturningId(null);
    setHrReworkNote("");
  }

  function openPasswordModal(targetRole, targetDept = "", filterAfterAuth = null) {
    if (targetRole === "department" && !targetDept) {
      alert("Vui lòng chọn bộ phận trước khi nhập mật khẩu.");
      return;
    }
    setAuthModal({
      nextRole: targetRole,
      nextDept: targetDept,
      filterAfterAuth,
    });
    setPasswordInput("");
    setPasswordError("");
  }

  function handleRoleChange(chosenRole) {
    setRole(chosenRole);
    resetInteractionStates();

    if (chosenRole === "department") {
      setActiveDepartment("");
      setDepartmentFilter("ALL");
      setAuthModal(null);
      return;
    }

    setDepartmentFilter("ALL");
    const key = getAccessKey(chosenRole, "");
    if (!unlockedKeys.includes(key)) {
      openPasswordModal(chosenRole, "", null);
    }
  }

  function handleDepartmentSelect(dept) {
    resetInteractionStates();
    if (!dept) {
      setActiveDepartment("");
      setDepartmentFilter("ALL");
      setAuthModal(null);
      return;
    }

    setActiveDepartment(dept);
    setDepartmentFilter(dept);

    const key = getAccessKey("department", dept);
    if (!unlockedKeys.includes(key)) {
      openPasswordModal("department", dept, dept);
    }
  }

  function handlePasswordSubmit(e) {
    e.preventDefault();
    if (!authModal) return;

    const expected = getExpectedPassword(authModal.nextRole, authModal.nextDept);
    if (passwordInput.trim() !== expected) {
      setPasswordError(
        `Sai mật khẩu cho ${getAccessDisplayName(authModal.nextRole, authModal.nextDept)}. Vui lòng thử lại.`
      );
      return;
    }

    const key = getAccessKey(authModal.nextRole, authModal.nextDept);
    setUnlockedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setRole(authModal.nextRole);
    if (authModal.nextRole === "department" && authModal.nextDept) {
      setActiveDepartment(authModal.nextDept);
    }
    if (authModal.filterAfterAuth !== null && authModal.filterAfterAuth !== undefined) {
      setDepartmentFilter(authModal.filterAfterAuth);
    }
    resetInteractionStates();
    setAuthModal(null);
    setPasswordInput("");
    setPasswordError("");
  }

  function handleLockCurrentAccess() {
    if (!currentAccessKey) return;
    setUnlockedKeys((prev) => prev.filter((k) => k !== currentAccessKey));
    resetInteractionStates();
  }

  const departmentCounts = useMemo(() => {
    const counts = { ALL: registrations.length };
    for (const dept of DEPARTMENTS) {
      counts[dept] = 0;
    }
    for (const r of registrations) {
      const dept = (r.target_department || "").trim();
      if (dept) {
        counts[dept] = (counts[dept] || 0) + 1;
      }
    }
    return counts;
  }, [registrations]);

  const filteredRegistrations = useMemo(() => {
    if (departmentFilter === "ALL") return registrations;
    return registrations.filter(
      (r) => (r.target_department || "").trim() === departmentFilter
    );
  }, [registrations, departmentFilter]);

  useEffect(() => {
    const validSet = new Set(filteredRegistrations.map((r) => r.id));
    setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
  }, [filteredRegistrations]);

  const selectableRegistrations = useMemo(
    () => filteredRegistrations.filter((r) => isEligibleForRole(r, role, activeDepartment)),
    [filteredRegistrations, role, activeDepartment]
  );

  const selectedRecords = useMemo(
    () => filteredRegistrations.filter((r) => selectedIds.includes(r.id)),
    [filteredRegistrations, selectedIds]
  );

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

  function toggleSelectOne(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function handleSelectAllEligible() {
    setSelectedIds(selectableRegistrations.map((r) => r.id));
  }

  function handleClearSelection() {
    setSelectedIds([]);
  }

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
    const rows = data || [];
    setNowMs(Date.now());

    if (prevSnapshotsRef.current !== null) {
      const prevMap = prevSnapshotsRef.current;
      const changed = rows.filter((r) => {
        const oldStatus = prevMap.get(r.id);
        return oldStatus === undefined || oldStatus !== r.status;
      });
      if (changed.length > 0) {
        const first = changed[0];
        const statusText = STATUS_LABELS[first.status]?.text || first.status;
        setAlertBanner(
          changed.length === 1
            ? `Cập nhật mới: Xe ${first.plate_number} (${first.target_department || ""}) → ${statusText}`
            : `Có ${changed.length} phiếu xe vừa cập nhật trạng thái mới.`
        );
        if (soundEnabled) {
          playAlertBeep();
        }
      }
    }

    const nextMap = new Map();
    for (const r of rows) {
      nextMap.set(r.id, r.status);
    }
    prevSnapshotsRef.current = nextMap;

    setRegistrations(rows);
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
      const cleanPlate = plateNumber.trim().toUpperCase();
      const cleanCompany = companyName.trim();

      const { data: inserted, error: insertErr } = await supabase
        .from("vehicle_registrations")
        .insert({
          ticket_code: ticketCode,
          plate_number: cleanPlate,
          vehicle_type: vehicleType,
          target_department: targetDepartment,
          driver_name: driverName.trim(),
          driver_phone: driverPhone.trim(),
          company_name: cleanCompany,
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

      await triggerPushAlert({
        title: "Xe mới chờ Nhân sự xác nhận",
        body: `Biển số ${cleanPlate} (${cleanCompany}) gửi tới BP ${targetDepartment}`,
        roleKey: "hr",
      });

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

  async function dispatchPushForStep(reg, nextStatus, extraNote = "") {
    const dept = (reg.target_department || "").trim();
    if (nextStatus === "hr_confirmed") {
      await triggerPushAlert({
        title: `Xe chờ Bộ phận ${dept || ""} duyệt`,
        body: `Biển số ${reg.plate_number} (${reg.company_name}) chờ xác nhận tiếp nhận`,
        roleKey: "department",
        departmentName: dept || null,
      });
    } else if (nextStatus === "dept_confirmed") {
      await triggerPushAlert({
        title: "Xe chờ Nhân sự trình Sếp",
        body: `Biển số ${reg.plate_number} đã được BP ${dept || ""} đồng ý`,
        roleKey: "hr",
      });
    } else if (nextStatus === "dept_rejected" || nextStatus === "rejected") {
      await triggerPushAlert({
        title: "Phiếu xe bị từ chối",
        body: `Biển số ${reg.plate_number}: ${extraNote || "Vui lòng kiểm tra trên hệ thống"}`,
        roleKey: "hr",
      });
    } else if (nextStatus === "rework_requested") {
      await triggerPushAlert({
        title: "Yêu cầu Bảo vệ đăng ký lại",
        body: `Biển số ${reg.plate_number}: ${extraNote || "Kiểm tra lại thông tin với lái xe"}`,
        roleKey: "gatekeeper",
      });
    } else if (nextStatus === "boss_approved") {
      await triggerPushAlert({
        title: "Xe được phép vào cổng",
        body: `Biển số ${reg.plate_number} (${reg.company_name}) đã được duyệt`,
        roleKey: "gatekeeper",
      });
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
    logNote = "",
    shouldRefresh = true
  ) {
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

    await dispatchPushForStep(reg, nextStatus, logNote);

    if (shouldRefresh) {
      await fetchRegistrations();
    }
  }

  async function handleDepartmentReject(e, reg) {
    e.preventDefault();
    if (!deptRejectReason.trim()) {
      alert("Vui lòng nhập lý do từ chối!");
      return;
    }

    try {
      const reasonText = deptRejectReason.trim();
      const deptName = reg.target_department || activeDepartment || "Bộ phận tiếp nhận";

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
    } catch (err) {
      alert("Lỗi cập nhật: " + err.message);
    }
  }

  async function handleHrReturnToGate(e, reg) {
    e.preventDefault();
    try {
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
    } catch (err) {
      alert("Lỗi cập nhật: " + err.message);
    }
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

      setSelectedIds((prev) => prev.filter((id) => id !== reg.id));
      await fetchRegistrations();
    } catch (err) {
      alert("Lỗi xóa phiếu: " + err.message);
    }
  }

  async function notifyBossForReg(reg) {
    await updateStep(
      reg,
      "pending_boss",
      "Bước 4 - Nhân sự trình Sếp",
      "Gửi yêu cầu phê duyệt tới Sếp",
      "hr",
      "Nhân sự",
      {},
      "",
      false
    );

    const res = await fetch("/api/notify-boss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registrationId: reg.id }),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`Xe ${reg.plate_number}: ${json.error || "Lỗi gửi WxPusher"}`);
    }
  }

  async function handleNotifyBoss(reg) {
    try {
      await notifyBossForReg(reg);
      await fetchRegistrations();
      alert("Đã gửi thông báo WeChat / WxPusher (3 nút duyệt) cho Sếp!");
    } catch (err) {
      await fetchRegistrations();
      alert("Lỗi kết nối: " + err.message);
    }
  }

  async function handleBulkAction(bulkType) {
    if (selectedRecords.length === 0) {
      alert("Vui lòng chọn ít nhất 1 xe trước!");
      return;
    }

    setBulkProcessing(true);
    try {
      if (bulkType === "hr_confirm") {
        const targets = selectedRecords.filter((r) => r.status === "gate_registered");
        if (targets.length === 0) {
          alert("Không có xe nào được chọn đang ở bước 'Chờ Nhân sự xác nhận'.");
          return;
        }
        for (const reg of targets) {
          await updateStep(
            reg,
            "hr_confirmed",
            "Bước 2 - Nhân sự kiểm tra",
            "Xác nhận thông tin hợp lệ (hàng loạt)",
            "hr",
            "Nhân sự",
            {},
            "",
            false
          );
        }
        await fetchRegistrations();
        setSelectedIds([]);
        alert(`Đã Nhân sự xác nhận ${targets.length} xe!`);
        return;
      }

      if (bulkType === "hr_notify_boss") {
        const targets = selectedRecords.filter((r) => r.status === "dept_confirmed");
        if (targets.length === 0) {
          alert("Không có xe nào được chọn đang ở bước 'Chờ Nhân sự trình Sếp'.");
          return;
        }
        let sentCount = 0;
        const errors = [];
        for (const reg of targets) {
          try {
            await notifyBossForReg(reg);
            sentCount += 1;
          } catch (err) {
            errors.push(err.message);
          }
        }
        await fetchRegistrations();
        setSelectedIds([]);
        if (errors.length > 0) {
          alert(`Đã gửi ${sentCount}/${targets.length} xe. Lỗi:\n` + errors.join("\n"));
        } else {
          alert(`Đã gửi yêu cầu trình Sếp (WxPusher) cho ${sentCount} xe!`);
        }
        return;
      }

      if (bulkType === "dept_confirm") {
        const targets = selectedRecords.filter((r) => r.status === "hr_confirmed");
        if (targets.length === 0) {
          alert("Không có xe nào được chọn đang ở bước 'Chờ Bộ phận xác nhận'.");
          return;
        }
        for (const reg of targets) {
          const deptName = reg.target_department || activeDepartment || "Bộ phận";
          await updateStep(
            reg,
            "dept_confirmed",
            "Bước 3 - Bộ phận xác nhận",
            "Bộ phận đồng ý tiếp nhận (hàng loạt)",
            "department",
            deptName,
            { reject_reason: null, rework_note: null },
            "",
            false
          );
        }
        await fetchRegistrations();
        setSelectedIds([]);
        alert(`Đã Bộ phận xác nhận ${targets.length} xe!`);
        return;
      }

      if (bulkType === "gate_check_in") {
        const targets = selectedRecords.filter((r) => r.status === "boss_approved");
        if (targets.length === 0) {
          alert("Không có xe nào được chọn đang ở trạng thái 'Sếp ĐÃ DUYỆT'.");
          return;
        }
        for (const reg of targets) {
          await updateStep(
            reg,
            "checked_in",
            "Bước 6 - Bảo vệ cho xe vào",
            "Xác nhận xe vào cổng (hàng loạt)",
            "gatekeeper",
            "Bảo vệ cổng",
            {},
            "",
            false
          );
        }
        await fetchRegistrations();
        setSelectedIds([]);
        alert(`Đã xác nhận cho vào cổng ${targets.length} xe!`);
        return;
      }

      if (bulkType === "gate_check_out") {
        const targets = selectedRecords.filter((r) => r.status === "checked_in");
        if (targets.length === 0) {
          alert("Không có xe nào được chọn đang ở trạng thái 'Đang ở trong công ty'.");
          return;
        }
        for (const reg of targets) {
          await updateStep(
            reg,
            "checked_out",
            "Bước 6 - Bảo vệ xác nhận xe ra",
            "Xác nhận xe rời cổng (hàng loạt)",
            "gatekeeper",
            "Bảo vệ cổng",
            {},
            "",
            false
          );
        }
        await fetchRegistrations();
        setSelectedIds([]);
        alert(`Đã xác nhận xe ra cổng ${targets.length} xe!`);
        return;
      }

      if (bulkType === "admin_delete") {
        const ok = confirm(
          `Bạn có chắc muốn xóa ${selectedRecords.length} phiếu xe đã chọn không? Thao tác này sẽ xóa cả lịch sử duyệt liên quan.`
        );
        if (!ok) return;

        for (const reg of selectedRecords) {
          await supabase.from("approval_logs").delete().eq("registration_id", reg.id);
          const { error } = await supabase
            .from("vehicle_registrations")
            .delete()
            .eq("id", reg.id);
          if (error) throw error;
        }

        await fetchRegistrations();
        setSelectedIds([]);
        alert(`Đã xóa ${selectedRecords.length} phiếu xe!`);
      }
    } catch (err) {
      alert("Lỗi thao tác hàng loạt: " + err.message);
    } finally {
      setBulkProcessing(false);
    }
  }

  function handleExportExcel() {
    const rows = filteredRegistrations.map((r, idx) => ({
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

  const canOperate = mounted && storageReady && isCurrentUnlocked;

  return (
    <div className="min-h-screen bg-slate-50 p-3.5 sm:p-5 md:p-6">
      {authModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handlePasswordSubmit}
            className="bg-white w-full max-w-md rounded-2xl border p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                Xác thực truy cập
              </p>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                Nhập mật khẩu: {getAccessDisplayName(authModal.nextRole, authModal.nextDept)}
              </h2>
              <p className="text-sm text-slate-500">
                Vui lòng nhập đúng mật khẩu của vai trò hoặc bộ phận để thao tác.
              </p>
            </div>

            <div className="space-y-2">
              <input
                type="password"
                placeholder="Nhập mật khẩu..."
                value={passwordInput}
                onChange={(e) => {
                  setPasswordInput(e.target.value);
                  if (passwordError) setPasswordError("");
                }}
                className="w-full border rounded-xl px-4 py-3 text-base bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                autoFocus
              />
              {passwordError && (
                <p className="text-sm text-red-600 font-medium">{passwordError}</p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setAuthModal(null);
                  setPasswordInput("");
                  setPasswordError("");
                }}
                className="border bg-white hover:bg-slate-50 text-slate-700 font-semibold px-4 py-2.5 rounded-xl text-base sm:text-sm"
              >
                Đóng / Đổi BP khác
              </button>
              <button
                type="submit"
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 rounded-xl text-base sm:text-sm"
              >
                Xác nhận vào
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="max-w-5xl mx-auto space-y-4 sm:space-y-5">
        {alertBanner && (
          <div className="bg-blue-600 text-white px-4 py-3 rounded-xl shadow flex items-center justify-between gap-3 text-sm sm:text-base font-medium">
            <span>🔔 {alertBanner}</span>
            <button
              type="button"
              onClick={() => setAlertBanner("")}
              className="text-white/90 hover:text-white text-sm underline shrink-0"
            >
              Đóng
            </button>
          </div>
        )}

        <div className="bg-white p-4 sm:p-5 rounded-xl border flex flex-col md:flex-row md:items-center md:justify-between gap-3.5">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Kiểm Soát Xe Ra Vào Cổng</h1>
              <button
                type="button"
                onClick={() => setBellOpen((prev) => !prev)}
                className="relative inline-flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 px-3 py-1.5 rounded-full text-sm font-semibold"
                title="Tin mới cần xử lý"
              >
                <span>🔔</span>
                <span>Tin chờ xử lý</span>
                <span className="bg-red-600 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                  {pendingNotifications.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSoundEnabled((prev) => !prev)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
                  soundEnabled
                    ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                    : "bg-slate-100 border-slate-300 text-slate-600"
                }`}
              >
                {soundEnabled ? "🔊 Chuông: Bật" : "🔇 Chuông: Tắt"}
              </button>
              {canOperate && (
                <button
                  type="button"
                  disabled={subscribingPush}
                  onClick={handleEnableWebPush}
                  className="px-3 py-1.5 rounded-full text-xs font-semibold border bg-indigo-50 hover:bg-indigo-100 border-indigo-300 text-indigo-900"
                >
                  {subscribingPush ? "Đang bật Push..." : "📲 Bật thông báo đẩy"}
                </button>
              )}
            </div>
            <p className="text-sm sm:text-xs text-slate-500">
              Đang chọn:{" "}
              <b className="text-slate-800">
                {role === "department"
                  ? activeDepartment
                    ? `${ROLE_LABELS.department} - ${activeDepartment}`
                    : `${ROLE_LABELS.department} (Chưa chọn bộ phận)`
                  : ROLE_LABELS[role]}
              </b>{" "}
              {canOperate ? (
                <span className="text-emerald-700 font-semibold">(Đã mở khóa)</span>
              ) : (
                <span className="text-amber-700 font-semibold">(Chưa mở khóa)</span>
              )}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              value={role}
              onChange={(e) => handleRoleChange(e.target.value)}
              className="border rounded-lg px-3.5 py-2.5 sm:py-2 text-base sm:text-sm font-medium bg-white"
            >
              <option value="gatekeeper">Vai trò: Bảo vệ cổng</option>
              <option value="hr">Vai trò: Nhân sự</option>
              <option value="department">Vai trò: Bộ phận tiếp nhận</option>
              <option value="admin">Vai trò: Admin</option>
            </select>

            {role === "department" && (
              <select
                aria-label="Chọn bộ phận xác nhận"
                value={activeDepartment}
                onChange={(e) => handleDepartmentSelect(e.target.value)}
                className="border rounded-lg px-3.5 py-2.5 sm:py-2 text-base sm:text-sm font-medium bg-white"
              >
                <option value="">-- Chọn BP xác nhận trước --</option>
                {DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    BP: {dept}
                  </option>
                ))}
              </select>
            )}

            {canOperate ? (
              <button
                type="button"
                onClick={handleLockCurrentAccess}
                className="border bg-slate-100 hover:bg-slate-200 text-slate-800 text-base sm:text-sm font-semibold px-3.5 py-2.5 sm:py-2 rounded-lg"
              >
                Khóa / Đổi MK
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  openPasswordModal(
                    role,
                    role === "department" ? activeDepartment : "",
                    role === "department" ? activeDepartment : null
                  )
                }
                className="bg-blue-600 hover:bg-blue-700 text-white text-base sm:text-sm font-semibold px-3.5 py-2.5 sm:py-2 rounded-lg"
              >
                Nhập mật khẩu
              </button>
            )}

            <button
              type="button"
              onClick={handleExportExcel}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-base sm:text-sm font-semibold px-4 py-2.5 sm:py-2 rounded-lg"
            >
              Xuất Excel (.xlsx)
            </button>
          </div>
        </div>

        {bellOpen && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-amber-950">
                Danh sách phiếu cần xử lý ({pendingNotifications.length})
              </h2>
              <button
                type="button"
                onClick={() => setBellOpen(false)}
                className="text-sm text-amber-900 underline"
              >
                Thu gọn
              </button>
            </div>
            {pendingNotifications.length === 0 ? (
              <p className="text-sm text-amber-900">Hiện không có phiếu mới chờ xử lý ở vai trò này.</p>
            ) : (
              <div className="space-y-2">
                {pendingNotifications.slice(0, 8).map((item) => (
                  <div
                    key={item.id}
                    className="bg-white border border-amber-200 rounded-lg px-3.5 py-2.5 text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                  >
                    <div>
                      <b className="text-blue-700">{item.plate_number}</b> — {item.company_name}
                      {item.target_department ? ` (BP: ${item.target_department})` : ""}
                    </div>
                    <span className="text-xs font-semibold text-amber-800">
                      {STATUS_LABELS[item.status]?.text || item.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!canOperate && (
          <div className="bg-white p-5 sm:p-6 rounded-xl border text-center space-y-3">
            {role === "department" && !activeDepartment ? (
              <>
                <p className="text-base sm:text-lg font-semibold text-slate-800">
                  Vui lòng chọn Bộ phận xác nhận trước khi nhập mật khẩu
                </p>
                <p className="text-sm text-slate-500">
                  Bấm chọn bộ phận của bạn để mở khung nhập mật khẩu đúng bộ phận đó:
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {DEPARTMENTS.map((dept) => (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => handleDepartmentSelect(dept)}
                      className="bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 font-semibold px-4 py-2 rounded-lg text-sm"
                    >
                      {dept}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p className="text-base sm:text-lg font-semibold text-slate-800">
                  Bạn đang ở chế độ khóa cho: {getAccessDisplayName(role, activeDepartment)}
                </p>
                <p className="text-sm text-slate-500">
                  Hãy kiểm tra đúng Vai trò / Bộ phận ở thanh phía trên, hoặc bấm nút dưới để nhập mật khẩu mở khóa.
                </p>
                <div className="flex flex-wrap justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openPasswordModal(
                        role,
                        role === "department" ? activeDepartment : "",
                        role === "department" ? activeDepartment : null
                      )
                    }
                    className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 rounded-lg text-sm"
                  >
                    Nhập mật khẩu {getAccessDisplayName(role, activeDepartment)}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {canOperate && role === "gatekeeper" && (
          <form onSubmit={handleCreateRegistration} className="bg-white p-4 sm:p-5 rounded-xl border space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <h2 className="text-base sm:text-lg font-semibold text-slate-800">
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
                  className="border border-blue-200 bg-blue-50 text-blue-900 rounded-lg px-3.5 py-2.5 sm:py-1.5 text-sm sm:text-xs font-medium"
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
              <div className="bg-orange-50 border border-orange-300 text-orange-900 rounded-xl p-3.5 text-sm sm:text-xs flex items-start justify-between gap-2">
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
                className="border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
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
                className="border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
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
                className="border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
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
                className="border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
              />

              <input
                type="text"
                placeholder="SĐT tài xế"
                value={driverPhone}
                onChange={(e) => setDriverPhone(e.target.value)}
                className="border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
              />

              <input
                type="text"
                placeholder="Công ty / Đơn vị vận tải"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
              />
            </div>

            <div>
              <input
                type="text"
                placeholder="Mục đích vào cổng"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm bg-white"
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
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-3 sm:py-2 rounded-lg text-base sm:text-sm"
              >
                {submitting ? "Đang gửi..." : resubmitFromId ? "Gửi đăng ký lại" : "Gửi đăng ký"}
              </button>
            </div>
          </form>
        )}

        {canOperate && role === "admin" && (
          <form onSubmit={handleSaveSettings} className="bg-white p-4 sm:p-5 rounded-xl border space-y-3">
            <h2 className="text-base sm:text-lg font-semibold text-slate-800">Cấu hình thông báo WxPusher</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm sm:text-xs font-medium text-slate-600 mb-1">WXPUSHER_APP_TOKEN</label>
                <input
                  type="text"
                  placeholder="AT_..."
                  value={appToken}
                  onChange={(e) => setAppToken(e.target.value)}
                  className="w-full border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm"
                />
              </div>
              <div>
                <label className="block text-sm sm:text-xs font-medium text-slate-600 mb-1">WXPUSHER_BOSS_UID</label>
                <input
                  type="text"
                  placeholder="UID_..."
                  value={bossUid}
                  onChange={(e) => setBossUid(e.target.value)}
                  className="w-full border rounded-lg px-3.5 py-3 sm:py-2 text-base sm:text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="bg-slate-900 text-white text-base sm:text-sm font-semibold px-4 py-2.5 sm:py-2 rounded-lg"
            >
              {savingSettings ? "Đang lưu..." : "Lưu cấu hình"}
            </button>
          </form>
        )}

        <div className="bg-white p-3.5 sm:p-4 rounded-xl border space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm sm:text-xs font-semibold text-slate-700">Lọc theo bộ phận:</span>
            {departmentFilter !== "ALL" && (
              <button
                type="button"
                onClick={() => {
                  setDepartmentFilter("ALL");
                  setSelectedIds([]);
                }}
                className="text-sm sm:text-xs text-blue-600 underline font-medium"
              >
                Xem tất cả
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => {
                setDepartmentFilter("ALL");
                setSelectedIds([]);
              }}
              className={`shrink-0 px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-full text-sm sm:text-xs font-semibold transition ${
                departmentFilter === "ALL"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              Tất cả ({departmentCounts.ALL || 0})
            </button>
            {DEPARTMENTS.map((dept) => {
              const active = departmentFilter === dept;
              const count = departmentCounts[dept] || 0;
              const deptUnlocked = unlockedKeys.includes(getAccessKey("department", dept));
              return (
                <button
                  key={dept}
                  type="button"
                  onClick={() => {
                    if (role === "department") {
                      handleDepartmentSelect(dept);
                    } else {
                      setDepartmentFilter(dept);
                      setSelectedIds([]);
                    }
                  }}
                  className={`shrink-0 px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-full text-sm sm:text-xs font-semibold transition ${
                    active
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {dept} ({count}){role === "department" && !deptUnlocked ? " 🔒" : ""}
                </button>
              );
            })}
          </div>
        </div>

        {canOperate && selectableRegistrations.length > 0 && (
          <div className="bg-white p-4 rounded-xl border flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm sm:text-xs">
              <button
                type="button"
                onClick={handleSelectAllEligible}
                className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-lg"
              >
                Chọn tất cả ({selectableRegistrations.length} xe)
              </button>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="bg-white border hover:bg-slate-50 text-slate-600 font-semibold px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-lg"
                >
                  Bỏ chọn
                </button>
              )}
              <span className="text-slate-600 font-medium">
                Đã chọn: <b className="text-blue-700">{selectedIds.length}</b> xe
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {role === "hr" && (
                <>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("hr_confirm")}
                    className="bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                  >
                    {bulkProcessing ? "Đang xử lý..." : "Nhân sự xác nhận xe đã chọn"}
                  </button>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("hr_notify_boss")}
                    className="bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                  >
                    {bulkProcessing ? "Đang gửi..." : "Gửi yêu cầu trình Sếp tất cả đã chọn"}
                  </button>
                </>
              )}

              {role === "department" && (
                <button
                  type="button"
                  disabled={bulkProcessing || selectedIds.length === 0}
                  onClick={() => handleBulkAction("dept_confirm")}
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                >
                  {bulkProcessing ? "Đang xử lý..." : "Bộ phận xác nhận xe đã chọn"}
                </button>
              )}

              {role === "gatekeeper" && (
                <>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("gate_check_in")}
                    className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                  >
                    {bulkProcessing ? "Đang xử lý..." : "Cho vào cổng xe đã chọn"}
                  </button>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("gate_check_out")}
                    className="bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                  >
                    {bulkProcessing ? "Đang xử lý..." : "Xác nhận xe ra đã chọn"}
                  </button>
                </>
              )}

              {role === "admin" && (
                <button
                  type="button"
                  disabled={bulkProcessing || selectedIds.length === 0}
                  onClick={() => handleBulkAction("admin_delete")}
                  className="bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                >
                  {bulkProcessing ? "Đang xóa..." : "Xóa phiếu đã chọn"}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="space-y-3.5">
          {loading ? (
            <div className="bg-white p-6 rounded-xl border text-center text-base sm:text-sm text-slate-500">
              Đang tải dữ liệu...
            </div>
          ) : filteredRegistrations.length === 0 ? (
            <div className="bg-white p-6 rounded-xl border text-center text-base sm:text-sm text-slate-500">
              {departmentFilter === "ALL"
                ? "Chưa có phiếu đăng ký xe nào."
                : `Chưa có phiếu đăng ký xe nào thuộc bộ phận ${departmentFilter}.`}
            </div>
          ) : (
            filteredRegistrations.map((reg) => {
              const badge = STATUS_LABELS[reg.status] || { text: reg.status, color: "bg-slate-100 text-slate-700" };
              const eligible = canOperate && isEligibleForRole(reg, role, activeDepartment);
              const isChecked = selectedIds.includes(reg.id);
              const isFresh = mounted && isNewItem(reg, nowMs);
              const isRejectingThis = rejectingId === reg.id;
              const isReturningThis = returningId === reg.id;
              const canHrSendBackToGate =
                canOperate && role === "hr" && ["dept_rejected", "rejected"].includes(reg.status);
              const showReworkButton =
                canOperate &&
                role === "gatekeeper" &&
                ["dept_rejected", "rejected", "rework_requested"].includes(reg.status) &&
                !handledReworkIds.includes(reg.id) &&
                resubmitFromId !== reg.id;

              return (
                <div
                  key={reg.id}
                  className={`bg-white p-4 sm:p-5 rounded-xl border space-y-3.5 ${
                    isChecked ? "ring-2 ring-blue-500 border-blue-300" : ""
                  }`}
                >
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5">
                    <div className="flex items-start gap-3">
                      {eligible && (
                        <input
                          type="checkbox"
                          aria-label={`Chọn xe ${reg.plate_number}`}
                          checked={isChecked}
                          onChange={() => toggleSelectOne(reg.id)}
                          className="mt-1.5 h-5 w-5 sm:h-4 sm:w-4 rounded border-slate-300 text-blue-600 cursor-pointer shrink-0"
                        />
                      )}

                      <div className="space-y-1.5 text-base sm:text-sm leading-relaxed">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-lg sm:text-base font-bold text-blue-700">{reg.plate_number}</span>
                          {isFresh && (
                            <span className="text-xs font-bold bg-red-600 text-white px-2.5 py-0.5 rounded-full">
                              MỚI
                            </span>
                          )}
                          {reg.ticket_code && (
                            <span className="text-xs font-mono bg-slate-100 text-slate-600 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded">
                              {reg.ticket_code}
                            </span>
                          )}
                          <span className={`text-xs font-semibold px-3 py-1 sm:px-2.5 sm:py-0.5 rounded-full ${badge.color}`}>
                            {badge.text}
                          </span>
                          <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded">
                            {reg.vehicle_type}
                          </span>
                          {reg.target_department && (
                            <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded">
                              BP: {reg.target_department}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-800">
                          <b>Công ty:</b> {reg.company_name} | <b>Tài xế:</b> {reg.driver_name} ({reg.driver_phone})
                        </p>
                        <p className="text-slate-800">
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
                            className="inline-block text-sm sm:text-xs text-blue-600 underline py-0.5"
                          >
                            Xem ảnh tờ khai
                          </a>
                        )}
                      </div>
                    </div>

                    {canOperate && (
                      <div className="flex flex-wrap gap-2">
                        {role === "hr" && reg.status === "gate_registered" && (
                          <button
                            onClick={async () => {
                              try {
                                await updateStep(
                                  reg,
                                  "hr_confirmed",
                                  "Bước 2 - Nhân sự kiểm tra",
                                  "Xác nhận thông tin hợp lệ",
                                  "hr",
                                  "Nhân sự"
                                );
                              } catch (err) {
                                alert("Lỗi cập nhật: " + err.message);
                              }
                            }}
                            className="bg-blue-600 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Nhân sự xác nhận
                          </button>
                        )}

                        {role === "department" && reg.status === "hr_confirmed" && (
                          <>
                            <button
                              onClick={async () => {
                                try {
                                  setRejectingId(null);
                                  setDeptRejectReason("");
                                  await updateStep(
                                    reg,
                                    "dept_confirmed",
                                    "Bước 3 - Bộ phận xác nhận",
                                    "Bộ phận đồng ý tiếp nhận",
                                    "department",
                                    reg.target_department || activeDepartment || "Bộ phận",
                                    { reject_reason: null, rework_note: null }
                                  );
                                } catch (err) {
                                  alert("Lỗi cập nhật: " + err.message);
                                }
                              }}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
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
                              className="bg-rose-600 hover:bg-rose-700 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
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
                            className="bg-orange-600 hover:bg-orange-700 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Yêu cầu Bảo vệ đăng ký lại
                          </button>
                        )}

                        {showReworkButton && (
                          <button
                            type="button"
                            onClick={() => applyVehiclePreset(reg, { isRework: true })}
                            className="bg-amber-600 hover:bg-amber-700 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Sửa &amp; đăng ký lại
                          </button>
                        )}

                        {role === "hr" && reg.status === "dept_confirmed" && (
                          <button
                            onClick={() => handleNotifyBoss(reg)}
                            className="bg-amber-600 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Trình Sếp phê duyệt
                          </button>
                        )}

                        {role === "gatekeeper" && reg.status === "boss_approved" && (
                          <button
                            onClick={async () => {
                              try {
                                await updateStep(
                                  reg,
                                  "checked_in",
                                  "Bước 6 - Bảo vệ cho xe vào",
                                  "Xác nhận xe vào cổng",
                                  "gatekeeper",
                                  "Bảo vệ cổng"
                                );
                              } catch (err) {
                                alert("Lỗi cập nhật: " + err.message);
                              }
                            }}
                            className="bg-emerald-600 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Cho xe vào cổng
                          </button>
                        )}

                        {role === "gatekeeper" && reg.status === "checked_in" && (
                          <button
                            onClick={async () => {
                              try {
                                await updateStep(
                                  reg,
                                  "checked_out",
                                  "Bước 6 - Bảo vệ xác nhận xe ra",
                                  "Xác nhận xe rời cổng",
                                  "gatekeeper",
                                  "Bảo vệ cổng"
                                );
                              } catch (err) {
                                alert("Lỗi cập nhật: " + err.message);
                              }
                            }}
                            className="bg-slate-800 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Xác nhận xe ra
                          </button>
                        )}

                        {role === "admin" && (
                          <button
                            onClick={() => handleDeleteRegistration(reg)}
                            className="bg-red-600 hover:bg-red-700 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                          >
                            Xóa phiếu
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {canOperate && role === "department" && reg.status === "hr_confirmed" && isRejectingThis && (
                    <form
                      onSubmit={(e) => handleDepartmentReject(e, reg)}
                      className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex flex-col sm:flex-row gap-2.5"
                    >
                      <input
                        type="text"
                        placeholder="Nhập lý do bộ phận từ chối (bắt buộc)..."
                        value={deptRejectReason}
                        onChange={(e) => setDeptRejectReason(e.target.value)}
                        className="flex-1 border border-rose-300 bg-white rounded-lg px-3.5 py-2.5 sm:py-2 text-base sm:text-sm"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="bg-rose-700 hover:bg-rose-800 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:py-2 rounded-lg"
                        >
                          Xác nhận từ chối
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setDeptRejectReason("");
                          }}
                          className="bg-white border text-slate-700 text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  )}

                  {canHrSendBackToGate && isReturningThis && (
                    <form
                      onSubmit={(e) => handleHrReturnToGate(e, reg)}
                      className="bg-orange-50 border border-orange-200 rounded-xl p-3.5 flex flex-col sm:flex-row gap-2.5"
                    >
                      <input
                        type="text"
                        placeholder="Nhập yêu cầu cho Bảo vệ (VD: Kiểm tra lại biển số/tên lái xe với lái xe rồi đăng ký mới)..."
                        value={hrReworkNote}
                        onChange={(e) => setHrReworkNote(e.target.value)}
                        className="flex-1 border border-orange-300 bg-white rounded-lg px-3.5 py-2.5 sm:py-2 text-base sm:text-sm"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="bg-orange-700 hover:bg-orange-800 text-white text-sm sm:text-xs font-semibold px-4 py-2.5 sm:py-2 rounded-lg"
                        >
                          Gửi yêu cầu cho Bảo vệ
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReturningId(null);
                            setHrReworkNote("");
                          }}
                          className="bg-white border text-slate-700 text-sm sm:text-xs font-semibold px-3.5 py-2.5 sm:px-3 sm:py-2 rounded-lg"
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
