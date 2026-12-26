"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import imageCompression from "browser-image-compression";
import { DEFAULT_VAPID_PUBLIC_KEY, supabase } from "../lib/supabase";
import { Icon } from "../lib/icons";

const VEHICLE_TYPES = ["Xe Tải", "Container", "Xe Con"];

const DEPARTMENTS = [
  "Kinh Doanh",
  "Thu Mua",
  "Công Trình",
  "Sản Xuất",
  "QA/QC",
  "Khách Của Sếp",
];

const ROLE_LABELS = {
  gatekeeper: "Bảo vệ cổng",
  hr: "Nhân sự",
  department: "Bộ phận tiếp nhận",
  admin: "Quản trị viên (Admin)",
};

const STATUS_LABELS = {
  gate_registered: {
    text: "Chờ Nhân sự xác nhận",
    color: "bg-slate-100 text-slate-800 border-slate-300",
    dot: "bg-slate-500",
    step: 1,
  },
  hr_confirmed: {
    text: "Chờ Bộ phận xác nhận",
    color: "bg-sky-50 text-sky-900 border-sky-200",
    dot: "bg-sky-600",
    step: 2,
  },
  dept_confirmed: {
    text: "Chờ Nhân sự trình Sếp",
    color: "bg-indigo-50 text-indigo-900 border-indigo-200",
    dot: "bg-indigo-600",
    step: 3,
  },
  dept_rejected: {
    text: "Bộ phận từ chối",
    color: "bg-rose-50 text-rose-900 border-rose-200",
    dot: "bg-rose-600",
    step: 3,
    isRejected: true,
  },
  rework_requested: {
    text: "Yêu cầu Bảo vệ đăng ký lại",
    color: "bg-amber-50 text-amber-900 border-amber-300",
    dot: "bg-amber-600",
    step: 1,
    isRework: true,
  },
  superseded: {
    text: "Đã thay bằng phiếu mới",
    color: "bg-slate-100 text-slate-500 border-slate-200",
    dot: "bg-slate-400",
    step: 0,
  },
  pending_boss: {
    text: "Chờ Sếp phê duyệt",
    color: "bg-amber-50 text-amber-900 border-amber-300",
    dot: "bg-amber-500",
    step: 4,
  },
  boss_approved: {
    text: "Sếp ĐÃ DUYỆT — Cho phép vào",
    color: "bg-emerald-50 text-emerald-900 border-emerald-300",
    dot: "bg-emerald-600",
    step: 5,
  },
  rejected: {
    text: "Sếp TỪ CHỐI",
    color: "bg-rose-50 text-rose-900 border-rose-300",
    dot: "bg-rose-600",
    step: 5,
    isRejected: true,
  },
  checked_in: {
    text: "Đang ở trong nhà máy",
    color: "bg-teal-50 text-teal-900 border-teal-300",
    dot: "bg-teal-600",
    step: 6,
  },
  checked_out: {
    text: "Đã rời khỏi nhà máy",
    color: "bg-slate-100 text-slate-700 border-slate-200",
    dot: "bg-slate-500",
    step: 7,
  },
};

const WORKFLOW_STEPS = [
  { num: 1, label: "Cổng ĐK" },
  { num: 2, label: "Nhân sự" },
  { num: 3, label: "Bộ phận" },
  { num: 4, label: "Trình Sếp" },
  { num: 5, label: "Sếp duyệt" },
  { num: 6, label: "Ra / Vào" },
];

const OVERSTAY_HOURS = 4;

