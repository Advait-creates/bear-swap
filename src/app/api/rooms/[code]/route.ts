import { getDatabase } from "@/lib/db";
import { handleEnterRoom } from "@/lib/room-handlers";

type Context = { params: Promise<{ code: string }> };

export async function GET(request: Request, { params }: Context) {
  const { code } = await params;
  return handleEnterRoom(request, await getDatabase(), code);
}
