import { getDatabase } from "@/lib/db";
import { handleDeclineSwap } from "@/lib/swap-handlers";

type Context = { params: Promise<{ code: string; id: string }> };

export async function POST(request: Request, { params }: Context) {
  const { code, id } = await params;
  return handleDeclineSwap(request, await getDatabase(), code, id);
}
