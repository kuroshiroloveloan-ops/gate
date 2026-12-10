import { getSupabaseAdmin } from "./supabase";

export const DEFAULT_ROLE_PASSWORDS = {
  gatekeeper: process.env.GATE_PASSWORD_GATEKEEPER || "Baove",
  hr: process.env.GATE_PASSWORD_HR || "Nhansu",
  admin: process.env.GATE_PASSWORD_ADMIN || "Tranthienyuu123@",
};

export const DEFAULT_DEPARTMENT_PASSWORDS = {
  "Kinh Doanh": "Kinhdoanh",
  "Thu Mua": "Thumua",
  "Công Trình": "Congtrinh",
  "Sản Xuất": "Sanxuat",
  "QA/QC": "Qaqc",
  "Khách Của Sếp": "Khachcuasep",
};

export const PASSWORD_SETTINGS_KEY = "ACCESS_PASSWORDS_JSON";

export async function loadEffectivePasswords() {
  const merged = {
    roles: { ...DEFAULT_ROLE_PASSWORDS },
    departments: { ...DEFAULT_DEPARTMENT_PASSWORDS },
  };

  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", PASSWORD_SETTINGS_KEY)
      .maybeSingle();

    if (data?.value) {
      const parsed = JSON.parse(data.value);
      if (parsed?.roles && typeof parsed.roles === "object") {
        for (const [k, v] of Object.entries(parsed.roles)) {
          if (typeof v === "string" && v.trim()) {
            merged.roles[k] = v.trim();
          }
        }
      }
      if (parsed?.departments && typeof parsed.departments === "object") {
        for (const [k, v] of Object.entries(parsed.departments)) {
          if (typeof v === "string" && v.trim()) {
            merged.departments[k] = v.trim();
          }
        }
      }
    }
  } catch {
    // Fallback an toàn về mật khẩu mặc định nếu chưa cấu hình DB
  }

  return merged;
}

export async function verifyRoleOrDeptPassword(role, department, passwordInput) {
  const cleanInput = String(passwordInput || "").trim();
  if (!cleanInput) return false;

  const { roles, departments } = await loadEffectivePasswords();
  if (role === "department") {
    const expected = departments[department] || "";
    return Boolean(expected) && cleanInput === expected;
  }

  const expected = roles[role] || "";
  return Boolean(expected) && cleanInput === expected;
}
