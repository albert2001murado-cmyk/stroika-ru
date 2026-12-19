import { limitRequests } from "@/lib/api-guard";
import { normalizeInn, isValidRussianInn, expectedInnLength } from "@/lib/company-verification";
import { readJsonObject, RequestBodyError } from "@/lib/request-body";
import type { AccountType } from "@/types";
import { lookupCompanyByInn } from "@/lib/company-registry-server";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

// Only the public lookup endpoint caches successful results. Registration
// continues to validate the company independently on the server.
const cache = new Map<string, { until: number; result: ReturnType<typeof lookupCompanyByInn> }>();

export async function POST(request: Request) {
  try {
    const limit = limitRequests("company:public", 180);
    if (limit) return limit;
    const body = (await readJsonObject(request, false, 2048)) as {
      inn?: string;
      accountType?: AccountType;
    };

    if (body.accountType !== "ip" && body.accountType !== "ooo") {
      return NextResponse.json(
        { error: "Выберите ИП или ООО." },
        { status: 400 }
      );
    }

    const inn = typeof body.inn === "string" ? normalizeInn(body.inn) : "";
    if (!isValidRussianInn(inn) || inn.length !== expectedInnLength(body.accountType)) {
      return NextResponse.json({ error: "Проверьте ИНН и тип организации." }, { status: 400 });
    }
    const key = body.accountType + ":" + inn;
    const now = Date.now();
    for (const [id, entry] of cache) if (entry.until <= now) cache.delete(id);
    let entry = cache.get(key);
    if (!entry) {
      const upstream = limitRequests("company:registry", 30);
      if (upstream) return upstream;
      entry = { until: now + 300000, result: lookupCompanyByInn(inn, body.accountType) };
      cache.set(key, entry);
      entry.result.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    }
    const company = await entry.result;
    return NextResponse.json(
      { company },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof RequestBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    const message =
      error instanceof Error ? error.message : "Не получилось проверить ИНН.";
    if (message.includes("DADATA_API_KEY") || !/^[А-ЯЁ]/u.test(message)) {
      return NextResponse.json({ error: "Сервис проверки ИНН временно недоступен." }, { status: 503 });
    }
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
