import webpush from "web-push";
import { getSupabaseAdmin } from "./supabase";

let vapidInitialized = false;

function ensureVapid() {
  const pub = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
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

export async function sendPushToTargets({
  title,
  body,
  url = "/",
  roleKey = null,
  departmentName = null,
}) {
  if (!ensureVapid()) {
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
