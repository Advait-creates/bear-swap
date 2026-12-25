import { getDatabase } from "@/lib/db";
import { handleWithdrawListing } from "@/lib/listing-handlers";

type Context = { params: Promise<{ code: string; id: string }> };

export async function POST(request: Request, { params }: Context) {
  const { code, id } = await params;
  return handleWithdrawListing(request, await getDatabase(), code, id);
}
