import { getDatabase } from "@/lib/db";
import { handleCreateListing, handleListListings } from "@/lib/listing-handlers";

type Context = { params: Promise<{ code: string }> };

export async function GET(request: Request, { params }: Context) {
  const { code } = await params;
  return handleListListings(request, await getDatabase(), code);
}

export async function POST(request: Request, { params }: Context) {
  const { code } = await params;
  return handleCreateListing(request, await getDatabase(), code);
}
