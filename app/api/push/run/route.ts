import { runScheduledPush, verifyCronSecret } from "../../../push-service";

export async function POST(request: Request) {
  if (!verifyCronSecret(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await runScheduledPush(new URL(request.url).origin);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "推送执行失败";
    return Response.json({ error: message }, { status: 500 });
  }
}
