import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../lib/supabase";
import {
  loadEffectivePasswords,
  PASSWORD_SETTINGS_KEY,
  verifyRoleOrDeptPassword,
} from "../../../lib/server-auth";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const body = await req.json();
    const { action = "get", adminPassword = "", appToken, bossUid, passwords } = body;

    const isAdmin = await verifyRoleOrDeptPassword("admin", "", adminPassword);
    if (!isAdmin) {
      return NextResponse.json(
        { ok: false, error: "Phiên Admin không hợp lệ hoặc mật khẩu đã thay đổi." },
        { status: 401 }
      );
    }

    const supabase = getSupabaseAdmin();

    if (action === "get") {
      const [{ data: settings }, effectivePasswords] = await Promise.all([
        supabase
          .from("app_settings")
          .select("key, value")
          .in("key", ["WXPUSHER_APP_TOKEN", "WXPUSHER_BOSS_UID"]),
        loadEffectivePasswords(),
      ]);

      return NextResponse.json({
        ok: true,
        appToken: settings?.find((s) => s.key === "WXPUSHER_APP_TOKEN")?.value || "",
        bossUid: settings?.find((s) => s.key === "WXPUSHER_BOSS_UID")?.value || "",
        passwords: effectivePasswords,
      });
    }

    if (action === "save") {
      const upserts = [];
      if (typeof appToken === "string") {
        upserts.push({ key: "WXPUSHER_APP_TOKEN", value: appToken.trim() });
      }
      if (typeof bossUid === "string") {
        upserts.push({ key: "WXPUSHER_BOSS_UID", value: bossUid.trim() });
      }
      if (passwords && typeof passwords === "object") {
        upserts.push({
          key: PASSWORD_SETTINGS_KEY,
          value: JSON.stringify(passwords),
        });
      }

      if (upserts.length > 0) {
        const { error } = await supabase.from("app_settings").upsert(upserts);
        if (error) throw error;
      }

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false, error: "Action không hợp lệ." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err.message || "Lỗi xử lý cấu hình Admin." },
      { status: 500 }
    );
  }
}
