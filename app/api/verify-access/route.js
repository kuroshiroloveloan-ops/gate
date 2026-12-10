import { NextResponse } from "next/server";
import { verifyRoleOrDeptPassword } from "../../../lib/server-auth";

export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const { role, department = "", password = "" } = await req.json();
    if (!role) {
      return NextResponse.json({ ok: false, error: "Thiếu thông tin vai trò." }, { status: 400 });
    }

    const valid = await verifyRoleOrDeptPassword(role, department, password);
    if (!valid) {
      return NextResponse.json(
        { ok: false, error: "Mật khẩu không chính xác. Vui lòng kiểm tra lại." },
        { status: 401 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err.message || "Lỗi xác thực truy cập." },
      { status: 500 }
    );
  }
}