function getAccessKey(targetRole, deptName = "") {
  if (targetRole === "department") {
    return deptName ? `dept:${deptName}` : "";
  }
  return `role:${targetRole}`;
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

function getLocalDateString(dateObj = new Date()) {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, "0");
  const day = String(dateObj.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatFileSize(bytes) {
  if (!bytes) return "0 KB";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatStayDuration(checkInIso, nowMs) {
  if (!checkInIso || !nowMs) return null;
  const diffMs = nowMs - new Date(checkInIso).getTime();
  if (diffMs < 0) return null;
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return {
    hours,
    minutes,
    isOverstay: hours >= OVERSTAY_HOURS,
    text: hours > 0 ? `${hours}h${minutes > 0 ? ` ${minutes}p` : ""}` : `${minutes} phút`,
  };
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

function WorkflowStepper({ status }) {
  const meta = STATUS_LABELS[status] || { step: 1 };
  if (status === "superseded") return null;

  return (
    <div className="grid grid-cols-6 gap-1 pt-1" aria-label="Tiến trình phê duyệt 6 bước">
      {WORKFLOW_STEPS.map((item) => {
        const isDone = meta.step > item.num || status === "checked_out";
        const isCurrent = meta.step === item.num && status !== "checked_out";
        let barColor = "bg-slate-200";
        let textColor = "text-slate-400";

        if (isDone) {
          barColor = "bg-emerald-500";
          textColor = "text-emerald-700 font-medium";
        } else if (isCurrent) {
          if (meta.isRejected) {
            barColor = "bg-rose-500";
            textColor = "text-rose-700 font-semibold";
          } else if (meta.isRework) {
            barColor = "bg-amber-500";
            textColor = "text-amber-700 font-semibold";
          } else {
            barColor = "bg-blue-600";
            textColor = "text-blue-700 font-semibold";
          }
        }

        return (
          <div key={item.num} className="space-y-1">
            <div className={`h-1.5 rounded-full transition-colors ${barColor}`} />
            <p className={`text-[11px] leading-tight truncate ${textColor}`}>
              {item.num}. {item.label}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export default function HomePage() {
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [role, setRole] = useState("gatekeeper");
  const [activeDepartment, setActiveDepartment] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("ALL");
  const [statusTab, setStatusTab] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  const [unlockedKeys, setUnlockedKeys] = useState([]);
  const [adminSessionPass, setAdminSessionPass] = useState("");
  const [storageReady, setStorageReady] = useState(false);

  const [authModal, setAuthModal] = useState(null);
  const [passwordInput, setPasswordInput] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [verifyingAuth, setVerifyingAuth] = useState(false);
  const [passwordError, setPasswordError] = useState("");

  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [alertBanner, setAlertBanner] = useState("");
  const [bellOpen, setBellOpen] = useState(false);
  const [subscribingPush, setSubscribingPush] = useState(false);
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  const prevSnapshotsRef = useRef(null);
  const livePrefsRef = useRef({ role: "gatekeeper", activeDepartment: "", soundEnabled: true });

  // Registration Form States
  const [plateNumber, setPlateNumber] = useState("");
  const [vehicleType, setVehicleType] = useState("Xe Tải");
  const [targetDepartment, setTargetDepartment] = useState("Kinh Doanh");
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [paperFile, setPaperFile] = useState(null);
  const [paperPreviewUrl, setPaperPreviewUrl] = useState("");
  const [compressionInfo, setCompressionInfo] = useState("");
  const [compressingImage, setCompressingImage] = useState(false);
  const [resubmitFromId, setResubmitFromId] = useState(null);
  const [reworkFeedbackBanner, setReworkFeedbackBanner] = useState("");
  const [handledReworkIds, setHandledReworkIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef(null);

  // Inline Reject / Rework States
  const [rejectingId, setRejectingId] = useState(null);
  const [deptRejectReason, setDeptRejectReason] = useState("");
  const [returningId, setReturningId] = useState(null);
  const [hrReworkNote, setHrReworkNote] = useState("");

  // Modals: Image Lightbox & Approval History Logs
  const [lightboxReg, setLightboxReg] = useState(null);
  const [historyModalReg, setHistoryModalReg] = useState(null);
  const [historyLogs, setHistoryLogs] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Admin Settings States
  const [appToken, setAppToken] = useState("");
  const [bossUid, setBossUid] = useState("");
  const [passwordConfig, setPasswordConfig] = useState(null);
  const [showAdminPasswordsSection, setShowAdminPasswordsSection] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Desktop Auto-Update States
  const [appVersion, setAppVersion] = useState("");
  const [availableUpdate, setAvailableUpdate] = useState(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateState, setUpdateState] = useState({
    phase: "idle",
    percent: 0,
    transferredBytes: 0,
    totalBytes: 0,
    currentVersion: "",
    latestVersion: "",
    error: "",
    info: null,
  });

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const desktopDetected =
      typeof window !== "undefined" &&
      (Boolean(window.gateDesktop?.isDesktop) || navigator.userAgent.includes("Electron"));
    if (desktopDetected) {
      setIsDesktopApp(true);
    }

    const timer = setInterval(() => setNowMs(Date.now()), 60000);

    async function initStorageAndDesktop() {
      try {
        const localRaw = window.localStorage.getItem("gate_user_prefs");
        const localPrefs = localRaw ? JSON.parse(localRaw) : {};
        const savedSessionKeys = window.sessionStorage.getItem("gate_unlocked_access_keys");
        const parsedSessionKeys = savedSessionKeys ? JSON.parse(savedSessionKeys) : null;
        const savedSessionAdmin =
          window.sessionStorage.getItem("gate_admin_session_pass") || "";

        let desktopPrefs = {};
        if (window.gateDesktop?.loadPrefs) {
          desktopPrefs = (await window.gateDesktop.loadPrefs()) || {};
        }

        const merged = { ...localPrefs, ...desktopPrefs };

        if (Array.isArray(merged.unlockedKeys) && merged.unlockedKeys.length > 0) {
          setUnlockedKeys(merged.unlockedKeys);
        } else if (Array.isArray(parsedSessionKeys)) {
          setUnlockedKeys(parsedSessionKeys);
        }

        if (typeof merged.adminSessionPass === "string" && merged.adminSessionPass) {
          setAdminSessionPass(merged.adminSessionPass);
        } else if (savedSessionAdmin) {
          setAdminSessionPass(savedSessionAdmin);
        }

        if (typeof merged.role === "string" && ROLE_LABELS[merged.role]) {
          setRole(merged.role);
        }
        if (typeof merged.activeDepartment === "string") {
          setActiveDepartment(merged.activeDepartment);
        }
        if (typeof merged.departmentFilter === "string") {
          setDepartmentFilter(merged.departmentFilter);
        }
        if (typeof merged.soundEnabled === "boolean") {
          setSoundEnabled(merged.soundEnabled);
        }
      } catch {
        // Bỏ qua nếu trình duyệt chặn storage
      } finally {
        setStorageReady(true);
      }

      if (window.gateDesktop?.getAppVersion) {
        try {
          const ver = await window.gateDesktop.getAppVersion();
          if (ver) setAppVersion(String(ver));
        } catch {
          // ignore
        }
      }

      if (window.gateDesktop?.checkForUpdates) {
        setTimeout(async () => {
          try {
            const res = await window.gateDesktop.checkForUpdates();
            if (res?.ok) {
              if (res.currentVersion) setAppVersion(res.currentVersion);
              if (res.hasUpdate) setAvailableUpdate(res);
            }
          } catch {
            // ignore silent background check errors
          }
        }, 1800);
      }
    }

    initStorageAndDesktop();

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    livePrefsRef.current = { role, activeDepartment, soundEnabled };
  }, [role, activeDepartment, soundEnabled]);

  useEffect(() => {
    if (!storageReady || typeof window === "undefined") return;
    const prefsPayload = {
      role,
      activeDepartment,
      departmentFilter,
      unlockedKeys,
      adminSessionPass,
      soundEnabled,
    };
    try {
      window.sessionStorage.setItem(
        "gate_unlocked_access_keys",
        JSON.stringify(unlockedKeys)
      );
      window.localStorage.setItem("gate_user_prefs", JSON.stringify(prefsPayload));
    } catch {
      // Bỏ qua nếu trình duyệt chặn storage
    }
    if (window.gateDesktop?.savePrefs) {
      window.gateDesktop.savePrefs(prefsPayload).catch(() => {});
    }
  }, [role, activeDepartment, departmentFilter, unlockedKeys, adminSessionPass, soundEnabled, storageReady]);

  useEffect(() => {
    fetchRegistrations();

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

  useEffect(() => {
    if (typeof window === "undefined" || !window.gateDesktop) return;

    const unsubProgress = window.gateDesktop.onUpdateProgress
      ? window.gateDesktop.onUpdateProgress((prog) => {
          setUpdateState((prev) => ({
            ...prev,
            phase: prog.phase || prev.phase,
            percent: typeof prog.percent === "number" ? prog.percent : prev.percent,
            transferredBytes:
              typeof prog.transferredBytes === "number"
                ? prog.transferredBytes
                : prev.transferredBytes,
            totalBytes:
              typeof prog.totalBytes === "number" && prog.totalBytes > 0
                ? prog.totalBytes
                : prev.totalBytes,
            latestVersion: prog.latestVersion || prev.latestVersion,
          }));
        })
      : () => {};

    const unsubTrigger = window.gateDesktop.onTriggerUpdateCheck
      ? window.gateDesktop.onTriggerUpdateCheck(() => {
          handleCheckAndUpdate(false);
        })
      : () => {};

    return () => {
      unsubProgress();
      unsubTrigger();
    };
  }, []);

  async function startUpdateDownload(releaseInfo) {
    if (!window.gateDesktop?.downloadAndInstallUpdate) return;
    setUpdateModalOpen(true);
    setUpdateState({
      phase: "downloading",
      percent: 1,
      transferredBytes: 0,
      totalBytes: Number(releaseInfo?.sizeBytes || 0),
      currentVersion: releaseInfo?.currentVersion || appVersion,
      latestVersion: releaseInfo?.latestVersion || "",
      error: "",
      info: releaseInfo,
    });

    const dlRes = await window.gateDesktop.downloadAndInstallUpdate(releaseInfo);
    if (!dlRes?.ok) {
      setUpdateState((prev) => ({
        ...prev,
        phase: "error",
        error: dlRes?.error || "Không thể tải bản cập nhật.",
      }));
    }
  }

  async function handleCheckAndUpdate(forceReinstall = false) {
    if (typeof window === "undefined") return;

    // Trên trình duyệt Web: tải thẳng bộ cài .exe mới nhất từ GitHub Releases
    if (!window.gateDesktop?.checkForUpdates) {
      window.open(
        "https://github.com/kuroshiroloveloan-ops/gate/releases/latest/download/GateControl-Setup.exe",
        "_blank",
        "noopener,noreferrer"
      );
      return;
    }

    setUpdateModalOpen(true);
    setUpdateState((prev) => ({
      ...prev,
      phase: "checking",
      percent: 0,
      error: "",
      currentVersion: appVersion || prev.currentVersion,
    }));

    const checkRes = await window.gateDesktop.checkForUpdates();
    if (!checkRes?.ok) {
      setUpdateState((prev) => ({
        ...prev,
        phase: "error",
        currentVersion: checkRes?.currentVersion || appVersion,
        error: checkRes?.error || "Không thể kết nối GitHub Releases để kiểm tra bản mới.",
      }));
      return;
    }

    if (checkRes.currentVersion) {
      setAppVersion(checkRes.currentVersion);
    }

    if (checkRes.hasUpdate || forceReinstall) {
      setAvailableUpdate(checkRes.hasUpdate ? checkRes : null);
      await startUpdateDownload(checkRes);
    } else {
      setAvailableUpdate(null);
      setUpdateState({
        phase: "up-to-date",
        percent: 100,
        transferredBytes: 0,
        totalBytes: Number(checkRes.sizeBytes || 0),
        currentVersion: checkRes.currentVersion,
        latestVersion: checkRes.latestVersion,
        error: "",
        info: checkRes,
      });
    }
  }

  async function handleCancelUpdateDownload() {
    if (window.gateDesktop?.cancelUpdateDownload) {
      await window.gateDesktop.cancelUpdateDownload();
    }
    setUpdateState((prev) => ({ ...prev, phase: "idle", percent: 0 }));
    setUpdateModalOpen(false);
  }

  useEffect(() => {
    return () => {
      if (paperPreviewUrl) {
        URL.revokeObjectURL(paperPreviewUrl);
      }
    };
  }, [paperPreviewUrl]);

  const currentAccessKey = useMemo(
    () => getAccessKey(role, activeDepartment),
    [role, activeDepartment]
  );

  const isCurrentUnlocked = useMemo(() => {
    if (!currentAccessKey) return false;
    return unlockedKeys.includes(currentAccessKey);
  }, [currentAccessKey, unlockedKeys]);

  const canOperate = mounted && storageReady && isCurrentUnlocked;

  useEffect(() => {
    if (canOperate && role === "admin" && adminSessionPass) {
      fetchAdminSettings(adminSessionPass);
    }
  }, [canOperate, role, adminSessionPass]);

  const pendingNotifications = useMemo(
    () => registrations.filter((r) => isEligibleForRole(r, role, activeDepartment)),
    [registrations, role, activeDepartment]
  );

  const dashboardStats = useMemo(() => {
    const todayStr = getLocalDateString(new Date());
    let waitingPipeline = 0;
    let insideFactory = 0;
    let overstayCount = 0;
    let completedToday = 0;

    for (const r of registrations) {
      if (["gate_registered", "hr_confirmed", "dept_confirmed", "pending_boss"].includes(r.status)) {
        waitingPipeline += 1;
      }
      if (r.status === "checked_in") {
        insideFactory += 1;
        const stay = formatStayDuration(r.check_in_time, nowMs);
        if (stay?.isOverstay) overstayCount += 1;
      }
      if (r.status === "checked_out") {
        const refDate = r.check_out_time || r.updated_at || r.created_at;
        if (refDate && getLocalDateString(new Date(refDate)) === todayStr) {
          completedToday += 1;
        }
      }
    }

    return {
      myQueue: pendingNotifications.length,
      waitingPipeline,
      insideFactory,
      overstayCount,
      completedToday,
    };
  }, [registrations, pendingNotifications.length, nowMs]);

  async function fetchAdminSettings(passToUse) {
    try {
      const res = await fetch("/api/admin-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get", adminPassword: passToUse }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setAppToken(json.appToken || "");
        setBossUid(json.bossUid || "");
        if (json.passwords) {
          setPasswordConfig(json.passwords);
        }
      }
    } catch {
      // Không chặn giao diện nếu tải cấu hình chậm
    }
  }

  async function openHistoryModal(reg) {
    setHistoryModalReg(reg);
    setHistoryLogs([]);
    setLoadingHistory(true);
    try {
      const { data } = await supabase
        .from("approval_logs")
        .select("*")
        .eq("registration_id", reg.id)
        .order("created_at", { ascending: true });
      setHistoryLogs(data || []);
    } finally {
      setLoadingHistory(false);
    }
  }

  async function handleFileSelect(e) {
    const rawFile = e.target.files?.[0] || null;
    if (paperPreviewUrl) {
      URL.revokeObjectURL(paperPreviewUrl);
      setPaperPreviewUrl("");
    }
    setCompressionInfo("");

    if (!rawFile) {
      setPaperFile(null);
      return;
    }

    setPaperPreviewUrl(URL.createObjectURL(rawFile));

    // Tự động nén nếu ảnh lớn hơn 350 KB
    if (rawFile.size > 350 * 1024) {
      setCompressingImage(true);
      try {
        const compressedBlob = await imageCompression(rawFile, {
          maxSizeMB: 0.42,
          maxWidthOrHeight: 1600,
          useWebWorker: true,
        });
        const compressedFile = new File([compressedBlob], rawFile.name, {
          type: compressedBlob.type || rawFile.type,
          lastModified: Date.now(),
        });
        setPaperFile(compressedFile);
        setCompressionInfo(
          `Đã nén tối ưu: ${formatFileSize(rawFile.size)} → ${formatFileSize(compressedFile.size)}`
        );
      } catch {
        setPaperFile(rawFile);
        setCompressionInfo(`Dung lượng ảnh: ${formatFileSize(rawFile.size)}`);
      } finally {
        setCompressingImage(false);
      }
    } else {
      setPaperFile(rawFile);
      setCompressionInfo(`Dung lượng ảnh: ${formatFileSize(rawFile.size)}`);
    }
  }

  function clearSelectedPaperFile() {
    if (paperPreviewUrl) {
      URL.revokeObjectURL(paperPreviewUrl);
    }
    setPaperFile(null);
    setPaperPreviewUrl("");
    setCompressionInfo("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleEnableWebPush() {
    if (typeof window === "undefined") return;
    if (role === "department" && !activeDepartment) {
      alert("Vui lòng chọn bộ phận trước khi bật thông báo.");
      return;
    }

    if (window.gateDesktop?.isDesktop || navigator.userAgent.includes("Electron")) {
      const label = getAccessDisplayName(role, activeDepartment);
      if (window.gateDesktop?.notify) {
        window.gateDesktop.notify({
          title: "Kiểm Soát Xe Ra Vào Cổng",
          body: `Đã kích hoạt thông báo máy tính cho ${label}!`,
        });
      }
      setAlertBanner(`Đã kích hoạt thông báo Windows trực tiếp cho ${label}.`);
      return;
    }

    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      alert("Thiết bị hoặc trình duyệt này không hỗ trợ Web Push.");
      return;
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) {
      alert("Chưa cấu hình biến môi trường NEXT_PUBLIC_VAPID_PUBLIC_KEY.");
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
    setShowPassword(false);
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

  async function handlePasswordSubmit(e) {
    e.preventDefault();
    if (!authModal) return;

    const cleanPassword = passwordInput.trim();
    if (!cleanPassword) {
      setPasswordError("Vui lòng nhập mật khẩu.");
      return;
    }

    setVerifyingAuth(true);
    setPasswordError("");
    try {
      const res = await fetch("/api/verify-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: authModal.nextRole,
          department: authModal.nextDept,
          password: cleanPassword,
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.ok) {
        setPasswordError(
          `Sai mật khẩu cho ${getAccessDisplayName(authModal.nextRole, authModal.nextDept)}. Vui lòng thử lại.`
        );
        return;
      }

      const key = getAccessKey(authModal.nextRole, authModal.nextDept);
      setUnlockedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      setRole(authModal.nextRole);

      if (authModal.nextRole === "admin") {
        setAdminSessionPass(cleanPassword);
        try {
          window.sessionStorage.setItem("gate_admin_session_pass", cleanPassword);
        } catch {
          // ignore
        }
      }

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
    } catch {
      setPasswordError("Không thể kết nối máy chủ xác thực. Vui lòng thử lại.");
    } finally {
      setVerifyingAuth(false);
    }
  }

  function handleLockCurrentAccess() {
    if (!currentAccessKey) return;
    setUnlockedKeys((prev) => prev.filter((k) => k !== currentAccessKey));
    if (role === "admin") {
      setAdminSessionPass("");
      try {
        window.sessionStorage.removeItem("gate_admin_session_pass");
      } catch {
        // ignore
      }
    }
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
    const q = searchQuery.trim().toLowerCase();
    const todayStr = getLocalDateString(new Date());

    return registrations.filter((r) => {
      if (departmentFilter !== "ALL" && (r.target_department || "").trim() !== departmentFilter) {
        return false;
      }

      if (statusTab === "MY_QUEUE" && !isEligibleForRole(r, role, activeDepartment)) {
        return false;
      } else if (statusTab === "INSIDE" && r.status !== "checked_in") {
        return false;
      } else if (
        statusTab === "PENDING" &&
        !["gate_registered", "hr_confirmed", "dept_confirmed", "pending_boss"].includes(r.status)
      ) {
        return false;
      } else if (
        statusTab === "REJECTED" &&
        !["dept_rejected", "rejected", "rework_requested"].includes(r.status)
      ) {
        return false;
      } else if (statusTab === "TODAY") {
        const createdDate = r.created_at ? getLocalDateString(new Date(r.created_at)) : "";
        const checkInDate = r.check_in_time ? getLocalDateString(new Date(r.check_in_time)) : "";
        const checkOutDate = r.check_out_time ? getLocalDateString(new Date(r.check_out_time)) : "";
        if (createdDate !== todayStr && checkInDate !== todayStr && checkOutDate !== todayStr) {
          return false;
        }
      }

      if (dateFilter) {
        const createdDate = r.created_at ? getLocalDateString(new Date(r.created_at)) : "";
        const checkInDate = r.check_in_time ? getLocalDateString(new Date(r.check_in_time)) : "";
        if (createdDate !== dateFilter && checkInDate !== dateFilter) {
          return false;
        }
      }

      if (q) {
        const haystack = [
          r.plate_number,
          r.ticket_code,
          r.company_name,
          r.driver_name,
          r.driver_phone,
          r.purpose,
          r.target_department,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (!haystack.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [registrations, departmentFilter, statusTab, role, activeDepartment, dateFilter, searchQuery]);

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
        const bannerMsg =
          changed.length === 1
            ? `Cập nhật mới: Xe ${first.plate_number} (${first.target_department || ""}) → ${statusText}`
            : `Có ${changed.length} phiếu xe vừa cập nhật trạng thái mới.`;
        setAlertBanner(bannerMsg);

        const prefs = livePrefsRef.current;
        if (prefs.soundEnabled) {
          playAlertBeep();
        }
        if (typeof window !== "undefined" && window.gateDesktop?.notify) {
          const relevant = changed.find((item) =>
            isEligibleForRole(item, prefs.role, prefs.activeDepartment)
          );
          const targetItem = relevant || first;
          const targetStatusText = STATUS_LABELS[targetItem.status]?.text || targetItem.status;
          window.gateDesktop.notify({
            title: relevant ? "Có phiếu xe mới cần xử lý" : "Cập nhật trạng thái xe",
            body: `Biển số ${targetItem.plate_number} (${targetItem.company_name || ""}) → ${targetStatusText}`,
          });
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

  async function handleSaveSettings(e) {
    e.preventDefault();
    if (!adminSessionPass) {
      alert("Phiên Admin đã hết hạn. Vui lòng khóa và nhập lại mật khẩu Admin.");
      return;
    }
    setSavingSettings(true);
    try {
      const res = await fetch("/api/admin-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          adminPassword: adminSessionPass,
          appToken,
          bossUid,
          passwords: passwordConfig,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Không thể lưu cấu hình.");
      }

      if (passwordConfig?.roles?.admin && passwordConfig.roles.admin !== adminSessionPass) {
        setAdminSessionPass(passwordConfig.roles.admin);
        try {
          window.sessionStorage.setItem("gate_admin_session_pass", passwordConfig.roles.admin);
        } catch {
          // ignore
        }
      }

      alert("Đã lưu cấu hình hệ thống thành công!");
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
        const ext = (paperFile.name.split(".").pop() || "jpg").toLowerCase();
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
      const ticketCode = `XE-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${Math.floor(
        1000 + Math.random() * 9000
      )}`;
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
      clearSelectedPaperFile();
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
      alert("Đã gửi thông báo WeChat / WxPusher (kèm nút duyệt 1 chạm) tới Sếp!");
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
          alert("Không có xe nào được chọn đang ở trạng thái 'Đang ở trong nhà máy'.");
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

  async function handleExportExcel() {
    setExportingExcel(true);
    try {
      const XLSX = await import("xlsx");
      const rows = filteredRegistrations.map((r, idx) => ({
        STT: idx + 1,
        "Mã phiếu": r.ticket_code || "",
        "Ngày đăng ký": r.created_at ? new Date(r.created_at).toLocaleString("vi-VN") : "",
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
      const suffix = dateFilter || getLocalDateString(new Date());
      XLSX.writeFile(wb, `BaoCaoXeRaVao_${suffix}.xlsx`);
    } catch (err) {
      alert("Lỗi xuất Excel: " + err.message);
    } finally {
      setExportingExcel(false);
    }
  }

  return (
    <div className="min-h-dvh bg-slate-100 pb-12">
      {/* Password Verification Modal */}
      {authModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handlePasswordSubmit}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <Icon name="lock" className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-600">
                  Xác thực quyền thao tác
                </p>
                <h2 id="auth-modal-title" className="text-lg font-bold text-slate-900">
                  {getAccessDisplayName(authModal.nextRole, authModal.nextDept)}
                </h2>
                <p className="text-xs text-slate-500">
                  Nhập mật khẩu của vai trò hoặc bộ phận để mở khóa chức năng xử lý phiếu.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="role-password-input" className="block text-xs font-semibold text-slate-700">
                Mật khẩu truy cập
              </label>
              <div className="relative">
                <input
                  id="role-password-input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu..."
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (passwordError) setPasswordError("");
                  }}
                  className="w-full min-h-[46px] border border-slate-300 rounded-xl pl-4 pr-12 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                >
                  <Icon name={showPassword ? "eye-off" : "eye"} className="w-4 h-4" />
                </button>
              </div>
              {passwordError && (
                <p role="alert" className="text-xs text-rose-600 font-semibold flex items-center gap-1.5">
                  <Icon name="alert" className="w-4 h-4 shrink-0" />
                  <span>{passwordError}</span>
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setAuthModal(null);
                  setPasswordInput("");
                  setPasswordError("");
                }}
                className="min-h-[44px] border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold px-4 py-2.5 rounded-xl text-sm cursor-pointer"
              >
                Đóng / Đổi vai trò
              </button>
              <button
                type="submit"
                disabled={verifyingAuth}
                className="min-h-[44px] bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2.5 rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Icon name="unlock" className="w-4 h-4" />
                <span>{verifyingAuth ? "Đang kiểm tra..." : "Mở khóa truy cập"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxReg && lightboxReg.paper_form_url && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Ảnh tờ khai xe ${lightboxReg.plate_number}`}
          onClick={() => setLightboxReg(null)}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm p-4 flex flex-col items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-3xl w-full flex items-center justify-between text-white mb-3 gap-3"
          >
            <div>
              <p className="text-sm font-bold">
                Ảnh tờ khai — Xe {lightboxReg.plate_number} ({lightboxReg.company_name})
              </p>
              <p className="text-xs text-slate-300">{lightboxReg.ticket_code}</p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={lightboxReg.paper_form_url}
                target="_blank"
                rel="noreferrer"
                className="bg-white/15 hover:bg-white/25 text-white text-xs font-semibold px-3.5 py-2 rounded-full"
              >
                Mở tab gốc
              </a>
              <button
                type="button"
                onClick={() => setLightboxReg(null)}
                className="inline-flex items-center gap-1 bg-white/20 hover:bg-white/30 text-white text-xs font-semibold px-3.5 py-2 rounded-full cursor-pointer"
              >
                <Icon name="x" className="w-4 h-4" />
                <span>Đóng</span>
              </button>
            </div>
          </div>
          <img
            src={lightboxReg.paper_form_url}
            alt={`Tờ khai xe ${lightboxReg.plate_number}`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80dvh] max-w-full rounded-2xl object-contain bg-slate-900 shadow-2xl"
          />
        </div>
      )}

      {/* Approval History Logs Modal */}
      {historyModalReg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-modal-title"
          onClick={() => setHistoryModalReg(null)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[85dvh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div>
                <h2 id="history-modal-title" className="text-base font-bold text-slate-900">
                  Lịch sử xử lý — Xe {historyModalReg.plate_number}
                </h2>
                <p className="text-xs text-slate-500">
                  Mã phiếu: {historyModalReg.ticket_code || `#${historyModalReg.id}`} •{" "}
                  {historyModalReg.company_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalReg(null)}
                aria-label="Đóng lịch sử"
                className="w-9 h-9 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <Icon name="x" className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {loadingHistory ? (
                <p className="text-sm text-slate-500 text-center py-6">Đang tải lịch sử duyệt...</p>
              ) : historyLogs.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">
                  Chưa có bản ghi lịch sử nào cho phiếu xe này.
                </p>
              ) : (
                <ol className="relative border-l-2 border-blue-200 ml-3 space-y-4">
                  {historyLogs.map((item) => (
                    <li key={item.id} className="ml-5">
                      <span className="absolute -left-[7px] mt-1.5 w-3 h-3 rounded-full bg-blue-600 ring-4 ring-white" />
                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-blue-800">{item.step_name}</span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {item.created_at
                              ? new Date(item.created_at).toLocaleString("vi-VN")
                              : ""}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-slate-900">{item.action}</p>
                        <p className="text-xs text-slate-500">
                          Thực hiện bởi: <b className="text-slate-700">{item.actor_name || "-"}</b>
                        </p>
                        {item.note && (
                          <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-2.5 py-1.5 mt-1">
                            Ghi chú: {item.note}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Desktop One-Click Self-Update Modal */}
      {updateModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="update-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    updateState.phase === "error"
                      ? "bg-rose-50 text-rose-600"
                      : updateState.phase === "up-to-date"
                      ? "bg-emerald-50 text-emerald-600"
                      : "bg-blue-50 text-blue-600"
                  }`}
                >
                  <Icon
                    name={
                      updateState.phase === "error"
                        ? "alert"
                        : updateState.phase === "up-to-date"
                        ? "check-circle"
                        : "refresh"
                    }
                    className={`w-5 h-5 ${
                      updateState.phase === "checking" ? "animate-spin" : ""
                    }`}
                  />
                </div>
                <div>
                  <h2 id="update-modal-title" className="text-base font-bold text-slate-900">
                    Cập nhật phần mềm tự động
                  </h2>
                  <p className="text-xs text-slate-500">
                    Phiên bản đang chạy:{" "}
                    <strong className="font-mono text-slate-700">
                      v{updateState.currentVersion || appVersion || "1.1.0"}
                    </strong>
                  </p>
                </div>
              </div>
              {updateState.phase !== "downloading" && updateState.phase !== "installing" && (
                <button
                  type="button"
                  onClick={() => setUpdateModalOpen(false)}
                  aria-label="Đóng hộp thoại cập nhật"
                  className="w-8 h-8 rounded-lg border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
                >
                  <Icon name="x" className="w-4 h-4" />
                </button>
              )}
            </div>

            {updateState.phase === "checking" && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-sm text-slate-700">
                Đang kiểm tra bản phát hành <code className="font-mono">.exe</code> mới nhất trên GitHub Releases...
              </div>
            )}

            {(updateState.phase === "downloading" || updateState.phase === "installing") && (
              <div className="space-y-3 bg-blue-50/70 border border-blue-200 rounded-xl p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-blue-950">
                  <span>
                    {updateState.phase === "installing"
                      ? `Đang cài đặt bản mới v${updateState.latestVersion}...`
                      : `Đang tải bản mới v${updateState.latestVersion}...`}
                  </span>
                  <span className="font-mono tabular-nums">{updateState.percent}%</span>
                </div>
                <div className="w-full h-2.5 bg-blue-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-150"
                    style={{ width: `${Math.max(4, updateState.percent)}%` }}
                  />
                </div>
                <p className="text-xs text-slate-600 tabular-nums">
                  {updateState.phase === "installing"
                    ? "Tải hoàn tất! Phần mềm sẽ tự động nâng cấp và khởi động lại ngay (giữ nguyên toàn bộ cấu hình & lịch sử)."
                    : updateState.totalBytes > 0
                    ? `Đã tải ${formatFileSize(updateState.transferredBytes)} / ${formatFileSize(
                        updateState.totalBytes
                      )}`
                    : "Đang tải gói cài đặt từ GitHub..."}
                </p>
                {updateState.phase === "downloading" && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={handleCancelUpdateDownload}
                      className="min-h-[36px] bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold px-3.5 py-1.5 rounded-lg cursor-pointer"
                    >
                      Hủy tải
                    </button>
                  </div>
                )}
              </div>
            )}

            {updateState.phase === "up-to-date" && (
              <div className="space-y-3">
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-4 text-sm font-medium">
                  Bạn đang sử dụng phiên bản mới nhất (
                  <strong className="font-mono">v{updateState.currentVersion}</strong>). Không cần cập nhật thêm.
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  {updateState.info?.downloadUrl && (
                    <button
                      type="button"
                      onClick={() => startUpdateDownload(updateState.info)}
                      className="min-h-[40px] text-xs font-semibold text-blue-600 hover:bg-blue-50 px-3 py-2 rounded-xl border border-blue-200 cursor-pointer"
                    >
                      Cài đặt lại bản này
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setUpdateModalOpen(false)}
                    className="min-h-[40px] ml-auto bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold px-5 py-2 rounded-xl cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            )}

            {updateState.phase === "error" && (
              <div className="space-y-3">
                <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl p-4 text-xs font-medium space-y-1">
                  <p className="font-bold text-sm">Không thể tự động cập nhật</p>
                  <p>{updateState.error}</p>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setUpdateModalOpen(false)}
                    className="min-h-[40px] border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCheckAndUpdate(false)}
                    className="min-h-[40px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                  >
                    Thử lại
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Top Navigation & Brand Bar */}
      <header className="bg-white border-b border-slate-200/90 sticky top-0 z-30 shadow-sm">
        <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Left: Brand & Quick Notification Controls */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-sm shrink-0">
                <Icon name="shield" className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                    Kiểm Soát Xe Ra Vào Cổng
                  </h1>
                  <span
                    title="Kết nối dữ liệu thời gian thực"
                    className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Realtime
                  </span>
                  {isDesktopApp && appVersion && (
                    <span className="inline-flex items-center font-mono text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full">
                      v{appVersion}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                  <span>Vai trò:</span>
                  <strong className="text-slate-800">
                    {role === "department"
                      ? activeDepartment
                        ? `BP ${activeDepartment}`
                        : "Bộ phận (Chưa chọn)"
                      : ROLE_LABELS[role]}
                  </strong>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md text-[11px] ${
                      canOperate
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    <Icon name={canOperate ? "unlock" : "lock"} className="w-3 h-3" />
                    {canOperate ? "Đã mở khóa" : "Đang khóa"}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setBellOpen((prev) => !prev)}
                aria-expanded={bellOpen}
                className="min-h-[40px] inline-flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer"
              >
                <Icon name="bell" className="w-4 h-4 text-amber-700" />
                <span className="hidden sm:inline">Chờ xử lý</span>
                <span className="bg-rose-600 text-white text-xs font-bold px-2 py-0.5 rounded-full tabular-nums">
                  {pendingNotifications.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSoundEnabled((prev) => !prev)}
                aria-pressed={soundEnabled}
                title={soundEnabled ? "Tắt âm báo" : "Bật âm báo"}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  soundEnabled
                    ? "bg-slate-50 border-slate-300 text-slate-800 hover:bg-slate-100"
                    : "bg-slate-100 border-slate-200 text-slate-400"
                }`}
              >
                <Icon name={soundEnabled ? "volume-on" : "volume-off"} className="w-4 h-4" />
                <span className="hidden md:inline">{soundEnabled ? "Chuông" : "Tắt tiếng"}</span>
              </button>

              {canOperate && (
                <button
                  type="button"
                  disabled={subscribingPush}
                  onClick={handleEnableWebPush}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-900 transition cursor-pointer"
                >
                  <Icon name="smartphone" className="w-4 h-4 text-indigo-700" />
                  <span>
                    {subscribingPush
                      ? "Đang bật..."
                      : isDesktopApp
                      ? "Thông báo PC"
                      : "Bật Push"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleCheckAndUpdate(false)}
                title={
                  isDesktopApp
                    ? "Tự động kiểm tra, tải bản .exe mới nhất trên GitHub và nâng cấp ngay"
                    : "Tải bộ cài đặt phần mềm máy tính (.exe) mới nhất"
                }
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  availableUpdate
                    ? "bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white shadow-sm"
                    : "bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-900"
                }`}
              >
                <Icon
                  name={isDesktopApp ? "refresh" : "download"}
                  className={`w-4 h-4 ${
                    availableUpdate ? "text-white" : "text-blue-700"
                  }`}
                />
                <span>
                  {isDesktopApp
                    ? availableUpdate
                      ? `Cập nhật bản mới (v${availableUpdate.latestVersion})`
                      : "Kiểm tra & Cập nhật bản mới"
                    : "Tải bản PC (.exe)"}
                </span>
              </button>
            </div>
          </div>

          {/* Right: Role Switcher, Unlock & Excel Export */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <select
              aria-label="Chọn vai trò sử dụng"
              value={role}
              onChange={(e) => handleRoleChange(e.target.value)}
              className="min-h-[42px] flex-1 sm:flex-initial border border-slate-300 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold bg-slate-50 hover:bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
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
                className="min-h-[42px] flex-1 sm:flex-initial border border-blue-300 rounded-xl px-3 py-2 text-base sm:text-xs font-semibold bg-blue-50 text-blue-950 focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
              >
                <option value="">-- Chọn Bộ phận --</option>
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
                className="min-h-[42px] inline-flex items-center gap-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer shrink-0"
              >
                <Icon name="lock" className="w-3.5 h-3.5" />
                <span>Khóa</span>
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
                className="min-h-[42px] inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer shrink-0"
              >
                <Icon name="unlock" className="w-3.5 h-3.5" />
                <span>Mở khóa</span>
              </button>
            )}

            <button
              type="button"
              disabled={exportingExcel}
              onClick={handleExportExcel}
              className="min-h-[42px] inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer shrink-0"
            >
              <Icon name="download" className="w-3.5 h-3.5" />
              <span>{exportingExcel ? "Đang xuất..." : "Xuất Excel"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-3.5 sm:px-6 pt-4 sm:pt-6 space-y-5">
        {/* Realtime Toast Banner */}
        {alertBanner && (
          <div
            role="status"
            aria-live="polite"
            className="bg-blue-700 text-white px-4 py-3 rounded-2xl shadow-md flex items-center justify-between gap-3 text-sm font-medium"
          >
            <div className="flex items-center gap-2.5">
              <Icon name="bell" className="w-4 h-4 shrink-0" />
              <span>{alertBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setAlertBanner("")}
              className="text-white/90 hover:text-white text-xs font-semibold bg-white/15 px-3 py-1.5 rounded-lg shrink-0 cursor-pointer"
            >
              Đóng
            </button>
          </div>
        )}

        {/* Quick Pending Drawer */}
        {bellOpen && (
          <section className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                <Icon name="bell" className="w-4 h-4 text-amber-700" />
                <span>Phiếu đang chờ vai trò của bạn xử lý ({pendingNotifications.length})</span>
              </h2>
              <button
                type="button"
                onClick={() => setBellOpen(false)}
                className="text-xs font-semibold text-amber-900 underline cursor-pointer"
              >
                Thu gọn
              </button>
            </div>
            {pendingNotifications.length === 0 ? (
              <p className="text-xs text-amber-900">
                Hiện không có phiếu xe nào chờ xử lý ở vai trò này.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {pendingNotifications.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setStatusTab("MY_QUEUE");
                      setBellOpen(false);
                    }}
                    className="text-left bg-white hover:bg-amber-50/50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="truncate">
                      <b className="text-blue-700 text-sm tabular-nums">{item.plate_number}</b> —{" "}
                      <span className="font-medium text-slate-800">{item.company_name}</span>
                      {item.target_department ? ` (BP ${item.target_department})` : ""}
                    </div>
                    <span className="shrink-0 font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                      {STATUS_LABELS[item.status]?.text || item.status}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 4 Live Operational KPI Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setStatusTab(statusTab === "MY_QUEUE" ? "ALL" : "MY_QUEUE")}
            className={`text-left bg-white p-4 rounded-2xl border transition shadow-sm cursor-pointer ${
              statusTab === "MY_QUEUE"
                ? "border-blue-600 ring-2 ring-blue-500/20"
                : "border-slate-200/90 hover:border-blue-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Cần bạn xử lý</span>
              <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <Icon name="bell" className="w-4 h-4" />
              </span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-2 tabular-nums">
              {dashboardStats.myQueue}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              Theo vai trò đang chọn
            </p>
          </button>

          <button
            type="button"
            onClick={() => setStatusTab(statusTab === "PENDING" ? "ALL" : "PENDING")}
            className={`text-left bg-white p-4 rounded-2xl border transition shadow-sm cursor-pointer ${
              statusTab === "PENDING"
                ? "border-amber-500 ring-2 ring-amber-500/20"
                : "border-slate-200/90 hover:border-amber-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Đang chờ duyệt</span>
              <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <Icon name="clock" className="w-4 h-4" />
              </span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-2 tabular-nums">
              {dashboardStats.waitingPipeline}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              Cổng → NS → BP → Sếp
            </p>
          </button>

          <button
            type="button"
            onClick={() => setStatusTab(statusTab === "INSIDE" ? "ALL" : "INSIDE")}
            className={`text-left bg-white p-4 rounded-2xl border transition shadow-sm cursor-pointer ${
              statusTab === "INSIDE"
                ? "border-teal-600 ring-2 ring-teal-500/20"
                : "border-slate-200/90 hover:border-teal-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Đang trong xưởng</span>
              <span className="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center">
                <Icon name="truck" className="w-4 h-4" />
              </span>
            </div>
            <div className="flex items-baseline gap-2 mt-2">
              <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {dashboardStats.insideFactory}
              </p>
              {dashboardStats.overstayCount > 0 && (
                <span className="text-[11px] font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full">
                  {dashboardStats.overstayCount} xe &gt; {OVERSTAY_HOURS}h
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              Xe đã vào, chưa ra cổng
            </p>
          </button>

          <button
            type="button"
            onClick={() => setStatusTab(statusTab === "TODAY" ? "ALL" : "TODAY")}
            className={`text-left bg-white p-4 rounded-2xl border transition shadow-sm cursor-pointer ${
              statusTab === "TODAY"
                ? "border-emerald-600 ring-2 ring-emerald-500/20"
                : "border-slate-200/90 hover:border-emerald-300"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Đã ra cổng hôm nay</span>
              <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Icon name="check-circle" className="w-4 h-4" />
              </span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-2 tabular-nums">
              {dashboardStats.completedToday}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              Hoàn tất lượt vào/ra
            </p>
          </button>
        </section>

        {/* Locked Role Callout */}
        {!canOperate && (
          <section className="bg-white p-6 rounded-2xl border border-slate-200/90 shadow-sm text-center space-y-3">
            {role === "department" && !activeDepartment ? (
              <>
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <Icon name="building" className="w-6 h-6" />
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900">
                  Chọn Bộ phận tiếp nhận để bắt đầu làm việc
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                  Bấm chọn bộ phận của bạn bên dưới để nhập mật khẩu xác nhận phiếu xe:
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {DEPARTMENTS.map((dept) => (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => handleDepartmentSelect(dept)}
                      className="min-h-[44px] bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 font-semibold px-4 py-2 rounded-xl text-sm transition cursor-pointer"
                    >
                      {dept} ({departmentCounts[dept] || 0})
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                  <Icon name="lock" className="w-6 h-6" />
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900">
                  Chế độ chỉ xem — {getAccessDisplayName(role, activeDepartment)} đang khóa
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 max-w-lg mx-auto">
                  Bạn vẫn có thể tra cứu danh sách xe bên dưới. Để đăng ký hoặc phê duyệt phiếu, vui lòng mở khóa bằng mật khẩu.
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openPasswordModal(
                        role,
                        role === "department" ? activeDepartment : "",
                        role === "department" ? activeDepartment : null
                      )
                    }
                    className="min-h-[46px] inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold px-6 py-2.5 rounded-xl text-sm shadow-sm transition cursor-pointer"
                  >
                    <Icon name="unlock" className="w-4 h-4" />
                    <span>Nhập mật khẩu {getAccessDisplayName(role, activeDepartment)}</span>
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {/* Gatekeeper Registration Form */}
        {canOperate && role === "gatekeeper" && (
          <form
            onSubmit={handleCreateRegistration}
            className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/90 shadow-sm space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Icon name="plus" className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900">
                    {resubmitFromId
                      ? "Bước 1: Sửa & Đăng ký lại phiếu xe"
                      : "Bước 1: Đăng ký xe mới tại cổng"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Gõ biển số cũ để tự động điền thông tin tài xế & đơn vị vận tải
                  </p>
                </div>
              </div>

              {savedVehicles.length > 0 && (
                <select
                  aria-label="Chọn nhanh xe cũ đã từng vào"
                  defaultValue=""
                  onChange={(e) => {
                    const found = savedVehicles.find((v) => String(v.id) === e.target.value);
                    if (found) applyVehiclePreset(found);
                  }}
                  className="min-h-[42px] border border-blue-200 bg-blue-50/80 text-blue-950 rounded-xl px-3.5 py-2 text-sm sm:text-xs font-semibold cursor-pointer"
                >
                  <option value="">-- Chọn nhanh xe quen ({savedVehicles.length} xe) --</option>
                  {savedVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate_number} — {v.company_name} ({v.driver_name || "Không tên"})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {reworkFeedbackBanner && (
              <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl p-3.5 text-xs flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <Icon name="alert" className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <b>Yêu cầu chỉnh sửa / đăng ký lại:</b> {reworkFeedbackBanner}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResubmitFromId(null);
                    setReworkFeedbackBanner("");
                  }}
                  className="text-amber-800 font-semibold underline shrink-0 cursor-pointer"
                >
                  Hủy chế độ sửa
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div className="space-y-1">
                <label htmlFor="reg-plate" className="block text-xs font-semibold text-slate-700">
                  Biển số xe <span className="text-rose-600">*</span>
                </label>
                <input
                  id="reg-plate"
                  type="text"
                  list="saved-plates-list"
                  placeholder="VD: 99C-12345"
                  value={plateNumber}
                  onChange={(e) => handlePlateChange(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm font-bold uppercase tracking-wide text-blue-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <datalist id="saved-plates-list">
                  {savedVehicles.map((v) => (
                    <option
                      key={v.id}
                      value={v.plate_number}
                      label={`${v.company_name} - ${v.driver_name || ""}`}
                    />
                  ))}
                </datalist>
              </div>

              <div className="space-y-1">
                <label htmlFor="reg-type" className="block text-xs font-semibold text-slate-700">
                  Loại phương tiện
                </label>
                <select
                  id="reg-type"
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                >
                  {VEHICLE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="reg-dept" className="block text-xs font-semibold text-slate-700">
                  Bộ phận tiếp nhận
                </label>
                <select
                  id="reg-dept"
                  value={targetDepartment}
                  onChange={(e) => setTargetDepartment(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                >
                  {DEPARTMENTS.map((dept) => (
                    <option key={dept} value={dept}>
                      BP: {dept}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="reg-company" className="block text-xs font-semibold text-slate-700">
                  Công ty / Đơn vị vận tải <span className="text-rose-600">*</span>
                </label>
                <input
                  id="reg-company"
                  type="text"
                  placeholder="Tên công ty khách / NCC..."
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="reg-driver" className="block text-xs font-semibold text-slate-700">
                  Họ tên tài xế <span className="text-rose-600">*</span>
                </label>
                <input
                  id="reg-driver"
                  type="text"
                  placeholder="Nhập họ tên lái xe..."
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="reg-phone" className="block text-xs font-semibold text-slate-700">
                  Số điện thoại tài xế
                </label>
                <input
                  id="reg-phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="VD: 0912345678"
                  value={driverPhone}
                  onChange={(e) => setDriverPhone(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="reg-purpose" className="block text-xs font-semibold text-slate-700">
                Mục đích vào cổng / Hàng hóa
              </label>
              <input
                id="reg-purpose"
                type="text"
                placeholder="VD: Giao linh kiện, xuất hàng thành phẩm, liên hệ công tác..."
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2.5 text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {/* Image Capture + Auto-Compression Bar */}
            <div className="pt-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3 flex-wrap">
                <label className="min-h-[44px] inline-flex items-center gap-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold px-4 py-2 rounded-xl text-xs cursor-pointer transition">
                  <Icon name="camera" className="w-4 h-4 text-blue-600" />
                  <span>{paperFile ? "Đổi ảnh tờ khai" : "Chụp / Chọn ảnh tờ khai"}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileSelect}
                    className="sr-only"
                  />
                </label>

                {compressingImage && (
                  <span className="text-xs font-medium text-blue-600">
                    Đang nén ảnh tối ưu...
                  </span>
                )}

                {paperPreviewUrl && (
                  <div className="flex items-center gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-1.5 pr-3">
                    <img
                      src={paperPreviewUrl}
                      alt="Xem trước ảnh tờ khai"
                      className="w-10 h-10 rounded-lg object-cover border border-slate-200"
                    />
                    <div className="text-xs">
                      <p className="font-semibold text-emerald-700">{compressionInfo}</p>
                      <button
                        type="button"
                        onClick={clearSelectedPaperFile}
                        className="text-rose-600 hover:underline font-medium cursor-pointer"
                      >
                        Xóa ảnh
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || compressingImage}
                className="min-h-[48px] bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold px-6 py-3 rounded-xl text-sm shadow-sm transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <Icon name="send" className="w-4 h-4" />
                <span>
                  {submitting
                    ? "Đang gửi đăng ký..."
                    : resubmitFromId
                    ? "Gửi đăng ký lại"
                    : "Gửi đăng ký xe"}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Admin Configuration Panel */}
        {canOperate && role === "admin" && (
          <form
            onSubmit={handleSaveSettings}
            className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/90 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center">
                  <Icon name="settings" className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Cấu hình hệ thống & WxPusher
                  </h2>
                  <p className="text-xs text-slate-500">
                    Bảo mật trên máy chủ — chỉ Quản trị viên mở khóa mới xem và chỉnh sửa được
                  </p>
                </div>
              </div>

              {passwordConfig && (
                <button
                  type="button"
                  onClick={() => setShowAdminPasswordsSection((prev) => !prev)}
                  className="min-h-[38px] text-xs font-semibold text-blue-600 hover:bg-blue-50 px-3 py-1.5 rounded-lg border border-blue-200 cursor-pointer"
                >
                  {showAdminPasswordsSection
                    ? "Ẩn quản lý mật khẩu"
                    : "Đổi mật khẩu các Bộ phận / Vai trò"}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label htmlFor="wx-token" className="block text-xs font-semibold text-slate-700">
                  WXPUSHER_APP_TOKEN
                </label>
                <input
                  id="wx-token"
                  type="text"
                  placeholder="AT_..."
                  value={appToken}
                  onChange={(e) => setAppToken(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2 text-base sm:text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wx-uid" className="block text-xs font-semibold text-slate-700">
                  WXPUSHER_BOSS_UID (ngăn cách nhiều Sếp bằng dấu phẩy)
                </label>
                <input
                  id="wx-uid"
                  type="text"
                  placeholder="UID_xxx, UID_yyy"
                  value={bossUid}
                  onChange={(e) => setBossUid(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2 text-base sm:text-sm font-mono"
                />
              </div>
            </div>

            {showAdminPasswordsSection && passwordConfig && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Mật khẩu Vai trò & Bộ phận
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {["gatekeeper", "hr", "admin"].map((rKey) => (
                    <div key={rKey} className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        {ROLE_LABELS[rKey]}
                      </label>
                      <input
                        type="text"
                        value={passwordConfig.roles?.[rKey] || ""}
                        onChange={(e) =>
                          setPasswordConfig((prev) => ({
                            ...prev,
                            roles: { ...prev.roles, [rKey]: e.target.value },
                          }))
                        }
                        className="w-full min-h-[40px] border border-slate-300 bg-white rounded-lg px-3 py-1.5 text-sm"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
                  {DEPARTMENTS.map((dept) => (
                    <div key={dept} className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        BP {dept}
                      </label>
                      <input
                        type="text"
                        value={passwordConfig.departments?.[dept] || ""}
                        onChange={(e) =>
                          setPasswordConfig((prev) => ({
                            ...prev,
                            departments: { ...prev.departments, [dept]: e.target.value },
                          }))
                        }
                        className="w-full min-h-[40px] border border-slate-300 bg-white rounded-lg px-3 py-1.5 text-sm"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[44px] bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-xl cursor-pointer"
              >
                {savingSettings ? "Đang lưu..." : "Lưu cấu hình hệ thống"}
              </button>
            </div>
          </form>
        )}

        {/* Unified Search, Status Tabs, Date & Department Filter Bar */}
        <section className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/90 shadow-sm space-y-3.5">
          <div className="flex flex-col md:flex-row gap-3">
            {/* Search Box */}
            <div className="relative flex-1">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                <Icon name="search" className="w-4 h-4" />
              </span>
              <input
                type="search"
                aria-label="Tìm kiếm biển số, mã phiếu, công ty hoặc tài xế"
                placeholder="Tìm biển số, mã phiếu, tên tài xế, SĐT, công ty..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full min-h-[44px] border border-slate-300 rounded-xl pl-10 pr-9 py-2 text-base sm:text-sm bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                >
                  <Icon name="x" className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Date Filter */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <input
                  type="date"
                  aria-label="Lọc theo ngày"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  className="w-full min-h-[44px] border border-slate-300 rounded-xl px-3.5 py-2 text-base sm:text-xs font-medium bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                />
              </div>
              {(dateFilter || searchQuery || statusTab !== "ALL" || departmentFilter !== "ALL") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setDateFilter("");
                    setStatusTab("ALL");
                    if (role !== "department") setDepartmentFilter("ALL");
                  }}
                  className="min-h-[44px] text-xs font-semibold text-blue-600 hover:bg-blue-50 px-3 py-2 rounded-xl border border-blue-200 shrink-0 cursor-pointer"
                >
                  Đặt lại lọc
                </button>
              )}
            </div>
          </div>

          {/* Status Quick Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {[
              { id: "ALL", label: `Tất cả (${registrations.length})` },
              { id: "MY_QUEUE", label: `Cần tôi xử lý (${dashboardStats.myQueue})` },
              { id: "INSIDE", label: `Đang trong xưởng (${dashboardStats.insideFactory})` },
              { id: "PENDING", label: `Đang chờ duyệt (${dashboardStats.waitingPipeline})` },
              { id: "REJECTED", label: "Từ chối / Đăng ký lại" },
              { id: "TODAY", label: "Trong hôm nay" },
            ].map((tab) => {
              const active = statusTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusTab(tab.id)}
                  className={`min-h-[36px] shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    active
                      ? "bg-blue-600 text-white shadow-sm"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Department Filter Pills */}
          <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-xs font-semibold text-slate-500 mr-1 shrink-0">Bộ phận:</span>
            <button
              type="button"
              onClick={() => {
                setDepartmentFilter("ALL");
                setSelectedIds([]);
              }}
              className={`min-h-[34px] shrink-0 px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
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
                  className={`min-h-[34px] shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                    active
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <span>
                    {dept} ({count})
                  </span>
                  {role === "department" && !deptUnlocked && (
                    <Icon name="lock" className="w-3 h-3 opacity-75" />
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Bulk Operations Bar */}
        {canOperate && selectableRegistrations.length > 0 && (
          <section className="bg-white p-4 rounded-2xl border border-blue-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={handleSelectAllEligible}
                className="min-h-[38px] bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold px-3.5 py-1.5 rounded-xl cursor-pointer"
              >
                Chọn tất cả hợp lệ ({selectableRegistrations.length} xe)
              </button>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="min-h-[38px] bg-white border border-slate-300 hover:bg-slate-50 text-slate-600 font-semibold px-3.5 py-1.5 rounded-xl cursor-pointer"
                >
                  Bỏ chọn
                </button>
              )}
              <span className="text-slate-600 font-medium pl-1">
                Đang chọn: <b className="text-blue-700 tabular-nums">{selectedIds.length}</b> xe
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {role === "hr" && (
                <>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("hr_confirm")}
                    className="min-h-[40px] bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                  >
                    {bulkProcessing ? "Đang xử lý..." : "Nhân sự xác nhận mục đã chọn"}
                  </button>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("hr_notify_boss")}
                    className="min-h-[40px] bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                  >
                    {bulkProcessing ? "Đang gửi..." : "Trình Sếp tất cả đã chọn"}
                  </button>
                </>
              )}

              {role === "department" && (
                <button
                  type="button"
                  disabled={bulkProcessing || selectedIds.length === 0}
                  onClick={() => handleBulkAction("dept_confirm")}
                  className="min-h-[40px] bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                >
                  {bulkProcessing ? "Đang xử lý..." : "Bộ phận xác nhận mục đã chọn"}
                </button>
              )}

              {role === "gatekeeper" && (
                <>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("gate_check_in")}
                    className="min-h-[40px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                  >
                    {bulkProcessing ? "Đang xử lý..." : "Cho vào cổng xe đã chọn"}
                  </button>
                  <button
                    type="button"
                    disabled={bulkProcessing || selectedIds.length === 0}
                    onClick={() => handleBulkAction("gate_check_out")}
                    className="min-h-[40px] bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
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
                  className="min-h-[40px] bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                >
                  {bulkProcessing ? "Đang xóa..." : "Xóa các phiếu đã chọn"}
                </button>
              )}
            </div>
          </section>
        )}

        {/* Vehicle Cards List */}
        <section className="space-y-3.5">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((skeleton) => (
                <div
                  key={skeleton}
                  className="bg-white p-5 rounded-2xl border border-slate-200/80 animate-pulse space-y-3"
                >
                  <div className="h-5 w-48 bg-slate-200 rounded-lg" />
                  <div className="h-4 w-3/4 bg-slate-100 rounded-lg" />
                  <div className="h-2 w-full bg-slate-100 rounded-full" />
                </div>
              ))}
            </div>
          ) : filteredRegistrations.length === 0 ? (
            <div className="bg-white p-10 rounded-2xl border border-slate-200/90 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <Icon name="truck" className="w-6 h-6" />
              </div>
              <p className="text-base font-bold text-slate-800">
                Không tìm thấy phiếu đăng ký xe phù hợp
              </p>
              <p className="text-xs text-slate-500">
                Thử xóa bộ lọc tìm kiếm hoặc chuyển tab trạng thái sang &ldquo;Tất cả&rdquo;.
              </p>
            </div>
          ) : (
            filteredRegistrations.map((reg) => {
              const badge = STATUS_LABELS[reg.status] || {
                text: reg.status,
                color: "bg-slate-100 text-slate-700 border-slate-300",
                dot: "bg-slate-500",
                step: 1,
              };
              const eligible = canOperate && isEligibleForRole(reg, role, activeDepartment);
              const isChecked = selectedIds.includes(reg.id);
              const isFresh = mounted && isNewItem(reg, nowMs);
              const stayInfo =
                reg.status === "checked_in" ? formatStayDuration(reg.check_in_time, nowMs) : null;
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
                <article
                  key={reg.id}
                  className={`bg-white p-4 sm:p-5 rounded-2xl border transition shadow-sm space-y-3.5 ${
                    isChecked
                      ? "ring-2 ring-blue-600 border-blue-400"
                      : eligible
                      ? "border-blue-200/90 hover:border-blue-300"
                      : "border-slate-200/90"
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      {eligible && (
                        <input
                          type="checkbox"
                          aria-label={`Chọn xe ${reg.plate_number}`}
                          checked={isChecked}
                          onChange={() => toggleSelectOne(reg.id)}
                          className="mt-2 h-5 w-5 rounded border-slate-300 text-blue-600 cursor-pointer shrink-0"
                        />
                      )}

                      <div className="space-y-2.5 flex-1 min-w-0">
                        {/* Top Badges Row */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center px-3 py-1 rounded-lg bg-blue-950 text-white font-extrabold text-base tracking-wider tabular-nums shadow-sm">
                            {reg.plate_number}
                          </span>

                          {isFresh && (
                            <span className="text-[11px] font-bold bg-rose-600 text-white px-2.5 py-0.5 rounded-full">
                              MỚI
                            </span>
                          )}

                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full border ${badge.color}`}
                          >
                            <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
                            {badge.text}
                          </span>

                          {stayInfo && (
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border tabular-nums ${
                                stayInfo.isOverstay
                                  ? "bg-rose-50 text-rose-800 border-rose-300"
                                  : "bg-teal-50 text-teal-800 border-teal-200"
                              }`}
                            >
                              <Icon name="clock" className="w-3.5 h-3.5" />
                              <span>Lưu xưởng: {stayInfo.text}</span>
                            </span>
                          )}

                          {reg.vehicle_type && (
                            <span className="text-xs font-medium bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg">
                              {reg.vehicle_type}
                            </span>
                          )}

                          {reg.target_department && (
                            <span className="text-xs font-semibold bg-indigo-50 text-indigo-800 px-2.5 py-1 rounded-lg">
                              BP: {reg.target_department}
                            </span>
                          )}

                          {reg.ticket_code && (
                            <span className="text-xs font-mono text-slate-500 tabular-nums">
                              #{reg.ticket_code}
                            </span>
                          )}
                        </div>

                        {/* Metadata Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-700">
                          <p className="truncate">
                            <span className="text-slate-500">Đơn vị:</span>{" "}
                            <strong className="text-slate-900">{reg.company_name}</strong>
                          </p>
                          <p className="truncate">
                            <span className="text-slate-500">Tài xế:</span>{" "}
                            <strong className="text-slate-900">{reg.driver_name}</strong>
                            {reg.driver_phone ? (
                              <>
                                {" "}
                                •{" "}
                                <a
                                  href={`tel:${reg.driver_phone}`}
                                  className="text-blue-600 hover:underline font-medium tabular-nums"
                                >
                                  {reg.driver_phone}
                                </a>
                              </>
                            ) : null}
                          </p>
                          <p className="sm:col-span-2">
                            <span className="text-slate-500">Mục đích:</span>{" "}
                            <span className="text-slate-900 font-medium">{reg.purpose || "-"}</span>
                          </p>
                        </div>

                        {/* Timestamps */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 tabular-nums">
                          {reg.created_at && (
                            <span>
                              Đăng ký: {new Date(reg.created_at).toLocaleString("vi-VN")}
                            </span>
                          )}
                          {reg.check_in_time && (
                            <span className="text-teal-700 font-medium">
                              Vào cổng: {new Date(reg.check_in_time).toLocaleString("vi-VN")}
                            </span>
                          )}
                          {reg.check_out_time && (
                            <span className="text-slate-700 font-medium">
                              Ra cổng: {new Date(reg.check_out_time).toLocaleString("vi-VN")}
                            </span>
                          )}
                        </div>

                        {reg.reject_reason && (
                          <div className="bg-rose-50 border border-rose-200 text-rose-900 text-xs font-medium rounded-xl px-3 py-2">
                            <b>Lý do từ chối:</b> {reg.reject_reason}
                          </div>
                        )}

                        {reg.rework_note && (
                          <div className="bg-amber-50 border border-amber-200 text-amber-950 text-xs font-medium rounded-xl px-3 py-2">
                            <b>Yêu cầu đăng ký lại:</b> {reg.rework_note}
                          </div>
                        )}

                        {/* Stepper */}
                        <WorkflowStepper status={reg.status} />

                        {/* Auxiliary Links: Photo & Audit Log */}
                        <div className="flex flex-wrap items-center gap-3 pt-1">
                          {reg.paper_form_url && (
                            <button
                              type="button"
                              onClick={() => setLightboxReg(reg)}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                            >
                              <Icon name="image" className="w-4 h-4" />
                              <span>Xem ảnh tờ khai</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openHistoryModal(reg)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <Icon name="history" className="w-4 h-4" />
                            <span>Lịch sử xử lý</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons Column */}
                    {canOperate && (
                      <div className="flex flex-wrap lg:flex-col lg:items-stretch gap-2 shrink-0">
                        {role === "hr" && reg.status === "gate_registered" && (
                          <button
                            type="button"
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
                            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
                          >
                            <Icon name="check" className="w-4 h-4" />
                            <span>Nhân sự xác nhận</span>
                          </button>
                        )}

                        {role === "department" && reg.status === "hr_confirmed" && (
                          <>
                            <button
                              type="button"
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
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
                            >
                              <Icon name="check" className="w-4 h-4" />
                              <span>Đồng ý tiếp nhận</span>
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
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
                            >
                              <Icon name="x" className="w-4 h-4" />
                              <span>Từ chối</span>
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
                                    `Yêu cầu Bảo vệ kiểm tra lại (${
                                      reg.reject_reason || "thông tin xe/lái xe"
                                    }) và đăng ký lại`
                                );
                              }
                            }}
                            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
                          >
                            <Icon name="refresh" className="w-4 h-4" />
                            <span>Trả về Bảo vệ</span>
                          </button>
                        )}

                        {showReworkButton && (
                          <button
                            type="button"
                            onClick={() => applyVehiclePreset(reg, { isRework: true })}
                            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
                          >
                            <Icon name="refresh" className="w-4 h-4" />
                            <span>Sửa &amp; đăng ký lại</span>
                          </button>
                        )}

                        {role === "hr" && reg.status === "dept_confirmed" && (
                          <button
                            type="button"
                            onClick={() => handleNotifyBoss(reg)}
                            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
                          >
                            <Icon name="send" className="w-4 h-4" />
                            <span>Trình Sếp phê duyệt</span>
                          </button>
                        )}

                        {role === "gatekeeper" && reg.status === "boss_approved" && (
                          <button
                            type="button"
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
                            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-sm cursor-pointer"
                          >
                            <Icon name="log-in" className="w-4 h-4" />
                            <span>Cho xe vào cổng</span>
                          </button>
                        )}

                        {role === "gatekeeper" && reg.status === "checked_in" && (
                          <button
                            type="button"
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
                            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer"
                          >
                            <Icon name="log-out" className="w-4 h-4" />
                            <span>Xác nhận xe ra</span>
                          </button>
                        )}

                        {role === "admin" && (
                          <button
                            type="button"
                            onClick={() => handleDeleteRegistration(reg)}
                            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer"
                          >
                            <Icon name="trash" className="w-3.5 h-3.5" />
                            <span>Xóa phiếu</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Inline Department Reject Form */}
                  {canOperate && role === "department" && reg.status === "hr_confirmed" && isRejectingThis && (
                    <form
                      onSubmit={(e) => handleDepartmentReject(e, reg)}
                      className="bg-rose-50/80 border border-rose-200 rounded-xl p-3.5 flex flex-col sm:flex-row gap-2.5"
                    >
                      <input
                        type="text"
                        aria-label="Lý do bộ phận từ chối"
                        placeholder="Nhập lý do bộ phận từ chối (bắt buộc)..."
                        value={deptRejectReason}
                        onChange={(e) => setDeptRejectReason(e.target.value)}
                        className="flex-1 min-h-[42px] border border-rose-300 bg-white rounded-xl px-3.5 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="min-h-[42px] bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                        >
                          Xác nhận từ chối
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setDeptRejectReason("");
                          }}
                          className="min-h-[42px] bg-white border border-slate-300 text-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Inline HR Return to Gate Form */}
                  {canHrSendBackToGate && isReturningThis && (
                    <form
                      onSubmit={(e) => handleHrReturnToGate(e, reg)}
                      className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 flex flex-col sm:flex-row gap-2.5"
                    >
                      <input
                        type="text"
                        aria-label="Yêu cầu gửi Bảo vệ"
                        placeholder="Nhập nội dung yêu cầu Bảo vệ kiểm tra lại..."
                        value={hrReworkNote}
                        onChange={(e) => setHrReworkNote(e.target.value)}
                        className="flex-1 min-h-[42px] border border-amber-300 bg-white rounded-xl px-3.5 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="min-h-[42px] bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
                        >
                          Gửi cho Bảo vệ
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReturningId(null);
                            setHrReworkNote("");
                          }}
                          className="min-h-[42px] bg-white border border-slate-300 text-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </form>
                  )}
                </article>
              );
            })
          )}
        </section>
      </main>
    </div>
  );
}
