import { getDatabase } from "@/lib/db";
import { handleMatch } from "@/lib/match-handlers";

type Context = { params: Promise<{ code: string }> };

export async function POST(request: Request, { params }: Context) {
  const { code } = await params;
  return handleMatch(request, await getDatabase(), code);
}
