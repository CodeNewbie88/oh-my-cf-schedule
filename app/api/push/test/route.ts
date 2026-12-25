import { sendTestPush } from "../../../push-service";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({})) as { locale?: unknown };
    await sendTestPush(new URL(request.url).origin, body.locale);
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Test push failed";
    return Response.json({ error: message }, { status: 500 });
  }
}
