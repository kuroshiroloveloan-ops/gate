import webpush from "web-push";
import { DEFAULT_PUBLIC_APP_URL, DEFAULT_VAPID_PUBLIC_KEY, getSupabaseAdmin } from "./supabase";

let vapidInitialized = false;

function ensureVapid() {
  const pub = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim() || DEFAULT_VAPID_PUBLIC_KEY;
  const priv = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "mailto:admin@example.com").trim();

  if (!pub || !priv) {
    return false;
  }

  if (!vapidInitialized) {
    webpush.setVapidDetails(subject, pub, priv);
    vapidInitialized = true;
  }
  return true;
}

export async function sendPushToTargets(
  { title, body, url = "/", roleKey = null, departmentName = null },
  { allowCloudForward = true } = {}
) {
  if (!ensureVapid()) {
    // Khi chạy bản Desktop (.exe) không chứa VAPID_PRIVATE_KEY, tự động chuyển tiếp qua Cloud API
    if (allowCloudForward) {
      const cloudBase = (process.env.NEXT_PUBLIC_APP_URL || DEFAULT_PUBLIC_APP_URL)
        .trim()
        .replace(/\/+$/, "");
      if (cloudBase && !cloudBase.includes("127.0.0.1") && !cloudBase.includes("localhost")) {
        try {
          const res = await fetch(`${cloudBase}/api/send-push`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-gate-desktop-forward": "1",
            },
            body: JSON.stringify({ title, body, url, roleKey, departmentName }),
          });
          if (res.ok) {
            return await res.json();
          }
        } catch {
          // Bỏ qua nếu mạng tạm thời gián đoạn
        }
      }
    }
    return { ok: false, skipped: true, sent: 0, total: 0 };
  }

  const supabase = getSupabaseAdmin();
  let query = supabase.from("push_subscriptions").select("id, endpoint, subscription");

  if (roleKey) {
    query = query.eq("role_key", roleKey);
  }
  if (departmentName) {
    query = query.eq("department_name", departmentName);
  }

  const { data: subs, error } = await query;
  if (error) throw error;

  const payload = JSON.stringify({
    title: title || "Kiểm Soát Xe Ra Vào Cổng",
    body: body || "Có cập nhật mới cần xử lý.",
    url,
  });

  const results = await Promise.allSettled(
    (subs || []).map(async (row) => {
      try {
        await webpush.sendNotification(row.subscription, payload);
      } catch (err) {
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", row.id);
        }
        throw err;
      }
    })
  );

  const sent = results.filter((r) => r.status === "fulfilled").length;
  return { ok: true, sent, total: (subs || []).length };
}
