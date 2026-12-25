import { getDatabase } from "@/lib/db";
import { handleUpdateListing } from "@/lib/listing-handlers";

type Context = { params: Promise<{ code: string; id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { code, id } = await params;
  return handleUpdateListing(request, await getDatabase(), code, id);
}
