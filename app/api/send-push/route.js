import { NextResponse } from "next/server";
import webpush from "web-push";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "mailto:admin@example.com",
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

export async function POST(req) {
  try {
    const { title, body, url = "/", roleKey = null, departmentName = null } = await req.json();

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
    return NextResponse.json({ ok: true, sent, total: (subs || []).length });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
