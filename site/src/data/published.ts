import { env } from "cloudflare:workers";
import { contentSchema } from "@portfolio/content";
export async function getPublished() {
  const row = await env.DB.prepare(
    "SELECT published FROM content WHERE id=1",
  ).first<{ published: string }>();
  if (!row)
    throw new Error("公開データがありません。初期データを投入してください。");
  return contentSchema.parse(JSON.parse(row.published));
}
