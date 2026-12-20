import { connection, NextResponse } from "next/server";
import { DEFAULT_GEMINI_MODEL } from "@/lib/gemini";

export async function GET() {
  await connection();
  return NextResponse.json({
    serverKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    model: DEFAULT_GEMINI_MODEL,
  });
}
