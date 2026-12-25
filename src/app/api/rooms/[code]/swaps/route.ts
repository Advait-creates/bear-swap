import { getDatabase } from "@/lib/db";
import { handleListSwaps } from "@/lib/match-handlers";

type Context = { params: Promise<{ code: string }> };

export async function GET(request: Request, { params }: Context) {
  const { code } = await params;
  return handleListSwaps(request, await getDatabase(), code);
}
