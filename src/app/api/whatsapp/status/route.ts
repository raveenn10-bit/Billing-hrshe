import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-admin";

export async function GET(request: Request) {
  try {
    await requireUser(request);
    return NextResponse.json({
      mode: process.env.WHATSAPP_TEST_MODE === "true" ? "test" : "production",
      configured: Boolean(process.env.META_APP_SECRET && process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_VERIFY_TOKEN),
      checks: { appSecret: Boolean(process.env.META_APP_SECRET), accessToken: Boolean(process.env.WHATSAPP_ACCESS_TOKEN), phoneNumberId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID), verifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN), owner: Boolean(process.env.WORKSPACE_OWNER_USER_ID), aiProvider: Boolean(process.env.GEMINI_API_KEY) },
    });
  } catch { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }
}
