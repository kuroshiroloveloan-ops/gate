"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { supabase } from "../../../lib/supabase";
import { Icon } from "../../../lib/icons";

const STATUS_INFO = {
  gate_registered: {
    label: "Chờ Nhân sự xác nhận / 待人事确认",
    box: "bg-slate-100 text-slate-800 border-slate-300",
    icon: "clock",
  },
  hr_confirmed: {
    label: "Chờ Bộ phận xác nhận / 待部门确认",
    box: "bg-sky-50 text-sky-900 border-sky-200",
    icon: "clock",
  },
  dept_confirmed: {
    label: "Chờ Nhân sự trình Sếp / 待人事呈报",
    box: "bg-indigo-50 text-indigo-900 border-indigo-200",
    icon: "clock",
  },
  dept_rejected: {
    label: "Bộ phận TỪ CHỐI / 部门已拒绝",
    box: "bg-rose-50 text-rose-900 border-rose-300",
    icon: "x-circle",
  },
  rework_requested: {
    label: "Đã yêu cầu đăng ký lại / 已退回重填",
    box: "bg-amber-50 text-amber-900 border-amber-300",
    icon: "refresh",
  },
  superseded: {
    label: "Đã thay bằng phiếu mới / 已被新单替换",
    box: "bg-slate-100 text-slate-600 border-slate-300",
    icon: "history",
  },
  pending_boss: {
    label: "ĐANG CHỜ PHÊ DUYỆT / 待领导审批",
    box: "bg-amber-50 text-amber-950 border-amber-300",
    icon: "clock",
  },
  boss_approved: {
    label: "ĐÃ PHÊ DUYỆT VÀO CỔNG / 已批准进厂",
    box: "bg-emerald-50 text-emerald-900 border-emerald-300",
    icon: "check-circle",
  },
  rejected: {
    label: "ĐÃ TỪ CHỐI VÀO CỔNG / 已拒绝进厂",
    box: "bg-rose-50 text-rose-900 border-rose-300",
    icon: "x-circle",
  },
  checked_in: {
    label: "ĐÃ DUYỆT & ĐANG TRONG XƯỞNG / 已进厂",
    box: "bg-teal-50 text-teal-900 border-teal-300",
    icon: "log-in",
  },
  checked_out: {
    label: "ĐÃ RỜI KHỎI NHÀ MÁY / 已出厂",
    box: "bg-slate-100 text-slate-700 border-slate-300",
    icon: "log-out",
  },
};

function BossApproveContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params?.id;
  const token = searchParams?.get("token") || "";
  const initialMode = searchParams?.get("mode") || "";

  const [reg, setReg] = useState(null);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeFormMode, setActiveFormMode] = useState(
    initialMode === "reject" ? "reject" : initialMode === "rework" ? "rework" : ""
  );
  const [feedbackNote, setFeedbackNote] = useState("");
  const [feedbackMessage, setFeedbackMessage] = useState(null);
  const [zoomImage, setZoomImage] = useState(false);

  const loadRegistration = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const [{ data: regData }, { data: logData }] = await Promise.all([
      supabase.from("vehicle_registrations").select("*").eq("id", id).single(),
      supabase
        .from("approval_logs")
        .select("id, step_name, action, actor_name, note, created_at")
        .eq("registration_id", id)
        .order("created_at", { ascending: true }),
    ]);

    setReg(regData || null);
    setLogs(logData || []);
    if (regData?.reject_reason && initialMode === "reject") {
      setFeedbackNote(regData.reject_reason);
    }
    setLoading(false);
  }, [id, initialMode]);

  useEffect(() => {
    loadRegistration();
  }, [loadRegistration]);

  async function submitDecision(action, noteValue = "") {
    if (!reg) return;
    if (action === "reject" && !noteValue.trim()) {
      setFeedbackMessage({
        type: "error",
        text: "Vui lòng nhập lý do từ chối / 请输入拒绝原因",
      });
      return;
    }

    setSaving(true);
    setFeedbackMessage(null);
    try {
      const res = await fetch("/api/boss-action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: reg.id,
          action,
          token,
          actorName: "Sếp",
          note: noteValue.trim(),
        }),
      });
      const json = await res.json();

      if (!res.ok) {
        throw new Error(json.error || "Không thể xử lý phê duyệt.");
      }

      if (json.alreadyDecided) {
        setFeedbackMessage({
          type: "warning",
          text: json.message || "Phiếu này đã được xử lý trước đó.",
        });
      } else {
        setFeedbackMessage({
          type: "success",
          text:
            action === "approve"
              ? "Đã phê duyệt thành công! Bảo vệ cổng đã nhận được thông báo. / 已批准进厂！"
              : action === "rework"
              ? "Đã gửi yêu cầu kiểm tra & đăng ký lại cho Bảo vệ. / 已退回重填！"
              : "Đã ghi nhận TỪ CHỐI xe vào cổng. / 已拒绝进厂！",
        });
        setActiveFormMode("");
      }

      await loadRegistration();
    } catch (err) {
      setFeedbackMessage({
        type: "error",
        text: "Lỗi: " + err.message,
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-dvh bg-slate-100 p-5 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm px-6 py-8 max-w-sm w-full text-center space-y-3">
          <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mx-auto animate-pulse">
            <Icon name="truck" className="w-5 h-5" />
          </div>
          <p className="text-sm font-medium text-slate-600">
            Đang tải thông tin phiếu xe... / 正在加载单据...
          </p>
        </div>
      </div>
    );
  }

  if (!reg) {
    return (
      <div className="min-h-dvh bg-slate-100 p-5 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-rose-200 shadow-sm p-6 max-w-sm w-full text-center space-y-2">
          <div className="w-11 h-11 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <Icon name="x-circle" className="w-6 h-6" />
          </div>
          <h1 className="text-base font-bold text-slate-900">
            Không tìm thấy phiếu đăng ký xe
          </h1>
          <p className="text-xs text-slate-500">未找到该车辆登记单，可能已被删除。</p>
        </div>
      </div>
    );
  }

  const invalidToken = Boolean(reg.approval_token && token !== reg.approval_token);
  const statusObj = STATUS_INFO[reg.status] || {
    label: reg.status,
    box: "bg-slate-100 text-slate-800 border-slate-300",
    icon: "clock",
  };
  const canDecide = !invalidToken && ["pending_boss", "dept_confirmed"].includes(reg.status);

  return (
    <div className="min-h-dvh bg-slate-100 py-5 px-4">
      {zoomImage && reg.paper_form_url && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ảnh tờ khai phóng to"
          onClick={() => setZoomImage(false)}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm p-4 flex flex-col items-center justify-center"
        >
          <div className="max-w-3xl w-full flex justify-end mb-3">
            <button
              type="button"
              onClick={() => setZoomImage(false)}
              className="inline-flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white text-sm font-semibold px-4 py-2 rounded-full cursor-pointer"
            >
              <Icon name="x" className="w-4 h-4" />
              <span>Đóng / 关闭</span>
            </button>
          </div>
          <img
            src={reg.paper_form_url}
            alt={`Ảnh tờ khai xe ${reg.plate_number}`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82dvh] max-w-full rounded-xl object-contain bg-slate-900 shadow-2xl"
          />
        </div>
      )}

      <div className="max-w-md mx-auto space-y-4">
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
          {/* Header Hero */}
          <div className="bg-gradient-to-br from-blue-700 via-blue-600 to-indigo-700 text-white p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-medium text-blue-100 uppercase tracking-wider">
                  车辆入厂审批 / Phê duyệt vào cổng
                </p>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h1 className="text-2xl font-extrabold tracking-tight tabular-nums">
                    {reg.plate_number}
                  </h1>
                  {reg.vehicle_type && (
                    <span className="text-xs font-semibold bg-white/20 text-white px-2.5 py-1 rounded-full">
                      {reg.vehicle_type}
                    </span>
                  )}
                </div>
                <p className="text-xs text-blue-100 font-mono tabular-nums">
                  单号 / Mã phiếu: {reg.ticket_code || `#${reg.id}`}
                </p>
              </div>

              <button
                type="button"
                onClick={loadRegistration}
                aria-label="Làm mới thông tin phiếu"
                className="inline-flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-semibold px-3 py-2 rounded-xl transition cursor-pointer min-h-[38px]"
              >
                <Icon name="refresh" className="w-3.5 h-3.5" />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-4">
            {/* Status Banner */}
            <div
              className={`border rounded-xl px-4 py-3 font-bold text-sm flex items-center justify-center gap-2 text-center ${statusObj.box}`}
            >
              <Icon name={statusObj.icon} className="w-5 h-5 shrink-0" />
              <span>{statusObj.label}</span>
            </div>

            {reg.updated_at && (
              <p className="text-xs text-slate-500 text-center tabular-nums">
                Cập nhật gần nhất / 更新时间:{" "}
                {new Date(reg.updated_at).toLocaleString("vi-VN")}
              </p>
            )}

            {invalidToken && (
              <div
                role="alert"
                className="bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium p-3.5 rounded-xl flex items-start gap-2.5"
              >
                <Icon name="alert" className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <b>Liên kết không hợp lệ hoặc thiếu mã bảo mật / 验证链接无效</b>
                  <p className="mt-0.5 text-rose-700">
                    Vui lòng mở đúng đường dẫn được gửi từ thông báo WxPusher để thao tác phê duyệt.
                  </p>
                </div>
              </div>
            )}

            {feedbackMessage && (
              <div
                role="status"
                className={`border text-xs font-semibold p-3.5 rounded-xl flex items-start gap-2.5 ${
                  feedbackMessage.type === "error"
                    ? "bg-rose-50 border-rose-200 text-rose-800"
                    : feedbackMessage.type === "warning"
                    ? "bg-amber-50 border-amber-200 text-amber-900"
                    : "bg-emerald-50 border-emerald-200 text-emerald-900"
                }`}
              >
                <Icon
                  name={
                    feedbackMessage.type === "error"
                      ? "x-circle"
                      : feedbackMessage.type === "warning"
                      ? "alert"
                      : "check-circle"
                  }
                  className="w-4 h-4 shrink-0 mt-0.5"
                />
                <span>{feedbackMessage.text}</span>
              </div>
            )}

            {/* Detail Grid */}
            <div className="bg-slate-50 rounded-xl p-4 border border-slate-200/80 text-sm space-y-2.5">
              <div className="flex justify-between gap-3 border-b border-slate-200/70 pb-2">
                <span className="text-slate-500 shrink-0">Đơn vị / 承运单位</span>
                <span className="font-semibold text-slate-900 text-right">
                  {reg.company_name || "-"}
                </span>
              </div>

              <div className="flex justify-between gap-3 border-b border-slate-200/70 pb-2">
                <span className="text-slate-500 shrink-0">Bộ phận / 对接部门</span>
                <span className="font-semibold text-indigo-700 text-right">
                  {reg.target_department || "-"}
                </span>
              </div>

              <div className="flex justify-between gap-3 border-b border-slate-200/70 pb-2">
                <span className="text-slate-500 shrink-0">Tài xế / 司机</span>
                <span className="font-medium text-slate-900 text-right">
                  {reg.driver_name || "-"}
                  {reg.driver_phone ? (
                    <>
                      {" "}
                      (
                      <a
                        href={`tel:${reg.driver_phone}`}
                        className="text-blue-600 underline tabular-nums"
                      >
                        {reg.driver_phone}
                      </a>
                      )
                    </>
                  ) : (
                    ""
                  )}
                </span>
              </div>

              <div className="space-y-1">
                <span className="text-slate-500 block text-xs">Mục đích / 事由</span>
                <p className="font-medium text-slate-900 bg-white border border-slate-200/70 rounded-lg px-3 py-2">
                  {reg.purpose || "-"}
                </p>
              </div>

              {reg.reject_reason && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-rose-800 text-xs">
                  <b>Lý do từ chối / 拒绝原因:</b> {reg.reject_reason}
                </div>
              )}

              {reg.rework_note && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-amber-900 text-xs">
                  <b>Yêu cầu đăng ký lại / 退回要求:</b> {reg.rework_note}
                </div>
              )}
            </div>

            {/* Paper Form Image */}
            {reg.paper_form_url && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Icon name="image" className="w-4 h-4 text-slate-500" />
                    <span>Ảnh tờ khai / 纸质单据</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setZoomImage(true)}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-700 underline cursor-pointer"
                  >
                    Phóng to / 放大查看
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setZoomImage(true)}
                  className="block w-full rounded-xl border border-slate-200 overflow-hidden bg-slate-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <img
                    src={reg.paper_form_url}
                    alt={`Ảnh tờ khai xe ${reg.plate_number}`}
                    className="w-full object-contain max-h-72"
                  />
                </button>
              </div>
            )}

            {/* Action Buttons */}
            {canDecide ? (
              <div className="space-y-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => submitDecision("approve")}
                  disabled={saving}
                  className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white font-bold py-3 px-4 rounded-xl text-sm shadow-sm transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Icon name="check-circle" className="w-5 h-5" />
                  <span>
                    {saving ? "Đang xử lý... / 处理中..." : "XÁC NHẬN DUYỆT / 批准进厂"}
                  </span>
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFormMode((prev) => (prev === "rework" ? "" : "rework"));
                      setFeedbackNote(reg.rework_note || "");
                    }}
                    disabled={saving}
                    className={`min-h-[46px] font-semibold py-2.5 px-3 rounded-xl text-xs border transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      activeFormMode === "rework"
                        ? "bg-amber-600 text-white border-amber-600"
                        : "bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300"
                    }`}
                  >
                    <Icon name="refresh" className="w-4 h-4 shrink-0" />
                    <span>Đăng ký lại / 退回</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveFormMode((prev) => (prev === "reject" ? "" : "reject"));
                      setFeedbackNote(reg.reject_reason || "");
                    }}
                    disabled={saving}
                    className={`min-h-[46px] font-semibold py-2.5 px-3 rounded-xl text-xs border transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      activeFormMode === "reject"
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-rose-50 hover:bg-rose-100 text-rose-900 border-rose-300"
                    }`}
                  >
                    <Icon name="x-circle" className="w-4 h-4 shrink-0" />
                    <span>Từ chối / 拒绝</span>
                  </button>
                </div>

                {activeFormMode && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitDecision(activeFormMode, feedbackNote);
                    }}
                    className={`space-y-2.5 p-3.5 rounded-xl border ${
                      activeFormMode === "reject"
                        ? "bg-rose-50/70 border-rose-200"
                        : "bg-amber-50/70 border-amber-200"
                    }`}
                  >
                    <label
                      htmlFor="boss-note-input"
                      className="block text-xs font-semibold text-slate-800"
                    >
                      {activeFormMode === "reject"
                        ? "Lý do từ chối (bắt buộc) / 请输入拒绝原因 *"
                        : "Nội dung yêu cầu Bảo vệ kiểm tra lại / 退回修改说明"}
                    </label>
                    <input
                      id="boss-note-input"
                      type="text"
                      placeholder={
                        activeFormMode === "reject"
                          ? "Nhập lý do từ chối / 输入拒绝原因..."
                          : "VD: Kiểm tra lại biển số hoặc giấy tờ / 请核实信息..."
                      }
                      value={feedbackNote}
                      onChange={(e) => setFeedbackNote(e.target.value)}
                      className="w-full min-h-[44px] border border-slate-300 bg-white rounded-lg px-3.5 py-2.5 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className={`w-full min-h-[44px] text-white font-semibold py-2.5 rounded-lg text-sm cursor-pointer disabled:opacity-50 ${
                        activeFormMode === "reject"
                          ? "bg-rose-600 hover:bg-rose-700"
                          : "bg-amber-600 hover:bg-amber-700"
                      }`}
                    >
                      {activeFormMode === "reject"
                        ? "Xác nhận Từ chối / 确认拒绝"
                        : "Gửi yêu cầu đăng ký lại / 确认退回"}
                    </button>
                  </form>
                )}
              </div>
            ) : !invalidToken ? (
              <div className="text-center text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3.5 font-medium">
                Phiếu xe đã hoàn tất bước phê duyệt hoặc chưa ở trạng thái chờ duyệt. / 该单据已处理完成。
              </div>
            ) : null}

            {/* Approval History Timeline */}
            {logs.length > 0 && (
              <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                  <Icon name="history" className="w-3.5 h-3.5" />
                  <span>Tiến trình xử lý / 审批记录 ({logs.length})</span>
                </h2>
                <ol className="space-y-2">
                  {logs.map((log) => (
                    <li
                      key={log.id}
                      className="text-xs bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2 space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">{log.step_name}</span>
                        <span className="text-slate-400 tabular-nums shrink-0">
                          {log.created_at
                            ? new Date(log.created_at).toLocaleTimeString("vi-VN", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : ""}
                        </span>
                      </div>
                      <p className="text-slate-600">{log.action}</p>
                      {log.note && (
                        <p className="text-amber-800 font-medium">Ghi chú: {log.note}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BossApprovePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-slate-100 p-5 flex items-center justify-center text-sm text-slate-600">
          Đang tải thông tin phiếu xe...
        </div>
      }
    >
      <BossApproveContent />
    </Suspense>
  );
}
