import { NextResponse } from "next/server";
import { sendPushToTargets } from "../../../lib/server-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req) {
  try {
    const isForwarded = req.headers.get("x-gate-desktop-forward") === "1";
    const { title, body, url = "/", roleKey = null, departmentName = null } = await req.json();
    const result = await sendPushToTargets(
      { title, body, url, roleKey, departmentName },
      { allowCloudForward: !isForwarded }
    );
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
